import { describe, expect, it } from "vitest";
import { step, type Command } from "../../../src/sim";
import { contentWith, fixtureContent, monsterOf, newGame, run } from "../helpers";

const content = fixtureContent();

describe("ai: 仇恨半径与追击", () => {
  it("玩家进入仇恨半径（有视线）：怪物追击，到攻击距离后用技能", () => {
    const state = newGame(content); // 距离 2，仇恨半径 5
    run(state, content, 1);
    expect(monsterOf(state).ai).toBe("chase");
    expect(monsterOf(state).threat[0]?.sourceId).toBe(state.player.id);
    const events = run(state, content, 40);
    expect(monsterOf(state).ai).toBe("fight");
    expect(events.some((e) => e.type === "damage" && e.targetId === state.player.id)).toBe(true);
    // 停在攻击距离上，不叠在玩家身上
    const dx = monsterOf(state).pos.x - state.player.pos.x;
    const dy = monsterOf(state).pos.y - state.player.pos.y;
    expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(1.2 + 1e-9);
    expect(Math.hypot(dx, dy)).toBeGreaterThan(0.6);
  });

  it("不在仇恨半径内：保持待机，不动", () => {
    const state = newGame(content);
    state.player.pos = { x: 1.5, y: 1.5 };
    monsterOf(state).pos = { x: 10.5, y: 1.5 };
    monsterOf(state).home = { x: 10.5, y: 1.5 };
    run(state, content, 40);
    expect(monsterOf(state).ai).toBe("idle");
    expect(monsterOf(state).pos).toEqual({ x: 10.5, y: 1.5 });
  });

  it("被墙挡住视线：即使在半径内也不触发", () => {
    const state = newGame(content);
    state.player.pos = { x: 4.5, y: 4.5 };
    monsterOf(state).pos = { x: 7.5, y: 4.5 }; // 距离 3，中间是 x=6 的墙
    monsterOf(state).home = { x: 7.5, y: 4.5 };
    run(state, content, 10);
    expect(monsterOf(state).ai).toBe("idle");
  });

  it("怪物的攻击受自己的冷却约束：bite 冷却 20 tick", () => {
    const state = newGame(content);
    state.player.pos = { x: 4.5, y: 3.5 }; // 贴身
    const events = run(state, content, 61);
    const bites = events.filter((e) => e.type === "damage" && e.skillId === "bite");
    expect(bites.length).toBe(4); // tick 0、20、40、60
  });
});

describe("ai: 回归与重生", () => {
  const short = contentWith((raw) => {
    (raw.monsters["dummy"] as { leashRange: number }).leashRange = 2.5;
  });

  it("离出生点超过 leashRange：放弃追击，回到出生点，回满血，清空仇恨，回到待机", () => {
    const state = newGame(short);
    state.player.pos = { x: 10.5, y: 7.5 }; // 离得很远，不会再次触发仇恨
    const monster = monsterOf(state);
    monster.hp = 40;
    monster.ai = "chase";
    monster.threat = [{ sourceId: state.player.id, value: 10 }];
    monster.pos = { x: 4.5, y: 1.5 }; // 离出生点 (4.5, 4.5) 3 格，超过 2.5

    step(state, [], short);
    expect(monster.ai).toBe("leash");
    expect(monster.threat).toEqual([]);
    run(state, short, 80);
    expect(monster.ai).toBe("idle");
    expect(monster.pos).toEqual({ x: 4.5, y: 4.5 });
    expect(monster.hp).toBe(monster.maxHp);
  });

  it("目标（玩家）死亡：怪物回归", () => {
    const state = newGame(content);
    run(state, content, 5);
    expect(monsterOf(state).ai).not.toBe("idle");
    state.player.dead = true;
    run(state, content, 2);
    expect(monsterOf(state).ai).toBe("leash");
  });

  it("怪物死后 respawnTicks 重生：满血、回到出生点、清空状态", () => {
    const state = newGame(content);
    state.player.targetId = monsterOf(state).id;
    state.player.pos = { x: 4.5, y: 3.5 };
    monsterOf(state).hp = 1;
    step(state, [{ type: "useSkill", skillId: "zap" }], content);
    expect(monsterOf(state).dead).toBe(true);
    expect(monsterOf(state).respawnAt).toBe(60);
    run(state, content, 59); // 执行到 tick 59，现在 state.tick = 60
    expect(monsterOf(state).dead).toBe(true);
    step(state, [], content); // tick 60 重生
    expect(monsterOf(state).dead).toBe(false);
    expect(monsterOf(state).hp).toBe(100);
    expect(monsterOf(state).pos).toEqual({ x: 4.5, y: 4.5 });
    expect(monsterOf(state).respawnAt).toBeNull();
  });
});

describe("ai: 怪物的施法", () => {
  const casting = contentWith((raw) => {
    raw.skills["spit"] = {
      id: "spit",
      nameKey: "skill.bite.name",
      iconId: "icon.test",
      castTicks: 10,
      cooldownTicks: 100,
      triggersGcd: true,
      cost: null,
      range: 6,
      target: "enemy",
      movableWhileCasting: false,
      interruptLockoutTicks: 40,
      effects: [{ kind: "damage", school: "frost", base: 7, powerCoef: 0 }],
    };
    (raw.monsters["dummy"] as { skills: unknown[] }).skills = [
      { skillId: "bite", weight: 1 },
      { skillId: "spit", weight: 1, minRange: 3 },
    ];
  });

  it("距离在 minRange 以上时用远程施法技能，施法期间站住不动，完成后命中", () => {
    const state = newGame(casting);
    state.player.pos = { x: 2.5, y: 1.5 };
    monsterOf(state).pos = { x: 5.5, y: 1.5 };
    monsterOf(state).home = { x: 5.5, y: 1.5 };
    const first = step(state, [], casting);
    expect(first).toContainEqual({
      type: "castStart",
      entityId: monsterOf(state).id,
      skillId: "spit",
    });
    expect(monsterOf(state).cast?.endsAt).toBe(10);
    const posDuringCast = { ...monsterOf(state).pos };
    const events = run(state, casting, 10);
    expect(monsterOf(state).pos).toEqual(posDuringCast);
    expect(events).toContainEqual({
      type: "damage",
      sourceId: monsterOf(state).id,
      targetId: state.player.id,
      amount: 7,
      skillId: "spit",
    });
  });

  it("怪物被打死时施法被取消", () => {
    const state = newGame(casting);
    state.player.pos = { x: 2.5, y: 1.5 };
    state.player.targetId = monsterOf(state).id;
    monsterOf(state).pos = { x: 5.5, y: 1.5 };
    monsterOf(state).home = { x: 5.5, y: 1.5 };
    step(state, [], casting);
    expect(monsterOf(state).cast).not.toBeNull();
    monsterOf(state).hp = 1;
    step(state, [{ type: "useSkill", skillId: "zap" }], casting);
    expect(monsterOf(state).dead).toBe(true);
    expect(monsterOf(state).cast).toBeNull();
  });
});

describe("ai: 技能抽取用 state.rng，可复现", () => {
  it("同种子两次运行，状态逐字节相同", () => {
    const script: Command[] = [];
    const a = newGame(content, { seed: 7 });
    const b = newGame(content, { seed: 7 });
    for (const state of [a, b]) run(state, content, 300, script);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

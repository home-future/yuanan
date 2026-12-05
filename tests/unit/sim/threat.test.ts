import { describe, expect, it } from "vitest";
import { currentTargetId, step, type GameState, type SimEvent } from "../../../src/sim";
import { dealDamage } from "../../../src/sim/systems/effects";
import { addThreat, topThreat } from "../../../src/sim/threat";
import { addAlly, contentWith, fixtureContent, monsterOf, newGame, run } from "../helpers";

const content = fixtureContent();

describe("threat: 仇恨表", () => {
  const monster = () => monsterOf(newGame(content));

  it("按 value 降序；同值按 sourceId 升序", () => {
    const m = monster();
    addThreat(m, 5, 10);
    addThreat(m, 3, 10);
    addThreat(m, 9, 30);
    expect(m.threat.map((t) => t.sourceId)).toEqual([9, 3, 5]);
    expect(topThreat(m)).toBe(9);
  });

  it("同一来源的仇恨累加并重新排序（两名战斗者的场景，M3 的前置）", () => {
    const m = monster();
    addThreat(m, 1, 20);
    addThreat(m, 2, 15);
    expect(topThreat(m)).toBe(1);
    addThreat(m, 2, 10);
    expect(topThreat(m)).toBe(2);
    expect(m.threat).toEqual([
      { sourceId: 2, value: 25 },
      { sourceId: 1, value: 20 },
    ]);
  });

  it("空表没有最高者", () => {
    expect(topThreat(monster())).toBeNull();
  });
});

/** 怪物 bite 打出的伤害按目标分组。 */
function bitesByTarget(state: GameState, events: SimEvent[]): Map<number, number> {
  const out = new Map<number, number>();
  const m = monsterOf(state);
  for (const e of events) {
    if (e.type === "damage" && e.sourceId === m.id) {
      out.set(e.targetId, (out.get(e.targetId) ?? 0) + 1);
    }
  }
  return out;
}

/** 玩家和盟友都贴在怪物身边（bite 射程 1.6 内），怪物已在战斗中，不需要走动就能打到任何一个。 */
function twoCombatants() {
  const state = newGame(content);
  const m = monsterOf(state); // (4.5, 4.5)
  state.player.pos = { x: 3.3, y: 4.5 };
  const ally = addAlly(state, content, { pos: { x: 4.5, y: 3.3 } });
  m.ai = "fight";
  return { state, m, ally };
}

/** 以 sourceId 的名义打怪物一下（走规则层的 dealDamage，仇恨 = 伤害 × threatMult）。 */
function hitMonster(state: GameState, sourceId: number, base: number): void {
  dealDamage(
    state,
    content,
    { sourceId, target: monsterOf(state), school: "physical", base, powerCoef: 0, skillId: "zap" },
    [],
  );
}

describe("threat: 两名战斗者的目标选择", () => {
  it("怪物攻击仇恨最高者；被反超后改打新的最高者", () => {
    const { state, m, ally } = twoCombatants();
    hitMonster(state, state.player.id, 10);
    hitMonster(state, ally.id, 30);
    expect(m.threat.map((t) => t.sourceId)).toEqual([ally.id, state.player.id]);
    expect(currentTargetId(state, m)).toBe(ally.id);

    const first = bitesByTarget(state, run(state, content, 41));
    expect(first.get(ally.id)).toBe(3); // tick 0、20、40
    expect(first.has(state.player.id)).toBe(false);

    // 玩家打出更多伤害，仇恨反超
    hitMonster(state, state.player.id, 25);
    expect(topThreat(m)).toBe(state.player.id);
    const second = bitesByTarget(state, run(state, content, 40));
    expect(second.get(state.player.id)).toBeGreaterThan(0);
    expect(second.has(ally.id)).toBe(false);
    expect(m.ai).toBe("fight");
  });

  it("仇恨最高者死亡：改打仇恨次高的存活者，不回归；仇恨值保留", () => {
    const { state, m, ally } = twoCombatants();
    hitMonster(state, state.player.id, 10);
    hitMonster(state, ally.id, 30);
    ally.dead = true;
    expect(currentTargetId(state, m)).toBe(state.player.id);
    const bites = bitesByTarget(state, run(state, content, 21));
    expect(bites.get(state.player.id)).toBeGreaterThan(0);
    expect(bites.has(ally.id)).toBe(false);
    expect(m.ai).not.toBe("leash");
    expect(m.threat.map((t) => t.sourceId)).toEqual([ally.id, state.player.id]);
  });

  it("仇恨表里的来源都死了或不在场：没有目标，怪物回归", () => {
    const { state, m, ally } = twoCombatants();
    m.threat = [
      { sourceId: 99, value: 50 }, // 不在场
      { sourceId: ally.id, value: 30 },
      { sourceId: state.player.id, value: 10 },
    ];
    expect(currentTargetId(state, m)).toBe(ally.id);
    ally.dead = true;
    state.player.dead = true;
    expect(currentTargetId(state, m)).toBeNull();
    step(state, [], content);
    expect(m.ai).toBe("leash");
  });

  it("嘲讽生效时强制目标优先于仇恨表；被嘲讽者死亡时提前回到仇恨表", () => {
    const { state, m, ally } = twoCombatants();
    hitMonster(state, state.player.id, 50);
    hitMonster(state, ally.id, 10);
    m.forcedTargetId = ally.id;
    m.forcedTargetUntil = state.tick + 60;
    expect(currentTargetId(state, m)).toBe(ally.id);
    ally.dead = true;
    expect(currentTargetId(state, m)).toBe(state.player.id);
  });
});

describe("threat: 脱离 leashRange", () => {
  const short = contentWith((raw) => {
    (raw.monsters["dummy"] as { leashRange: number }).leashRange = 2.5;
  });

  it("两名来源都在仇恨表里、嘲讽生效中：超出 leashRange 后回归、回满血、仇恨表与嘲讽清空", () => {
    const state = newGame(short);
    const m = monsterOf(state);
    state.player.pos = { x: 10.5, y: 7.5 }; // 都离得很远，不会再次触发仇恨
    const ally = addAlly(state, short, { pos: { x: 10.5, y: 1.5 } });
    m.hp = 40;
    m.ai = "chase";
    m.threat = [
      { sourceId: ally.id, value: 30 },
      { sourceId: state.player.id, value: 10 },
    ];
    m.forcedTargetId = state.player.id;
    m.forcedTargetUntil = 1000;
    m.pos = { x: 4.5, y: 1.5 }; // 离出生点 (4.5, 4.5) 3 格，超过 2.5

    step(state, [], short);
    expect(m.ai).toBe("leash");
    expect(m.threat).toEqual([]);
    expect(m.forcedTargetId).toBeNull();
    expect(currentTargetId(state, m)).toBeNull();

    run(state, short, 80);
    expect(m.ai).toBe("idle");
    expect(m.pos).toEqual({ x: 4.5, y: 4.5 });
    expect(m.hp).toBe(m.maxHp);
    expect(m.threat).toEqual([]);
  });
});

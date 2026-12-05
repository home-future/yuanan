import { describe, expect, it } from "vitest";
import { step, xpForKill, type SimEvent } from "../../../src/sim";
import { addXp } from "../../../src/sim/systems/progression";
import { contentWith, fixtureContent, monsterOf, newGame, run } from "../helpers";

const content = fixtureContent();

function killMonster(state: ReturnType<typeof newGame>, c = content): SimEvent[] {
  state.player.targetId = monsterOf(state).id;
  state.player.pos = { x: 4.5, y: 3.5 };
  monsterOf(state).hp = 1;
  return run(state, c, 2, [{ type: "useSkill", skillId: "zap" }]);
}

describe("progression: 经验与升级", () => {
  it("击杀发放经验并请求存档（reason: kill）", () => {
    const state = newGame(content, { level: 2 });
    const events = killMonster(state);
    expect(state.player.xp).toBe(27); // 怪物 1 级、玩家 2 级：1 - 0.1 = 0.9 倍，30 * 0.9
    expect(events).toContainEqual({ type: "saveRequested", reason: "kill" });
    expect(events.some((e) => e.type === "levelUp")).toBe(false);
  });

  it("经验攒够升级：扣掉所需经验、保留余数，产生 levelUp 并列出新解锁技能", () => {
    const state = newGame(content, { level: 1, xp: 40 });
    const events = killMonster(state, content); // zap 要 2 级，1 级用不了，直接加经验
    expect(events.some((e) => e.type === "levelUp")).toBe(false);

    const direct: SimEvent[] = [];
    state.player.dead = false;
    addXp(state, content, 30, direct); // 40 + 30 = 70，需要 50 -> 2 级，余 20
    expect(state.player.level).toBe(2);
    expect(state.player.xp).toBe(20);
    expect(direct).toContainEqual({ type: "levelUp", level: 2, unlockedSkills: ["zap"] });
    expect(direct).toContainEqual({ type: "saveRequested", reason: "levelUp" });
  });

  it("2 级解锁 zap，3 级解锁 ignite", () => {
    const state = newGame(content, { level: 1 });
    const events: SimEvent[] = [];
    addXp(state, content, 50, events);
    addXp(state, content, 100, events);
    const unlocks = events.flatMap((e) => (e.type === "levelUp" ? [e.unlockedSkills] : []));
    expect(unlocks).toEqual([["zap"], ["ignite"]]);
  });

  it("一次拿到很多经验可以连升多级", () => {
    const state = newGame(content, { level: 1 });
    const events: SimEvent[] = [];
    addXp(state, content, 750 + 250, events); // 50+100+150+200+250 = 750 到 6 级，余 250
    expect(state.player.level).toBe(6);
    expect(state.player.xp).toBe(250);
    expect(events.filter((e) => e.type === "levelUp")).toHaveLength(5);
  });

  it("升级重算最大生命与 power，并把增加的生命补上", () => {
    const state = newGame(content, { level: 1 });
    state.player.hp = 60;
    addXp(state, content, 50, []);
    expect(state.player.maxHp).toBe(110);
    expect(state.player.hp).toBe(70);
  });

  it("满级后不再涨经验", () => {
    const state = newGame(content, { level: 10 });
    const events: SimEvent[] = [];
    addXp(state, content, 999, events);
    expect(state.player.level).toBe(10);
    expect(state.player.xp).toBe(0);
    expect(events).toEqual([]);
  });

  it("升到满级时多余的经验清零", () => {
    const state = newGame(content, { level: 9 });
    addXp(state, content, 450 + 77, []);
    expect(state.player.level).toBe(10);
    expect(state.player.xp).toBe(0);
  });

  it("等级差缩放：高于玩家的怪给更多，低于的给更少，差太多为 0，有上限", () => {
    expect(xpForKill(content, 5, 5, 30)).toBe(30);
    expect(xpForKill(content, 5, 7, 30)).toBe(36);
    expect(xpForKill(content, 5, 2, 30)).toBe(21);
    expect(xpForKill(content, 10, 1, 30)).toBe(3); // 差 9 级：1 - 0.9 = 0.1 倍
    const steep = contentWith((raw) => {
      (raw.balance["global"] as { xpLevelDiffStep: number }).xpLevelDiffStep = 0.2;
    });
    expect(xpForKill(steep, 10, 1, 30)).toBe(0); // 倍率不会低于 0
    expect(xpForKill(content, 1, 10, 30)).toBe(45); // 上限 1.5 倍
  });

  it("死亡的玩家击杀怪物不拿经验（同一 tick 内同归于尽）", () => {
    const state = newGame(content, { level: 2 });
    state.player.dead = true;
    monsterOf(state).dead = true;
    run(state, content, 1);
    expect(state.player.xp).toBe(0);
  });
});

describe("deaths: 死亡处理", () => {
  it("怪物死亡：清空目标、状态、仇恨，发出 death", () => {
    const state = newGame(content, { level: 2 });
    monsterOf(state).statuses.push({
      defId: "burn",
      sourceId: 1,
      appliedAt: 0,
      expiresAt: 100,
      stacks: 1,
      nextTickAt: 20,
    });
    const events = killMonster(state);
    expect(events).toContainEqual({ type: "death", entityId: monsterOf(state).id });
    expect(state.player.targetId).toBeNull();
    expect(monsterOf(state).statuses).toEqual([]);
    expect(monsterOf(state).threat).toEqual([]);
  });

  it("玩家死亡：施法被清掉，按 playerRespawnTicks 在出生点满血满法力复活，无惩罚", () => {
    const state = newGame(content, { level: 2 });
    state.player.pos = { x: 9.5, y: 7.5 };
    state.player.resource!.value = 3;
    state.player.cast = { skillId: "bolt", targetId: 2, startedAt: 0, endsAt: 20 };
    state.player.dead = true;
    state.player.hp = 0;
    const events = step(state, [], content);
    expect(events).toContainEqual({ type: "death", entityId: state.player.id });
    expect(state.player.cast).toBeNull();
    expect(state.player.respawnAt).toBe(60);
    run(state, content, 59); // 到 tick 59
    expect(state.player.dead).toBe(true);
    step(state, [], content); // tick 60
    expect(state.player.dead).toBe(false);
    expect(state.player.hp).toBe(state.player.maxHp);
    expect(state.player.resource!.value).toBe(100);
    expect(state.player.pos).toEqual({ x: 2.5, y: 4.5 });
    expect(state.player.level).toBe(2);
  });
});

describe("resources: 法力恢复", () => {
  const regen = contentWith((raw) => {
    (raw.classes["caster"] as { resource: { regenPerTick: number } }).resource.regenPerTick = 0.5;
    (raw.monsters["dummy"] as { aggroRange: number }).aggroRange = 0.1;
  });

  it("每 tick 恢复，不超过上限", () => {
    const state = newGame(regen);
    state.player.resource!.value = 90;
    run(state, regen, 10);
    expect(state.player.resource!.value).toBeCloseTo(95, 9);
    run(state, regen, 100);
    expect(state.player.resource!.value).toBe(100);
  });

  it("死亡时不恢复", () => {
    const state = newGame(regen);
    state.player.resource!.value = 10;
    state.player.dead = true;
    state.player.respawnAt = 1000;
    run(state, regen, 10);
    expect(state.player.resource!.value).toBe(10);
  });
});

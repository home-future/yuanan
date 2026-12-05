import { describe, expect, it } from "vitest";
import type { RawContent } from "../../../src/content";
import { step, type Command } from "../../../src/sim";
import { contentWith, monsterOf, newGame, run } from "../helpers";

function quiet(mutate: (raw: RawContent) => void = () => {}) {
  return contentWith((raw) => {
    (raw.monsters["dummy"] as { aggroRange: number }).aggroRange = 0.1;
    mutate(raw);
  });
}

const zap: Command = { type: "useSkill", skillId: "zap" };
const bolt: Command = { type: "useSkill", skillId: "bolt" };
const ignite: Command = { type: "useSkill", skillId: "ignite" };

function setup(content: ReturnType<typeof quiet>, level = 3) {
  const state = newGame(content, { level });
  state.player.targetId = monsterOf(state).id;
  return state;
}

describe("effects: damage", () => {
  it("物理伤害按护甲减伤：防御 / (防御 + K)", () => {
    const content = quiet((raw) => {
      (raw.monsters["dummy"] as { stats: { armor: number } }).stats.armor = 100; // 减伤 50%
      (raw.skills["zap"] as { effects: { base: number }[] }).effects[0]!.base = 10;
    });
    const state = setup(content);
    step(state, [zap], content);
    expect(monsterOf(state).hp).toBe(95); // 10 * 0.5 = 5
  });

  it("法术伤害按抗性减伤，不看护甲", () => {
    const content = quiet((raw) => {
      const stats = (raw.monsters["dummy"] as { stats: { armor: number; resist: number } }).stats;
      stats.armor = 100;
      stats.resist = 100;
    });
    const state = setup(content);
    step(state, [bolt], content);
    run(state, content, 19);
    step(state, [], content);
    // power 14（3 级）-> raw 24，抗性 100 -> 12
    expect(monsterOf(state).hp).toBe(88);
  });

  it("结果四舍五入取整", () => {
    const content = quiet((raw) => {
      (raw.monsters["dummy"] as { stats: { armor: number } }).stats.armor = 100;
      (raw.skills["zap"] as { effects: { base: number }[] }).effects[0]!.base = 5; // 2.5 -> 3
    });
    const state = setup(content);
    step(state, [zap], content);
    expect(monsterOf(state).hp).toBe(97);
  });

  it("伤害最低为 1", () => {
    const content = quiet((raw) => {
      (raw.monsters["dummy"] as { stats: { armor: number } }).stats.armor = 1_000_000;
    });
    const state = setup(content);
    step(state, [zap], content);
    expect(monsterOf(state).hp).toBe(99);
  });

  it("伤害加上 powerCoef × 攻击者 power；power 随等级成长", () => {
    const content = quiet();
    const low = setup(content, 1); // power 10
    const high = setup(content, 5); // power 18
    for (const state of [low, high]) {
      step(state, [bolt], content);
      run(state, content, 19);
      step(state, [], content);
    }
    expect(monsterOf(low).hp).toBe(100 - 20); // 10 + 1.0 * 10
    expect(monsterOf(high).hp).toBe(100 - 28); // 10 + 1.0 * 18
  });

  it("血量不会低于 0；打死的怪标记 dead", () => {
    const content = quiet();
    const state = setup(content);
    monsterOf(state).hp = 2;
    step(state, [zap], content);
    expect(monsterOf(state).hp).toBe(0);
    expect(monsterOf(state).dead).toBe(true);
  });

  it("已死亡的目标不再受伤", () => {
    const content = quiet();
    const state = setup(content);
    monsterOf(state).hp = 0;
    monsterOf(state).dead = true;
    // 绕过 4.1 的目标检查，直接让 dealDamage 面对死者：靠状态伤害
    monsterOf(state).statuses.push({
      defId: "burn",
      sourceId: 1,
      appliedAt: 0,
      expiresAt: 100,
      stacks: 1,
      nextTickAt: 0,
    });
    const events = step(state, [], content);
    expect(events.filter((e) => e.type === "damage")).toEqual([]);
  });

  it("怪物攻击玩家同样走减伤与取整", () => {
    const content = contentWith((raw) => {
      const stats = (raw.monsters["dummy"] as { stats: { power: number } }).stats;
      stats.power = 0;
    });
    const state = newGame(content);
    state.player.pos = { x: 4.5, y: 3.5 }; // 贴在怪物旁边（距离 1）
    const events = run(state, content, 3);
    expect(events).toContainEqual({
      type: "damage",
      sourceId: monsterOf(state).id,
      targetId: state.player.id,
      amount: 5,
      skillId: "bite",
    });
  });
});

describe("effects: applyStatus（持续伤害）", () => {
  it("每 20 tick 结算一次，持续 100 tick 共 5 次，到期移除", () => {
    const content = quiet();
    const state = setup(content);
    const events = run(state, content, 101, [ignite]); // tick 0..100
    const ticks = events.filter((e) => e.type === "damage" && e.skillId === null);
    expect(ticks).toHaveLength(5);
    expect(ticks.every((e) => e.type === "damage" && e.amount === 4)).toBe(true);
    expect(monsterOf(state).hp).toBe(80);
    expect(monsterOf(state).statuses).toEqual([]);
  });

  it("状态记录来源与到期时间", () => {
    const content = quiet();
    const state = setup(content);
    step(state, [ignite], content);
    expect(monsterOf(state).statuses).toEqual([
      { defId: "burn", sourceId: 1, appliedAt: 0, expiresAt: 100, stacks: 1, nextTickAt: 20 },
    ]);
  });

  it("同一来源再次施加：刷新持续时间，不叠层、不重复结算", () => {
    const content = quiet();
    const state = setup(content);
    step(state, [ignite], content); // tick 0
    run(state, content, 50); // tick 1..50
    step(state, [ignite], content); // tick 51：刷新
    expect(monsterOf(state).statuses).toHaveLength(1);
    expect(monsterOf(state).statuses[0]!.expiresAt).toBe(151);
    expect(monsterOf(state).statuses[0]!.stacks).toBe(1);
    const events = run(state, content, 120);
    const ticks = events.filter((e) => e.type === "damage" && e.skillId === null);
    // 20、40 已在刷新前结算；刷新后继续按原节奏 60、80、…、140：共 5 次
    expect(ticks.length).toBe(5);
  });

  it("持续伤害打死目标：标记 dead 并发放死亡", () => {
    const content = quiet();
    const state = setup(content);
    monsterOf(state).hp = 3;
    const events = run(state, content, 22, [ignite]);
    expect(monsterOf(state).dead).toBe(true);
    expect(events).toContainEqual({ type: "death", entityId: monsterOf(state).id });
  });

  it("施加状态使怪物进入战斗并把施放者记入仇恨表", () => {
    const content = quiet();
    const state = setup(content);
    step(state, [ignite], content);
    expect(monsterOf(state).ai).not.toBe("idle");
    expect(monsterOf(state).threat.map((t) => t.sourceId)).toEqual([state.player.id]);
  });

  it("对已死亡的目标不再施加状态", () => {
    const content = quiet();
    const state = setup(content);
    monsterOf(state).dead = true;
    expect(
      step(state, [ignite], content).some((e) => e.type === "commandRejected"),
    ).toBe(true);
    expect(monsterOf(state).statuses).toEqual([]);
  });
});

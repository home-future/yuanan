import { describe, expect, it } from "vitest";
import type { RawContent } from "../../../src/content";
import { step, type Command, type GameState, type SimEvent } from "../../../src/sim";
import { contentWith, monsterOf, newGame, run } from "../helpers";

/** 怪物不会主动攻击（仇恨半径很小），这样测试里只有玩家在行动。 */
function quiet(mutate: (raw: RawContent) => void = () => {}) {
  return contentWith((raw) => {
    (raw.monsters["dummy"] as { aggroRange: number }).aggroRange = 0.1;
    mutate(raw);
  });
}

const content = quiet();
const useBolt: Command = { type: "useSkill", skillId: "bolt" };
const useZap: Command = { type: "useSkill", skillId: "zap" };

function ready(options: { level?: number } = {}): GameState {
  const state = newGame(content, options);
  state.player.targetId = monsterOf(state).id;
  return state;
}

function rejected(events: SimEvent[]): string[] {
  return events.flatMap((e) => (e.type === "commandRejected" ? [e.reason] : []));
}

describe("程序设计 §3.4 · 4.1 使用请求：每一步失败都返回 commandRejected", () => {
  it("1. 施法者已死亡 -> dead", () => {
    const state = ready();
    state.player.dead = true;
    expect(rejected(step(state, [useBolt], content))).toEqual(["dead"]);
    expect(state.player.cast).toBeNull();
  });

  it("1. 正在施法中 -> casting", () => {
    const state = ready();
    step(state, [useBolt], content);
    expect(state.player.cast).not.toBeNull();
    expect(rejected(step(state, [useBolt], content))).toEqual(["casting"]);
  });

  it("2. 技能未解锁 -> notUnlocked（zap 2 级解锁，1 级玩家用不了）", () => {
    const state = ready({ level: 1 });
    const events = step(state, [useZap], content);
    expect(events).toContainEqual({
      type: "commandRejected",
      reason: "notUnlocked",
      skillId: "zap",
    });
  });

  it("2. 技能不存在或不属于该职业 -> invalid", () => {
    const state = ready();
    expect(rejected(step(state, [{ type: "useSkill", skillId: "no-such" }], content))).toEqual([
      "invalid",
    ]);
    expect(rejected(step(state, [{ type: "useSkill", skillId: "bite" }], content))).toEqual([
      "invalid",
    ]);
  });

  it("3. 技能自身冷却未过 -> onCooldown；到点那一刻可用", () => {
    const state = ready();
    step(state, [useZap], content); // tick 0 使用，冷却 60 tick，到 tick 60 可再用
    state.player.resource!.value = 100;
    run(state, content, 58); // 现在 state.tick = 59
    expect(rejected(step(state, [useZap], content))).toEqual(["onCooldown"]); // tick 59
    expect(state.tick).toBe(60);
    expect(rejected(step(state, [useZap], content))).toEqual([]); // tick 60
  });

  it("3. 自身冷却先于公共冷却检查", () => {
    const state = ready();
    state.player.cooldowns["bolt"] = 100;
    state.player.gcdUntil = 100;
    expect(rejected(step(state, [useBolt], content))).toEqual(["onCooldown"]);
  });

  it("4. 公共冷却 20 tick 内第二个触发公共冷却的技能被拒 -> onGcd", () => {
    const state = ready();
    step(state, [{ type: "useSkill", skillId: "ignite" }], content); // 瞬发，触发公共冷却
    expect(state.player.gcdUntil).toBe(20);
    run(state, content, 18); // state.tick = 19
    expect(rejected(step(state, [useBolt], content))).toEqual(["onGcd"]); // tick 19
    expect(rejected(step(state, [useBolt], content))).toEqual([]); // tick 20 通过
  });

  it("4. 不触发公共冷却的技能不受公共冷却限制", () => {
    const state = ready();
    step(state, [{ type: "useSkill", skillId: "ignite" }], content);
    expect(state.player.gcdUntil).toBe(20);
    expect(rejected(step(state, [useZap], content))).toEqual([]);
    expect(monsterOf(state).hp).toBe(95);
  });

  it("4. 不触发公共冷却的技能自己不推公共冷却", () => {
    const state = ready();
    step(state, [useZap], content);
    expect(state.player.gcdUntil).toBe(0);
  });

  it("5. 资源不足 -> noResource，资源恰好够则通过", () => {
    const state = ready();
    state.player.resource!.value = 9;
    expect(rejected(step(state, [useBolt], content))).toEqual(["noResource"]);
    state.player.resource!.value = 10;
    expect(rejected(step(state, [useBolt], content))).toEqual([]);
  });

  it("6. 没有目标 -> noTarget", () => {
    const state = ready();
    state.player.targetId = null;
    expect(rejected(step(state, [useBolt], content))).toEqual(["noTarget"]);
  });

  it("6. 目标已死亡或 id 不存在 -> noTarget", () => {
    const dead = ready();
    monsterOf(dead).dead = true;
    expect(rejected(step(dead, [useBolt], content))).toEqual(["noTarget"]);
    const missing = ready();
    expect(
      rejected(step(missing, [{ type: "useSkill", skillId: "bolt", targetId: 99 }], content)),
    ).toEqual(["noTarget"]);
  });

  it("6. 目标不是敌人（对自己用）-> noTarget", () => {
    const state = ready();
    expect(
      rejected(
        step(state, [{ type: "useSkill", skillId: "bolt", targetId: state.player.id }], content),
      ),
    ).toEqual(["noTarget"]);
  });

  it("6. 超出射程 -> outOfRange；恰在射程边缘通过", () => {
    const state = ready();
    state.player.pos = { x: 2.5, y: 1.5 }; // 第 1 行是空地，没有墙挡视线
    monsterOf(state).pos = { x: 2.5 + 6.01, y: 1.5 };
    expect(rejected(step(state, [useBolt], content))).toEqual(["outOfRange"]);
    monsterOf(state).pos = { x: 2.5 + 6, y: 1.5 };
    expect(rejected(step(state, [useBolt], content))).toEqual([]);
  });

  it("6. 视线被墙挡住 -> outOfRange（墙在 x=6 一列，y=3..5）", () => {
    const state = ready();
    monsterOf(state).pos = { x: 7.5, y: 4.5 }; // 距离 5，在射程内，但中间隔着墙
    expect(rejected(step(state, [useBolt], content))).toEqual(["outOfRange"]);
    monsterOf(state).pos = { x: 7.5, y: 1.5 }; // 绕到墙上方的空地
    state.player.pos = { x: 4.5, y: 1.5 };
    expect(rejected(step(state, [useBolt], content))).toEqual([]);
  });

  it("命令里的 targetId 优先于当前目标", () => {
    const state = ready();
    state.player.targetId = null;
    const events = step(
      state,
      [{ type: "useSkill", skillId: "bolt", targetId: monsterOf(state).id }],
      content,
    );
    expect(rejected(events)).toEqual([]);
    expect(state.player.cast?.targetId).toBe(monsterOf(state).id);
  });

  it("7. 通过后：触发公共冷却、设置施法条、产生 castStart；资源此时不扣", () => {
    const state = ready();
    const events = step(state, [useBolt], content);
    expect(state.player.gcdUntil).toBe(20);
    expect(state.player.cast).toEqual({
      skillId: "bolt",
      targetId: monsterOf(state).id,
      startedAt: 0,
      endsAt: 20,
    });
    expect(events).toContainEqual({
      type: "castStart",
      entityId: state.player.id,
      skillId: "bolt",
    });
    expect(state.player.resource!.value).toBe(100);
  });

  it("7. 瞬发技能（castTicks 为 0）立即结算，不进入施法状态", () => {
    const state = ready();
    step(state, [useZap], content);
    expect(state.player.cast).toBeNull();
    expect(monsterOf(state).hp).toBe(95);
    expect(state.player.resource!.value).toBe(95);
  });

  it("同一 tick 内多个指令按到达顺序处理", () => {
    const state = newGame(content);
    const events = step(
      state,
      [{ type: "selectTarget", targetId: monsterOf(state).id }, useBolt, useBolt],
      content,
    );
    expect(state.player.cast).not.toBeNull(); // 先选目标，再施法
    expect(rejected(events)).toEqual(["casting"]); // 第二个 useBolt 被拒

    const reversed = newGame(content);
    const events2 = step(
      reversed,
      [useBolt, { type: "selectTarget", targetId: monsterOf(reversed).id }],
      content,
    );
    expect(rejected(events2)).toEqual(["noTarget"]); // 顺序反过来，施法时还没有目标
  });
});

describe("程序设计 §3.4 · 4.2 结算", () => {
  it("施法完成在 startedAt + castTicks：之前 tick 不结算，到点结算并产生 castComplete", () => {
    const state = ready();
    step(state, [useBolt], content); // tick 0 开始，tick 20 完成
    run(state, content, 19); // 执行到 tick 19
    expect(monsterOf(state).hp).toBe(100);
    const events = step(state, [], content); // tick 20
    expect(events).toContainEqual({
      type: "castComplete",
      entityId: state.player.id,
      skillId: "bolt",
    });
    expect(state.player.cast).toBeNull();
    // power = 10 + 2 * 2 = 14；raw = 10 + 14 = 24；resist 0 -> 24
    expect(monsterOf(state).hp).toBe(76);
    expect(events).toContainEqual({
      type: "damage",
      sourceId: state.player.id,
      targetId: monsterOf(state).id,
      amount: 24,
      skillId: "bolt",
    });
  });

  it("2. 完成时才扣资源；3. 完成时才起冷却", () => {
    const state = ready();
    step(state, [useBolt], content);
    run(state, content, 19);
    expect(state.player.resource!.value).toBe(100);
    step(state, [], content);
    expect(state.player.resource!.value).toBe(90);
    // zap 有 60 tick 冷却：瞬发在使用那个 tick 起冷却
    const zapper = ready();
    step(zapper, [useZap], content);
    expect(zapper.player.cooldowns["zap"]).toBe(60);
  });

  it("1. 完成时目标已死亡：施法失败 targetLost，不扣资源，不触发 40 tick 打断冷却", () => {
    const state = ready();
    step(state, [useBolt], content);
    monsterOf(state).dead = true;
    const events = run(state, content, 20);
    expect(events).toContainEqual({
      type: "castInterrupted",
      entityId: state.player.id,
      skillId: "bolt",
      reason: "targetLost",
    });
    expect(state.player.cast).toBeNull();
    expect(state.player.resource!.value).toBe(100);
    expect(state.player.cooldowns["bolt"]).toBeUndefined();
  });

  it("1. 完成时目标已走出射程：同样 targetLost", () => {
    const state = ready();
    step(state, [useBolt], content);
    monsterOf(state).pos = { x: 11, y: 7 };
    const events = run(state, content, 20);
    expect(events.some((e) => e.type === "castInterrupted" && e.reason === "targetLost")).toBe(
      true,
    );
    expect(state.player.resource!.value).toBe(100);
    expect(state.player.cooldowns["bolt"]).toBeUndefined();
  });

  it("6. 伤害打到 0 血：目标标记 dead，同一 tick 的死亡步骤发放死亡事件", () => {
    const state = ready();
    monsterOf(state).hp = 10;
    step(state, [useBolt], content);
    const events = run(state, content, 20);
    expect(monsterOf(state).dead).toBe(true);
    expect(monsterOf(state).hp).toBe(0);
    expect(events).toContainEqual({ type: "death", entityId: monsterOf(state).id });
  });

  it("5. 受伤的怪进入战斗，并把攻击者放入仇恨表", () => {
    const state = ready();
    expect(monsterOf(state).ai).toBe("idle");
    step(state, [useZap], content);
    // 受伤后进入战斗：距离 2 大于攻击距离 1.2，所以是追击
    expect(monsterOf(state).ai).toBe("chase");
    expect(monsterOf(state).threat).toEqual([{ sourceId: state.player.id, value: 5 }]);
  });
});

describe("程序设计 §3.4 · 4.3 施法中断", () => {
  it("本 tick 移动 -> 中断，原因 moved，技能进入 40 tick 冷却", () => {
    const state = ready();
    step(state, [useBolt], content); // tick 0
    run(state, content, 4); // tick 1-4
    // tick 5：开始向左移动（远离怪物，且不撞墙）
    const events = step(state, [{ type: "move", dir: { x: -1, y: 0 } }], content);
    expect(events).toContainEqual({
      type: "castInterrupted",
      entityId: state.player.id,
      skillId: "bolt",
      reason: "moved",
    });
    expect(state.player.cast).toBeNull();
    expect(state.player.cooldowns["bolt"]).toBe(5 + 40);
    expect(state.player.resource!.value).toBe(100); // 没扣资源
    expect(monsterOf(state).hp).toBe(100); // 没造成伤害
  });

  it("中断后 40 tick 内不能再用该技能，第 40 tick 起可以；公共冷却仍按原来的 20 tick", () => {
    const state = ready();
    step(state, [useBolt], content); // tick 0
    step(state, [{ type: "move", dir: { x: -1, y: 0 } }], content); // tick 1 中断，冷却到 41
    step(state, [{ type: "move", dir: null }], content); // tick 2 停下
    expect(state.player.gcdUntil).toBe(20); // 公共冷却没有因为中断而延长或取消
    run(state, content, 37); // 执行到 tick 39
    expect(rejected(step(state, [useBolt], content))).toEqual(["onCooldown"]); // tick 40
    expect(rejected(step(state, [useBolt], content))).toEqual([]); // tick 41
  });

  it("没有真正移动（顶着墙、位置没变）不算移动，施法不中断", () => {
    const state = ready();
    state.player.pos = { x: 1.3, y: 4.5 }; // 贴着左边的墙
    step(state, [useBolt], content);
    const events = step(state, [{ type: "move", dir: { x: -1, y: 0 } }], content);
    expect(events.filter((e) => e.type === "castInterrupted")).toEqual([]);
    expect(state.player.cast).not.toBeNull();
  });

  it("可以边走边施法的技能（movableWhileCasting）不被移动打断", () => {
    const walker = quiet((raw) => {
      (raw.skills["bolt"] as { movableWhileCasting: boolean }).movableWhileCasting = true;
    });
    const state = newGame(walker);
    state.player.targetId = monsterOf(state).id;
    step(state, [useBolt], walker);
    const events = step(state, [{ type: "move", dir: { x: -1, y: 0 } }], walker);
    expect(events.filter((e) => e.type === "castInterrupted")).toEqual([]);
    expect(state.player.cast).not.toBeNull();
  });

  it("按住移动键时开始施法：当 tick 就被移动打断", () => {
    const state = ready();
    step(state, [{ type: "move", dir: { x: -1, y: 0 } }], content);
    const events = step(state, [useBolt], content);
    expect(events).toContainEqual({
      type: "castInterrupted",
      entityId: state.player.id,
      skillId: "bolt",
      reason: "moved",
    });
  });

  it("瞬发技能不受移动影响", () => {
    const state = ready();
    step(state, [{ type: "move", dir: { x: -1, y: 0 } }], content);
    expect(rejected(step(state, [useZap], content))).toEqual([]);
    expect(monsterOf(state).hp).toBe(95);
  });

  it("interrupt 效果打断目标施法：原因 interrupted，被打断的技能进入冷却", () => {
    const interrupting = quiet((raw) => {
      const zap = raw.skills["zap"] as { effects: unknown[] };
      zap.effects = [{ kind: "interrupt" }];
    });
    const state = newGame(interrupting);
    const monster = monsterOf(state);
    state.player.targetId = monster.id;
    // 给怪物一个正在进行的施法
    monster.cast = { skillId: "bolt", targetId: state.player.id, startedAt: 0, endsAt: 30 };
    const events = step(state, [useZap], interrupting);
    expect(events).toContainEqual({
      type: "castInterrupted",
      entityId: monster.id,
      skillId: "bolt",
      reason: "interrupted",
    });
    expect(monster.cast).toBeNull();
    expect(monster.cooldowns["bolt"]).toBe(0 + 40);
  });

  it("interrupt 效果打在没有施法的目标上：什么也不发生", () => {
    const interrupting = quiet((raw) => {
      (raw.skills["zap"] as { effects: unknown[] }).effects = [{ kind: "interrupt" }];
    });
    const state = newGame(interrupting);
    state.player.targetId = monsterOf(state).id;
    const events = step(state, [useZap], interrupting);
    expect(events.filter((e) => e.type === "castInterrupted")).toEqual([]);
  });

  it("主动取消（cancelCast）：中断，原因 cancelled，不触发冷却，公共冷却照旧", () => {
    const state = ready();
    step(state, [useBolt], content);
    const events = step(state, [{ type: "cancelCast" }], content);
    expect(events).toContainEqual({
      type: "castInterrupted",
      entityId: state.player.id,
      skillId: "bolt",
      reason: "cancelled",
    });
    expect(state.player.cast).toBeNull();
    expect(state.player.cooldowns["bolt"]).toBeUndefined();
    expect(state.player.gcdUntil).toBe(20);
    expect(state.player.resource!.value).toBe(100);
  });

  it("没有在施法时取消：无事发生", () => {
    const state = ready();
    expect(step(state, [{ type: "cancelCast" }], content)).toEqual([]);
  });

  it("施法者死亡时施法条被清掉，没有结算", () => {
    const state = ready();
    step(state, [useBolt], content);
    state.player.dead = true;
    run(state, content, 25);
    expect(monsterOf(state).hp).toBe(100);
    expect(state.player.cast).toBeNull();
  });
});

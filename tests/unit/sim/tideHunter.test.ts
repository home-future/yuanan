import { describe, expect, it } from "vitest";
import { buildContentDb, type ContentDb } from "../../../src/content";
import { createNewGame, type GameState, type SimEvent } from "../../../src/sim";
import { resourceSystem } from "../../../src/sim/systems/resources";
import { trapSystem } from "../../../src/sim/systems/traps";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { run } from "../helpers";

/**
 * 潮猎（M1-04）：专注、绊索陷阱、后跃，用真实内容数据验证。
 * 数值都从内容里读，改平衡数值不会让这些测试失效。
 * 登岸滩地图里 (12, 7)、(12, 8) 两格是一段竖墙，后跃的碰撞测试用它。
 */
const content: ContentDb = buildContentDb(
  loadContentFromFs(new URL("../../../content/", import.meta.url)),
);
const MAP = "landing-beach";
const CLASS = "tide-hunter";

function newHunter(level: number, seed = 1): GameState {
  return createNewGame(content, { mapId: MAP, classId: CLASS, name: "潮猎", seed, level });
}

function monster(state: GameState) {
  const m = state.monsters[0];
  if (!m) throw new Error("没有怪物");
  return m;
}

/** 让怪物在测试期间不出手。 */
function pacify(state: GameState): void {
  const m = monster(state);
  for (const s of content.getMonster(m.defId).skills) m.cooldowns[s.skillId] = 1_000_000;
}

function trapDamage(events: SimEvent[]): SimEvent[] {
  return events.filter((e) => e.type === "damage" && e.skillId === "tripwire-trap");
}

describe("潮猎: 内容", () => {
  it("1 个基础攻击、4 个主动技能（2、4、6、8 级解锁）、1 个被动，资源是专注", () => {
    const cls = content.getClass(CLASS);
    expect(cls.resource.kind).toBe("focus");
    expect(cls.skills.map((s) => s.unlockLevel)).toEqual([1, 2, 4, 6, 8]);
    expect(cls.skills.map((s) => s.skillId)).toEqual([
      "quick-shot",
      "steady-shot",
      "multi-shot",
      "tripwire-trap",
      "leap-back",
    ]);
    expect(cls.skills.every((s) => content.getSkill(s.skillId).passive === undefined)).toBe(true);
    expect(cls.passive).toBeDefined();
    expect(content.getSkill(cls.passive?.skillId ?? "").passive).toEqual({
      trigger: "damageTaken",
    });
  });
});

describe("潮猎: 专注", () => {
  it("专注恢复速度高于雾术师法力：同样从 0 开始跑 1 秒，潮猎回得更多", () => {
    const hunter = newHunter(4);
    const mage = createNewGame(content, {
      mapId: MAP,
      classId: "mist-mage",
      name: "雾术师",
      seed: 1,
      level: 4,
    });
    for (const s of [hunter, mage]) {
      const r = s.player.resource;
      if (!r) throw new Error("没有资源");
      r.value = 0;
    }
    for (let i = 0; i < 20; i++) {
      resourceSystem(hunter, content);
      resourceSystem(mage, content);
    }
    expect(hunter.player.resource?.kind).toBe("focus");
    expect(mage.player.resource?.kind).toBe("mana");
    const focus = hunter.player.resource?.value ?? 0;
    const mana = mage.player.resource?.value ?? 0;
    expect(mana).toBeGreaterThan(0);
    expect(focus).toBeGreaterThan(mana);
    expect(content.getClass(CLASS).resource.regenPerTick).toBeGreaterThan(
      content.getClass("mist-mage").resource.regenPerTick,
    );
  });

  it("专注恢复不超过上限", () => {
    const state = newHunter(4);
    for (let i = 0; i < 400; i++) resourceSystem(state, content);
    expect(state.player.resource?.value).toBe(state.player.resource?.max);
  });
});

describe("潮猎: 绊索陷阱", () => {
  const trap = content.getTrap("tripwire");

  /** 6 级潮猎在 (4.5, 6.5) 放下陷阱；怪物先放到触发范围外。 */
  function placed(): GameState {
    const state = newHunter(6);
    pacify(state);
    const m = monster(state);
    m.pos = { x: state.player.pos.x + trap.triggerRadius + 2, y: state.player.pos.y };
    const events = run(state, content, 1, [{ type: "useSkill", skillId: "tripwire-trap" }]);
    expect(events.filter((e) => e.type === "commandRejected")).toEqual([]);
    expect(state.groundObjects).toHaveLength(1);
    return state;
  }

  it("放在施法者脚下，扣专注；怪物在触发范围外时不触发", () => {
    const state = placed();
    const obj = state.groundObjects[0];
    expect(obj).toMatchObject({ kind: "trap", trapId: "tripwire", ownerId: state.player.id });
    expect(obj?.pos).toEqual({ x: 4.5, y: 6.5 });
    const cost = content.getSkill("tripwire-trap").cost?.amount ?? 0;
    expect(state.player.resource?.value).toBeLessThanOrEqual(
      (state.player.resource?.max ?? 0) - cost + 1,
    );

    const events: SimEvent[] = [];
    trapSystem(state, content, events);
    expect(events).toEqual([]);
    expect(state.groundObjects).toHaveLength(1);
    expect(monster(state).hp).toBe(monster(state).maxHp);
  });

  it("怪物进入触发范围时生效（伤害 + 定身）且只触发一次", () => {
    const state = placed();
    const m = monster(state);
    const trapPos = state.groundObjects[0]?.pos ?? { x: 0, y: 0 };
    m.pos = { x: trapPos.x + trap.triggerRadius - 0.1, y: trapPos.y };

    const first: SimEvent[] = [];
    trapSystem(state, content, first);
    expect(trapDamage(first)).toHaveLength(1);
    expect(m.hp).toBeLessThan(m.maxHp);
    expect(m.statuses.map((s) => s.defId)).toContain("snared");
    expect(state.groundObjects).toEqual([]);

    // 怪物一直站在原地，之后不再触发
    const hpAfter = m.hp;
    const later: SimEvent[] = [];
    for (let i = 0; i < 40; i++) trapSystem(state, content, later);
    expect(trapDamage(later)).toEqual([]);
    expect(m.hp).toBe(hpAfter);
  });

  it("走 step：追过来的怪踩中脚下的陷阱，整段战斗里只触发一次，定身期间不能移动", () => {
    const state = newHunter(6);
    pacify(state);
    run(state, content, 1, [{ type: "useSkill", skillId: "tripwire-trap" }]);
    const m = monster(state);
    // 让怪物发现玩家并追过来
    m.ai = "chase";
    m.threat = [{ sourceId: state.player.id, value: 1 }];

    const events: SimEvent[] = [];
    let rootedAt: { x: number; y: number } | null = null;
    let movedWhileRooted = false;
    for (let i = 0; i < 200; i++) {
      events.push(...run(state, content, 1));
      const snared = m.statuses.some((s) => s.defId === "snared");
      if (snared && rootedAt === null) rootedAt = { ...m.pos };
      else if (snared && rootedAt && (m.pos.x !== rootedAt.x || m.pos.y !== rootedAt.y)) {
        movedWhileRooted = true;
      }
    }
    expect(trapDamage(events)).toHaveLength(1);
    expect(rootedAt).not.toBeNull();
    expect(movedWhileRooted).toBe(false);
    expect(state.groundObjects).toEqual([]);
  });

  it("到期没被触发的陷阱消失；再放一个会顶掉旧的（maxActive）", () => {
    const state = placed();
    const first = state.groundObjects[0]?.id;
    state.player.cooldowns["tripwire-trap"] = 0;
    state.player.gcdUntil = 0;
    run(state, content, 1, [{ type: "useSkill", skillId: "tripwire-trap" }]);
    expect(state.groundObjects).toHaveLength(trap.maxActive);
    expect(state.groundObjects.map((o) => o.id)).not.toContain(first);

    state.tick += trap.durationTicks + 1;
    trapSystem(state, content, []);
    expect(state.groundObjects).toEqual([]);
  });
});

describe("潮猎: 后跃", () => {
  const distance = (() => {
    const effect = content.getSkill("leap-back").effects[0];
    if (effect?.kind !== "blink") throw new Error("后跃应是 blink 效果");
    return effect.distance;
  })();

  /** 8 级潮猎在 from，怪物在它左边 2 格并被选中，于是后跃方向是 +x。 */
  function leapFrom(from: { x: number; y: number }): GameState {
    const state = newHunter(8);
    pacify(state);
    const m = monster(state);
    state.player.pos = { ...from };
    m.pos = { x: from.x - 2, y: from.y };
    state.player.targetId = m.id;
    const events = run(state, content, 1, [{ type: "useSkill", skillId: "leap-back" }]);
    expect(events.filter((e) => e.type === "commandRejected")).toEqual([]);
    return state;
  }

  it("空地上背离目标跳满距离，落地后仍面朝目标", () => {
    const state = leapFrom({ x: 6.5, y: 9.5 });
    expect(state.player.pos.x).toBeCloseTo(6.5 + distance, 5);
    expect(state.player.pos.y).toBeCloseTo(9.5, 5);
    expect(state.player.facing.x).toBeLessThan(0);
  });

  it("不穿过碰撞格：前面有墙时停在墙前", () => {
    // (12, 7) 是墙，从 x = 10.5 往 +x 跳 5 格会穿过它
    const state = leapFrom({ x: 10.5, y: 7.5 });
    const map = content.getMap(MAP);
    expect(map.tiles[7]?.[12]).toBe("#");
    expect(state.player.pos.x).toBeGreaterThan(11.5);
    expect(state.player.pos.x).toBeLessThanOrEqual(12 - 0.3);
    expect(state.player.pos.y).toBeCloseTo(7.5, 5);
  });

  it("贴着墙跳：一步都走不了时原地不动", () => {
    const state = leapFrom({ x: 11.7, y: 8.5 });
    expect(state.player.pos.x).toBeCloseTo(11.7, 5);
  });

  it("没有目标时沿朝向的反方向跳", () => {
    const state = newHunter(8);
    pacify(state);
    state.player.pos = { x: 10.5, y: 9.5 };
    state.player.facing = { x: 1, y: 0 };
    run(state, content, 1, [{ type: "useSkill", skillId: "leap-back" }]);
    expect(state.player.pos.x).toBeCloseTo(10.5 - distance, 5);
  });

  it("8 级以下不能用", () => {
    const state = newHunter(6);
    const events = run(state, content, 1, [{ type: "useSkill", skillId: "leap-back" }]);
    expect(events).toContainEqual({
      type: "commandRejected",
      reason: "notUnlocked",
      skillId: "leap-back",
    });
  });
});

describe("潮猎: 打死一只普通怪", () => {
  it("4 级潮猎站桩轮流用快射、稳射、多重射击，在 60 秒内打死同级怪且自己不死", () => {
    const state = newHunter(4);
    const m = monster(state);
    state.player.targetId = m.id;
    let killed = false;
    for (let t = 0; t < 1200 && !killed; t++) {
      const p = state.player;
      const focus = p.resource?.value ?? 0;
      let skillId = "quick-shot";
      if (state.tick >= (p.cooldowns["multi-shot"] ?? 0) && focus >= 30) skillId = "multi-shot";
      else if (focus >= 20) skillId = "steady-shot";
      const commands =
        p.cast || state.tick < p.gcdUntil ? [] : [{ type: "useSkill" as const, skillId }];
      const events = run(state, content, 1, commands);
      if (events.some((e) => e.type === "death" && e.entityId === m.id)) killed = true;
      expect(state.player.dead).toBe(false);
    }
    expect(killed).toBe(true);
  });
});

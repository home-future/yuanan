import { describe, expect, it } from "vitest";
import { buildContentDb, type ContentDb } from "../../../src/content";
import { createNewGame, type GameState } from "../../../src/sim";
import { checkUseSkill } from "../../../src/sim/systems/casting";
import { dealDamage } from "../../../src/sim/systems/effects";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { run } from "../helpers";

/**
 * 雾术师补全（M1-05）：雾隐闪现、法力涌流、被动雾心，用真实内容数据验证。
 * 数值都从内容里读，改平衡数值不会让这些测试失效。
 * 登岸滩地图里 (12, 7)、(12, 8) 两格是一段竖墙，第 9 行除外墙外全是空地。
 */
const content: ContentDb = buildContentDb(
  loadContentFromFs(new URL("../../../content/", import.meta.url)),
);
const MAP = "landing-beach";
const CLASS = "mist-mage";

function newMage(level: number, seed = 1): GameState {
  return createNewGame(content, { mapId: MAP, classId: CLASS, name: "雾术师", seed, level });
}

function monster(state: GameState) {
  const m = state.monsters[0];
  if (!m) throw new Error("没有怪物");
  return m;
}

/** 让怪物在测试期间不出手，并挪到右上角，不挡闪现的路。 */
function pacify(state: GameState): void {
  const m = monster(state);
  for (const s of content.getMonster(m.defId).skills) m.cooldowns[s.skillId] = 1_000_000;
  m.pos = { x: 16.5, y: 2.5 };
}

function mana(state: GameState): number {
  const r = state.player.resource;
  if (r?.kind !== "mana") throw new Error("雾术师应有法力");
  return r.value;
}

function setMana(state: GameState, value: number): void {
  const r = state.player.resource;
  if (!r) throw new Error("没有资源");
  r.value = value;
}

describe("雾术师: 内容", () => {
  it("1 个基础攻击、4 个主动技能（2、4、6、8 级解锁）、1 个被动，资源是法力", () => {
    const cls = content.getClass(CLASS);
    expect(cls.resource.kind).toBe("mana");
    expect(cls.skills.map((s) => s.unlockLevel)).toEqual([1, 2, 4, 6, 8]);
    expect(cls.skills.map((s) => s.skillId)).toEqual([
      "mist-bolt",
      "frost-bolt",
      "kindle",
      "mist-blink",
      "mana-surge",
    ]);
    // 基础攻击不耗法力
    expect(content.getSkill("mist-bolt").cost).toBeNull();
    for (const s of cls.skills) expect(content.getSkill(s.skillId).passive).toBeUndefined();
    expect(cls.passive?.skillId).toBe("mist-heart");
    expect(content.getSkill("mist-heart").passive).toEqual({ trigger: "damageTaken" });
  });

  it("被动不能主动使用", () => {
    const state = newMage(10);
    expect(checkUseSkill(state, content, state.player, "mist-heart", null)).toBe("invalid");
  });

  it("6 级以下不能用雾隐闪现，8 级以下不能用法力涌流", () => {
    const state = newMage(5);
    expect(checkUseSkill(state, content, state.player, "mist-blink", null)).toBe("notUnlocked");
    const seven = newMage(7);
    expect(checkUseSkill(seven, content, seven.player, "mist-blink", null)).toBeNull();
    expect(checkUseSkill(seven, content, seven.player, "mana-surge", null)).toBe("notUnlocked");
  });
});

describe("雾术师: 雾隐闪现", () => {
  const distance = (() => {
    const effect = content.getSkill("mist-blink").effects[0];
    if (effect?.kind !== "blink" || effect.direction !== "facing") {
      throw new Error("雾隐闪现应是沿朝向的 blink 效果");
    }
    return effect.distance;
  })();

  /** 6 级雾术师在 from 面朝 facing 放雾隐闪现。 */
  function blinkFrom(from: { x: number; y: number }, facing = { x: 1, y: 0 }): GameState {
    const state = newMage(6);
    pacify(state);
    state.player.pos = { ...from };
    state.player.facing = { ...facing };
    const events = run(state, content, 1, [{ type: "useSkill", skillId: "mist-blink" }]);
    expect(events.filter((e) => e.type === "commandRejected")).toEqual([]);
    return state;
  }

  it("空地上沿朝向闪现满距离，扣法力，不触发公共冷却", () => {
    const state = blinkFrom({ x: 5.5, y: 9.5 });
    expect(state.player.pos.x).toBeCloseTo(5.5 + distance, 5);
    expect(state.player.pos.y).toBeCloseTo(9.5, 5);
    const cost = content.getSkill("mist-blink").cost?.amount ?? 0;
    expect(cost).toBeGreaterThan(0);
    expect(mana(state)).toBeLessThanOrEqual((state.player.resource?.max ?? 0) - cost + 1);
    expect(state.player.gcdUntil).toBeLessThanOrEqual(state.tick);
  });

  it("不穿过碰撞格：前面有墙时停在墙前", () => {
    // (12, 7) 是墙，从 x = 10.5 往 +x 闪现会穿过它
    const state = blinkFrom({ x: 10.5, y: 7.5 });
    expect(content.getMap(MAP).tiles[7]?.[12]).toBe("#");
    expect(10.5 + distance).toBeGreaterThan(13);
    expect(state.player.pos.x).toBeGreaterThan(11.5);
    expect(state.player.pos.x).toBeLessThanOrEqual(12 - 0.3);
    expect(state.player.pos.y).toBeCloseTo(7.5, 5);
  });

  it("不穿过外墙：朝地图边缘闪现时停在边上", () => {
    const state = blinkFrom({ x: 9.5, y: 4.5 }, { x: 0, y: -1 });
    expect(content.getMap(MAP).tiles[0]?.[9]).toBe("#");
    expect(state.player.pos.y).toBeGreaterThanOrEqual(1);
    expect(state.player.pos.y).toBeLessThan(4.5);
    expect(state.player.pos.x).toBeCloseTo(9.5, 5);
  });

  it("贴着墙闪现：一步都走不了时原地不动", () => {
    const state = blinkFrom({ x: 11.7, y: 8.5 });
    expect(state.player.pos.x).toBeCloseTo(11.7, 5);
  });
});

describe("雾术师: 法力涌流", () => {
  const surge = content.getSkill("mana-surge");
  const amount = (() => {
    const effect = surge.effects[0];
    if (effect?.kind !== "gainResource" || effect.resource !== "mana") {
      throw new Error("法力涌流应是恢复法力的 gainResource 效果");
    }
    return effect.amount;
  })();
  const regen = content.getClass(CLASS).resource.regenPerTick;

  it("按配置恢复法力，不耗法力，进入自身冷却", () => {
    const state = newMage(8);
    pacify(state);
    setMana(state, 10);
    const events = run(state, content, 1, [{ type: "useSkill", skillId: "mana-surge" }]);
    expect(events.filter((e) => e.type === "commandRejected")).toEqual([]);
    expect(surge.cost).toBeNull();
    // 同一 tick 里还有一次自然恢复
    expect(mana(state)).toBeGreaterThanOrEqual(10 + amount);
    expect(mana(state)).toBeLessThanOrEqual(10 + amount + regen + 1e-9);
    expect(state.player.cooldowns["mana-surge"]).toBeGreaterThan(state.tick);

    const again = run(state, content, 1, [{ type: "useSkill", skillId: "mana-surge" }]);
    expect(again).toContainEqual(
      expect.objectContaining({ type: "commandRejected", skillId: "mana-surge" }),
    );
  });

  it("不超过法力上限", () => {
    const state = newMage(8);
    pacify(state);
    const max = state.player.resource?.max ?? 0;
    setMana(state, max - amount / 2);
    run(state, content, 1, [{ type: "useSkill", skillId: "mana-surge" }]);
    expect(mana(state)).toBe(max);
  });
});

describe("雾术师: 法力不足", () => {
  it("法力不足时霜矢被拒，返回 noResource，不开始施法", () => {
    const state = newMage(4);
    pacify(state);
    state.player.pos = { x: 5.5, y: 9.5 };
    monster(state).pos = { x: 8.5, y: 9.5 };
    state.player.targetId = monster(state).id;
    // 法力够时可以用，排除距离等其他拒绝原因
    expect(checkUseSkill(state, content, state.player, "frost-bolt", state.player.targetId)).toBe(
      null,
    );
    const cost = content.getSkill("frost-bolt").cost?.amount ?? 0;
    expect(cost).toBeGreaterThan(0);
    setMana(state, cost - 1);
    expect(checkUseSkill(state, content, state.player, "frost-bolt", state.player.targetId)).toBe(
      "noResource",
    );
    const events = run(state, content, 1, [{ type: "useSkill", skillId: "frost-bolt" }]);
    expect(events).toContainEqual({
      type: "commandRejected",
      reason: "noResource",
      skillId: "frost-bolt",
    });
    expect(state.player.cast).toBeNull();
  });

  it("法力不足时雾隐闪现被拒，返回 noResource，位置不变", () => {
    const state = newMage(6);
    pacify(state);
    state.player.pos = { x: 5.5, y: 9.5 };
    state.player.facing = { x: 1, y: 0 };
    setMana(state, 0);
    const events = run(state, content, 1, [{ type: "useSkill", skillId: "mist-blink" }]);
    expect(events).toContainEqual({
      type: "commandRejected",
      reason: "noResource",
      skillId: "mist-blink",
    });
    expect(state.player.pos).toEqual({ x: 5.5, y: 9.5 });
  });

  it("基础攻击不耗法力，法力为 0 时仍能用", () => {
    const state = newMage(4);
    pacify(state);
    state.player.pos = { x: 5.5, y: 9.5 };
    monster(state).pos = { x: 8.5, y: 9.5 };
    state.player.targetId = monster(state).id;
    setMana(state, 0);
    expect(checkUseSkill(state, content, state.player, "mist-bolt", state.player.targetId)).toBe(
      null,
    );
  });
});

describe("雾术师: 被动雾心", () => {
  const passive = content.getSkill("mist-heart");
  const gain = (() => {
    const effect = passive.effects[0];
    if (effect?.kind !== "gainResource" || effect.resource !== "mana") {
      throw new Error("雾心应是恢复法力的 gainResource 效果");
    }
    return effect.amount;
  })();

  function hitMage(state: GameState): void {
    dealDamage(
      state,
      content,
      {
        sourceId: monster(state).id,
        target: state.player,
        school: "physical",
        base: 5,
        powerCoef: 0,
        skillId: "tide-claw",
      },
      [],
    );
  }

  it("受击时恢复法力，有内置冷却", () => {
    expect(passive.cooldownTicks).toBeGreaterThan(0);
    const state = newMage(4);
    setMana(state, 0);
    hitMage(state);
    expect(mana(state)).toBe(gain);
    hitMage(state);
    expect(mana(state)).toBe(gain);
    state.tick += passive.cooldownTicks;
    hitMage(state);
    expect(mana(state)).toBe(gain * 2);
  });
});

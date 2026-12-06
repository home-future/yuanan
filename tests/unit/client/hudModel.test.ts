import { describe, expect, it } from "vitest";
import { buildHudModel } from "../../../src/client/ui/hudModel";
import { ICON_COLORS } from "../../../src/client/view/placeholderArt";
import { buildContentDb } from "../../../src/content";
import { createNewGame, step, type GameState } from "../../../src/sim";
import { addXp } from "../../../src/sim/systems/progression";
import { loadContentFromFs } from "../../../tools/content/loadFs";

const real = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));

function mage(level = 4): GameState {
  const state = createNewGame(real, {
    mapId: "landing-beach",
    classId: "mist-mage",
    name: "旅人",
    seed: 1,
    level,
  });
  const monster = state.monsters[0]!;
  state.player.targetId = monster.id;
  // 怪物保持待机：把它放到仇恨半径之外
  monster.pos = { x: 11.5, y: 5.5 };
  return state;
}

describe("hudModel: 技能栏、公共冷却、施法条", () => {
  it("技能栏只放已解锁的技能，按职业技能表的顺序对应 1 号键起", () => {
    const model = buildHudModel(mage(1), real, 0);
    expect(model.slots.map((s) => [s.keyLabel, s.skillId])).toEqual([["1", "mist-bolt"]]);
    expect(buildHudModel(mage(4), real, 0).slots.map((s) => s.skillId)).toEqual([
      "mist-bolt",
      "frost-bolt",
      "kindle",
    ]);
    expect(buildHudModel(mage(8), real, 0).slots.map((s) => [s.keyLabel, s.skillId])).toEqual([
      ["1", "mist-bolt"],
      ["2", "frost-bolt"],
      ["3", "kindle"],
      ["4", "mist-blink"],
      ["5", "mana-surge"],
    ]);
    expect(model.slots[0]?.name).toBe("雾弹");
  });

  it("升级解锁技能后，新技能出现在技能栏末尾", () => {
    const state = mage(5);
    expect(buildHudModel(state, real, 0).slots.map((s) => s.skillId)).not.toContain("mist-blink");
    addXp(state, real, real.balance.xpToNext[4]!, []);
    expect(state.player.level).toBe(6);
    const slots = buildHudModel(state, real, 0).slots;
    expect(slots.map((s) => s.skillId)).toEqual([
      "mist-bolt",
      "frost-bolt",
      "kindle",
      "mist-blink",
    ]);
    expect(slots[3]?.keyLabel).toBe("4");
  });

  it("空闲时没有转圈，也没有施法条", () => {
    const model = buildHudModel(mage(), real, 0);
    expect(model.gcdFraction).toBe(0);
    expect(model.cast).toBeNull();
    expect(model.slots.every((s) => s.sweep === 0 && !s.onGcd)).toBe(true);
  });

  it("使用技能后：触发公共冷却的技能都在转圈，剩余比例随时间下降；施法条同步推进", () => {
    const state = mage(6); // 6 级才有雾隐闪现，用来检查不触发公共冷却的技能
    step(state, [{ type: "useSkill", skillId: "frost-bolt" }], real); // tick 0 开始，30 tick 施法
    // state.tick = 1；渲染时间 = tick - 1 + alpha
    const start = buildHudModel(state, real, 0);
    expect(start.gcdFraction).toBeCloseTo(1, 5);
    // 不触发公共冷却的技能（雾隐闪现）不转圈
    const gcdSlots = start.slots.filter((s) => real.getSkill(s.skillId).triggersGcd);
    expect(gcdSlots.length).toBeGreaterThan(0);
    expect(gcdSlots.every((s) => s.onGcd && s.sweep > 0.99)).toBe(true);
    expect(
      start.slots.filter((s) => !real.getSkill(s.skillId).triggersGcd).every((s) => !s.onGcd),
    ).toBe(true);
    expect(start.cast?.name).toBe("霜矢");
    expect(start.cast?.fraction).toBeCloseTo(0, 5);

    for (let i = 0; i < 9; i++) step(state, [], real); // state.tick = 10
    const mid = buildHudModel(state, real, 0.5); // 渲染时间 9.5
    expect(mid.gcdFraction).toBeCloseTo((20 - 9.5) / 20, 5);
    expect(mid.cast?.fraction).toBeCloseTo(9.5 / 30, 5);

    for (let i = 0; i < 22; i++) step(state, [], real); // state.tick = 32，公共冷却已结束，30 tick 的施法已完成
    const done = buildHudModel(state, real, 0);
    expect(done.gcdFraction).toBe(0);
    expect(done.cast).toBeNull();
  });

  it("施法被移动打断后：该技能转圈 40 tick（2 秒），并显示剩余秒数；其他技能只剩公共冷却", () => {
    const state = mage();
    step(state, [{ type: "useSkill", skillId: "frost-bolt" }], real);
    step(state, [{ type: "move", dir: { x: -1, y: 0 } }], real); // tick 1 被打断，冷却到 41
    step(state, [{ type: "move", dir: null }], real); // state.tick = 3
    const model = buildHudModel(state, real, 0); // 渲染时间 2
    const frost = model.slots[1]!;
    expect(frost.cooldownSeconds).toBeCloseTo((41 - 2) / 20, 5);
    expect(frost.sweep).toBeCloseTo((41 - 2) / 40, 5);
    expect(model.slots[0]!.cooldownSeconds).toBeNull();
    expect(model.slots[0]!.onGcd).toBe(true);
  });

  it("目标框：显示选中的活怪，目标死亡后消失", () => {
    const state = mage();
    const model = buildHudModel(state, real, 0);
    expect(model.target).toMatchObject({
      name: "潮裔爬行者",
      level: 4,
      hp: 160,
      maxHp: 160,
      cast: null,
    });
    state.monsters[0]!.dead = true;
    expect(buildHudModel(state, real, 0).target).toBeNull();
  });

  it("头像：等级、血量、法力、经验；满级没有升级所需经验", () => {
    const model = buildHudModel(mage(4), real, 0);
    expect(model.player).toMatchObject({
      name: "旅人",
      level: 4,
      mana: 100,
      maxMana: 100,
      xp: 0,
      xpToNext: real.balance.xpToNext[3],
    });
    expect(buildHudModel(mage(10), real, 0).player.xpToNext).toBeNull();
  });
});

describe("占位图形", () => {
  it("真实内容里每个技能的 iconId 都有颜色（否则技能栏会用灰色兜底）", () => {
    for (const skill of Object.values(real.skills)) {
      expect(ICON_COLORS, `${skill.id} 的 iconId ${skill.iconId}`).toHaveProperty(skill.iconId);
    }
  });
});

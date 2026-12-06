import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildContentDb } from "../../../src/content";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import {
  evaluateBoss,
  runBossOne,
  runBossScenario,
  type BossScenario,
  type BossScenarioResult,
  type BossSimParams,
} from "../../../tools/sim/boss";

/** M1-09 验收 3：一个潮卫加一个输出职业打首领，首领在多数时间内攻击潮卫。 */
const raw = () => loadContentFromFs(new URL("../../../content/", import.meta.url));
const content = buildContentDb(raw());
const params = (
  JSON.parse(readFileSync(new URL("../../../tools/sim/params.json", import.meta.url), "utf8")) as {
    bossFight: BossSimParams;
  }
).bossFight;
const scenario = (dpsClassId: string): BossScenario => ({
  mapId: "lighthouse-bay",
  bossId: "rust-anchor",
  level: 9,
  dpsClassId,
});

describe("tools/sim 首领战", () => {
  it("参数：每组至少 200 次，'多数时间'的门槛高于一半", () => {
    expect(params.runsPerScenario).toBeGreaterThanOrEqual(200);
    expect(params.minTankShare).toBeGreaterThan(0.5);
  });

  it("同一种子结果可复现", () => {
    const a = runBossOne(content, params, scenario("mist-mage"), 42);
    const b = runBossOne(content, params, scenario("mist-mage"), 42);
    expect(a).toEqual(b);
    expect(a.killed).toBe(true);
    expect(a.defeatedFlag).toBe(true);
  });

  it.each(["mist-mage", "tide-hunter"])(
    "潮卫 + %s：200 次都打死锈锚，首领的攻击和目标时间多数在潮卫身上",
    (dps) => {
      const result = runBossScenario(content, params, scenario(dps));
      expect(result.runs).toBeGreaterThanOrEqual(200);
      expect(result.kills).toBe(result.runs);
      expect(result.tankHitShare).toBeGreaterThanOrEqual(params.minTankShare);
      expect(result.tankTimeShare).toBeGreaterThanOrEqual(params.minTankShare);
      expect(evaluateBoss(result, params).every((a) => a.ok)).toBe(true);
    },
  );

  it("输出的仇恨远高于潮卫（霜矢 threatMult 20）时，断言失败", () => {
    const r = raw();
    const frost = r.skills["frost-bolt"] as { effects: { threatMult?: number }[] };
    frost.effects[0]!.threatMult = 20;
    const db = buildContentDb(r);
    const result = runBossScenario(db, { ...params, runsPerScenario: 20 }, scenario("mist-mage"));
    expect(evaluateBoss(result, params).some((a) => !a.ok)).toBe(true);
  });

  it("断言：比例低于门槛、没打死、没写标记都失败", () => {
    const base: BossScenarioResult = {
      scenario: scenario("mist-mage"),
      runs: 200,
      kills: 200,
      deaths: 0,
      flags: 200,
      tankHitShare: 0.9,
      tankTimeShare: 0.9,
      minRunTankHitShare: 0.8,
      killSecondsMean: 20,
    };
    expect(evaluateBoss(base, params).every((a) => a.ok)).toBe(true);
    expect(evaluateBoss({ ...base, tankHitShare: 0.5 }, params).some((a) => !a.ok)).toBe(true);
    expect(evaluateBoss({ ...base, tankTimeShare: 0.5 }, params).some((a) => !a.ok)).toBe(true);
    expect(evaluateBoss({ ...base, kills: 199 }, params).some((a) => !a.ok)).toBe(true);
    expect(evaluateBoss({ ...base, flags: 0 }, params).some((a) => !a.ok)).toBe(true);
  });
});

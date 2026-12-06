import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { buildContentDb } from "../../../src/content";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { BOTS } from "../../../tools/sim/bots";
import { mistMageBot } from "../../../tools/sim/bots/mistMage";
import { estimateLeveling, type ClassLeveling } from "../../../tools/sim/leveling";
import {
  cumulativeDemandMinutes,
  evaluate,
  evaluateChainSurvival,
  evaluateLeveling,
  evaluateQuestXpShare,
  evaluateRest,
  evaluateSpread,
  MIN_RUNS,
} from "../../../tools/sim/report";
import type { RunParams } from "../../../tools/sim/run";
import { fightContent, sameLevelMonster } from "../../../tools/sim/sameLevel";
import {
  runOne,
  runScenario,
  type ScenarioResult,
  type SimParams,
} from "../../../tools/sim/scenario";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
const params = JSON.parse(
  readFileSync(new URL("../../../tools/sim/params.json", import.meta.url), "utf8"),
) as RunParams;
const simContent = fightContent(content, params.sameLevelNormal, params.levels);
const scenario = { mapId: "landing-beach", level: 4 };

describe("tools/sim: 参数与场景", () => {
  it("params.json 要求每个场景至少 200 次", () => {
    expect(params.runsPerScenario).toBeGreaterThanOrEqual(MIN_RUNS);
  });

  it("机器人对同一种子结果可复现", () => {
    const a = runOne(content, mistMageBot, params, scenario, 1234);
    const b = runOne(content, mistMageBot, params, scenario, 1234);
    expect(a).toEqual(b);
    expect(a.killTicks).not.toBeNull();
  });

  it("不同种子的起点和反应时间不同，击杀时间有分布", () => {
    const result = runScenario(content, mistMageBot, { ...params, runsPerScenario: 40 }, scenario);
    expect(result.kills).toBe(40);
    expect(result.killTicks.max).toBeGreaterThan(result.killTicks.min);
  });

  it("4 级雾术师打同级怪：200 次平均击杀时间在 160–240 tick（8–12 秒）", () => {
    const result = runScenario(content, mistMageBot, params, scenario);
    expect(result.runs).toBeGreaterThanOrEqual(200);
    expect(result.killTicks.mean).toBeGreaterThanOrEqual(160);
    expect(result.killTicks.mean).toBeLessThanOrEqual(240);
    expect(evaluate(result, params).every((a) => a.ok)).toBe(true);
  });
});

describe("tools/sim: 断言", () => {
  const base: ScenarioResult = {
    classId: "mist-mage",
    level: 4,
    monsterId: "tide-crawler",
    runs: 200,
    kills: 200,
    playerDeaths: 0,
    killTicks: { mean: 200, p10: 190, p90: 210, min: 180, max: 220 },
    hpLeftPercentMean: 70,
    chainDeaths: 0,
    hpLeftAfterNKills: [75, 50, 25],
    hpLeftAfterNKillsP10: [75, 50, 25],
    hpLeftAfterNKillsP90: [75, 50, 25],
  };

  it("范围内全部通过", () => {
    expect(evaluate(base, params).every((a) => a.ok)).toBe(true);
  });

  it("平均击杀时间过短（< 8 秒）、过长（> 12 秒）都失败；边界值通过", () => {
    const at = (mean: number) =>
      evaluate({ ...base, killTicks: { ...base.killTicks, mean } }, params);
    expect(at(159).some((a) => !a.ok)).toBe(true);
    expect(at(241).some((a) => !a.ok)).toBe(true);
    expect(at(160).every((a) => a.ok)).toBe(true);
    expect(at(240).every((a) => a.ok)).toBe(true);
  });

  it("运行次数不足 200、没打死、玩家倒下都失败", () => {
    expect(evaluate({ ...base, runs: 199, kills: 199 }, params).some((a) => !a.ok)).toBe(true);
    expect(evaluate({ ...base, kills: 150 }, params).some((a) => !a.ok)).toBe(true);
    expect(evaluate({ ...base, playerDeaths: 1 }, params).some((a) => !a.ok)).toBe(true);
  });
});

describe("tools/sim: 三职业机器人与同级普通怪", () => {
  it("三个职业都有机器人", () => {
    expect(BOTS.map((b) => b.classId).sort()).toEqual(Object.keys(content.classes).sort());
  });

  it("每个机器人对同一种子结果可复现，连打 3 只都打得死", () => {
    for (const bot of BOTS) {
      const s = { mapId: "landing-beach", level: 6, monsterId: "cave-flitter", fights: 3 };
      const a = runOne(simContent, bot, params as SimParams, s, 77);
      const b = runOne(simContent, bot, params as SimParams, s, 77);
      expect(a, bot.classId).toEqual(b);
      expect(a.killTicksEach, bot.classId).toHaveLength(3);
      expect(a.hpLeftPercentEach[2]!, bot.classId).toBeLessThan(a.hpLeftPercentEach[0]!);
    }
  });

  it("起点不在墙后：近战怪每次都能走到远程职业身边，连打的每只都会掉血", () => {
    for (const bot of BOTS.filter((b) => b.openingRangeTiles !== undefined)) {
      const s = { mapId: "landing-beach", level: 1, monsterId: "sim-normal-1", fights: 3 };
      for (let seed = 1000; seed < 1100; seed++) {
        const r = runOne(simContent, bot, params as SimParams, s, seed);
        const lost = r.hpLeftPercentEach.map(
          (hp, i) => (i === 0 ? 100 : r.hpLeftPercentEach[i - 1]!) - hp,
        );
        expect(
          lost.every((v) => v > 0),
          `${bot.classId} seed ${seed}`,
        ).toBe(true);
      }
    }
  });

  it("有同级普通怪时用内容里的定义，没有时按模板与每级成长外推", () => {
    expect(sameLevelMonster(content, params.sameLevelNormal, 4).id).toBe("tide-crawler");
    const crawler = content.getMonster("tide-crawler");
    const l5 = sameLevelMonster(content, params.sameLevelNormal, 5);
    expect(l5.id).toBe("sim-normal-5");
    expect(l5.level).toBe(5);
    expect(l5.skills).toEqual(crawler.skills);
    expect(l5.stats.maxHp).toBe(crawler.stats.maxHp + params.sameLevelNormal.perLevel.maxHp);
    // 模拟用的内容库里没有经验，免得连打时升级回血
    expect(simContent.getMonster("tide-crawler").xpReward).toBe(0);
    expect(content.getMonster("tide-crawler").xpReward).toBeGreaterThan(0);
  });
});

describe("tools/sim: 职业差距、休息阈值、升级时间的断言", () => {
  const cell = (classId: string, mean: number): ScenarioResult => ({
    classId,
    level: 3,
    monsterId: "x",
    runs: 200,
    kills: 200,
    playerDeaths: 0,
    killTicks: { mean, p10: mean, p90: mean, min: mean, max: mean },
    hpLeftPercentMean: 70,
    chainDeaths: 0,
    hpLeftAfterNKills: [70, 45, 20],
    hpLeftAfterNKillsP10: [70, 45, 20],
    hpLeftAfterNKillsP90: [70, 45, 20],
  });

  it("(max − min) / min 为 0.20 时通过，超过时失败", () => {
    expect(evaluateSpread(3, [cell("a", 200), cell("b", 240), cell("c", 220)]).ok).toBe(true);
    expect(evaluateSpread(3, [cell("a", 200), cell("b", 241), cell("c", 220)]).ok).toBe(false);
  });

  it("连打途中倒下的比例不超过上限才通过", () => {
    const at = (chainDeaths: number) =>
      evaluateChainSurvival({ ...cell("a", 200), chainDeaths }, 0.05).ok;
    expect(at(0)).toBe(true);
    expect(at(10)).toBe(true);
    expect(at(11)).toBe(false);
  });

  it("第 3 只后 <= 阈值且第 2 只后 > 阈值才通过", () => {
    const at = (hp: number[]) => evaluateRest({ ...cell("a", 200), hpLeftAfterNKills: hp }, 30);
    expect(at([70, 45, 20]).ok).toBe(true);
    expect(at([70, 45, 30]).ok).toBe(true);
    expect(at([80, 60, 40]).ok).toBe(false);
    expect(at([60, 30, 5]).ok).toBe(false);
  });

  const leveling = (minutesPerLevel: number[], demandMinutes = 1): ClassLeveling => ({
    classId: "a",
    levels: minutesPerLevel.map((m, i) => ({
      level: i + 1,
      xpToNext: 100,
      ticks: m * 1200,
      farm: [
        {
          monsterId: "m",
          monsterLevel: i + 1,
          xpPerKill: 10,
          killTicksMean: 200,
          hpLostPercentMean: 25,
          cycleTicks: 400,
          demandTicks: demandMinutes * 1200,
          excluded: false,
        },
      ],
    })),
    totalTicks: minutesPerLevel.reduce((a, b) => a + b, 0) * 1200,
  });
  const good = [3, 4.5, 5.5, 6.5, 7.5, 8.5, 9.5, 10.5, 12];

  it("1→2 约 3 分钟、9→10 约 12 分钟、总共 60–90 分钟、单种怪 <= 5 分钟时通过", () => {
    expect(evaluateLeveling(leveling(good)).every((a) => a.ok)).toBe(true);
  });

  it("任一项越界都失败", () => {
    const fails = (lv: ClassLeveling) => evaluateLeveling(lv).some((a) => !a.ok);
    expect(fails(leveling([1, ...good.slice(1)]))).toBe(true);
    expect(fails(leveling([...good.slice(0, 8), 20]))).toBe(true);
    expect(fails(leveling(good.map((m) => m / 2)))).toBe(true);
    expect(fails(leveling(good, 5.1))).toBe(true);
    expect(fails(leveling([...good.slice(0, 4), Number.POSITIVE_INFINITY, ...good.slice(5)]))).toBe(
      true,
    );
  });

  it("跨等级累计需求按怪种把每一级的需求加起来", () => {
    expect(cumulativeDemandMinutes(leveling(good, 2))).toEqual([{ monsterId: "m", minutes: 18 }]);
  });

  it("questXpShare 和内容里的占比相差超过上限时失败", () => {
    expect(evaluateQuestXpShare(0.12, 0.119, 0.02).ok).toBe(true);
    expect(evaluateQuestXpShare(0.12, 0.139, 0.02).ok).toBe(true);
    expect(evaluateQuestXpShare(0.12, 0.15, 0.02).ok).toBe(false);
  });

  it("升级估算对真实内容：每级都有可刷的怪，结果可复现", () => {
    const small = { ...params.leveling, runsPerScenario: 5 };
    const a = estimateLeveling(content, simContent, mistMageBot, params as SimParams, small);
    const b = estimateLeveling(content, simContent, mistMageBot, params as SimParams, small);
    expect(a).toEqual(b);
    expect(a.levels).toHaveLength(content.balance.xpToNext.length);
    expect(a.levels.every((l) => Number.isFinite(l.ticks))).toBe(true);
  });
});

// 每条用例跑一次完整的 `pnpm sim`：本机约 3 秒，CI 上和其他测试文件并行时要 10–20 秒。
// 子进程先在 CLI_TIMEOUT_MS 被杀掉（报出 spawnSync 的错误），用例超时留在它之后。
const CLI_TIMEOUT_MS = 240_000;

describe(
  "tools/sim: 命令行退出码（验收：超出时退出码非 0）",
  { timeout: CLI_TIMEOUT_MS + 60_000 },
  () => {
    const tmp = mkdtempSync(join(tmpdir(), "yuanan-sim-"));
    afterAll(() => rmSync(tmp, { recursive: true, force: true }));

    function runCli(contentDir?: string) {
      const args = ["--import", "tsx", "tools/sim/run.ts"];
      if (contentDir) args.push("--content", contentDir);
      const result = spawnSync(process.execPath, args, {
        cwd: root,
        encoding: "utf8",
        timeout: CLI_TIMEOUT_MS,
      });
      expect(result.error).toBeUndefined();
      return result;
    }

    it("内容正常：退出码 0", () => {
      const result = runCli();
      expect(result.stdout).toContain("平均击杀时间在 8–12 秒");
      expect(result.stdout).not.toContain("失败");
      expect(result.status).toBe(0);
    });

    it("把怪物血量改得太低（击杀过快）：退出码非 0", () => {
      const dir = join(tmp, "fast");
      cpSync(join(root, "content"), dir, { recursive: true });
      const file = join(dir, "monsters", "tide-crawler.json");
      const monster = JSON.parse(readFileSync(file, "utf8")) as { stats: { maxHp: number } };
      monster.stats.maxHp = 40;
      writeFileSync(file, JSON.stringify(monster));
      const result = runCli(dir);
      expect(result.stdout).toContain("失败");
      expect(result.status).not.toBe(0);
    });

    it("把怪物血量改得太高（击杀过慢）：退出码非 0", () => {
      const dir = join(tmp, "slow");
      cpSync(join(root, "content"), dir, { recursive: true });
      const file = join(dir, "monsters", "tide-crawler.json");
      const monster = JSON.parse(readFileSync(file, "utf8")) as { stats: { maxHp: number } };
      monster.stats.maxHp = 400;
      writeFileSync(file, JSON.stringify(monster));
      const result = runCli(dir);
      expect(result.status).not.toBe(0);
    });
    it("经验曲线改得太短（升级过快）：退出码非 0，失败的是升级时间断言", () => {
      const dir = join(tmp, "xp");
      cpSync(join(root, "content"), dir, { recursive: true });
      const file = join(dir, "balance", "global.json");
      const balance = JSON.parse(readFileSync(file, "utf8")) as { xpToNext: number[] };
      balance.xpToNext = balance.xpToNext.map((x) => Math.ceil(x / 4));
      writeFileSync(file, JSON.stringify(balance));
      const result = runCli(dir);
      expect(result.stdout).toMatch(/失败 {2}\[tide-warden\] 1–10 级共 60–90 分钟/);
      expect(result.status).not.toBe(0);
    });
  },
);

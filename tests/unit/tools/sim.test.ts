import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { buildContentDb } from "../../../src/content";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { mistMageBot } from "../../../tools/sim/bots/mistMage";
import { evaluate, MIN_RUNS } from "../../../tools/sim/report";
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
) as SimParams;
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

describe("tools/sim: 命令行退出码（验收：超出时退出码非 0）", () => {
  const tmp = mkdtempSync(join(tmpdir(), "yuanan-sim-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  function runCli(contentDir?: string) {
    const args = ["--import", "tsx", "tools/sim/run.ts"];
    if (contentDir) args.push("--content", contentDir);
    return spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 120_000 });
  }

  it("内容正常：退出码 0", () => {
    const result = runCli();
    expect(result.stdout).toContain("平均击杀时间在 8–12 秒");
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
});

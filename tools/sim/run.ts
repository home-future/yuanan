/**
 * 无界面数值模拟入口（ADR 0006、程序设计 §7）。读 content/，用 src/sim 的同一套规则：
 * 1. 三职业在 params.levels 的每一级满血连打 chainKills 只同级普通怪（sameLevel.ts），每格 runsPerScenario 次；
 *    第一只的击杀时间断言 8–12 秒，同级三职业差距 <= 20%；连打后的血量断言"打完第 3 只要休息"。
 * 2. 用打怪结果估算 1→10 级的升级时间与单种怪需求（leveling.ts）。
 * 3. 潮卫加一个输出职业打首领「锈锚」（M1-09），断言首领多数时间在打潮卫。
 * 任一断言失败时退出码非 0。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildContentDb } from "../../src/content";
import { loadContentFromFs } from "../content/loadFs";
import { evaluateBoss, runBossScenario, type BossScenario, type BossSimParams } from "./boss";
import { BOTS } from "./bots";
import { estimateLeveling, type LevelingParams } from "./leveling";
import {
  evaluate,
  evaluateChainSurvival,
  evaluateLeveling,
  evaluateQuestXpShare,
  evaluateRest,
  evaluateSpread,
  formatKillTable,
  formatLeveling,
  type Assertion,
} from "./report";
import {
  fightContent,
  sameLevelMonsterId,
  sameLevelMonster,
  type SameLevelParams,
} from "./sameLevel";
import { runScenario, type ScenarioResult, type SimParams } from "./scenario";

export type RunParams = SimParams & {
  restThresholdHpPercent: number;
  chainKills: number;
  /** 满血连打 chainKills 只途中倒下的比例上限。 */
  maxChainDeathRate: number;
  levels: number[];
  sameLevelNormal: SameLevelParams;
  leveling: LevelingParams;
  bossFight: BossSimParams;
};

// 可用 --content <目录> 指定另一份内容（测试里用来验证"超出范围时退出码非 0"）
const contentArg = process.argv.indexOf("--content");
const contentRoot =
  contentArg >= 0 && process.argv[contentArg + 1]
    ? pathToFileURL(resolve(process.argv[contentArg + 1] as string) + "/")
    : new URL("../../content/", import.meta.url);
const content = buildContentDb(loadContentFromFs(contentRoot));
const params = JSON.parse(
  readFileSync(new URL("./params.json", import.meta.url), "utf8"),
) as RunParams;

const MAP_ID = "landing-beach";
const simContent = fightContent(content, params.sameLevelNormal, params.levels);
const assertions: Assertion[] = [];

// 1. 击杀时间、职业差距、连打后的血量
const cells = new Map<string, ScenarioResult>();
for (const level of params.levels) {
  const monster = sameLevelMonster(content, params.sameLevelNormal, level);
  const monsterId = simContent.monsters[monster.id] ? monster.id : sameLevelMonsterId(level);
  const row: ScenarioResult[] = [];
  for (const bot of BOTS) {
    const r = runScenario(simContent, bot, params, {
      mapId: MAP_ID,
      level,
      monsterId,
      fights: params.chainKills,
    });
    cells.set(`${bot.classId}:${level}`, r);
    row.push(r);
    assertions.push(...evaluate(r, params));
    assertions.push(evaluateChainSurvival(r, params.maxChainDeathRate));
    assertions.push(evaluateRest(r, params.restThresholdHpPercent));
  }
  assertions.push(evaluateSpread(level, row));
}
const classIds = BOTS.map((b) => b.classId);
console.log(
  [
    "数值模拟（tools/sim）",
    `参数：${JSON.stringify({ ...params, bossFight: undefined })}`,
    "",
    `同级普通怪：每职业每级 ${params.runsPerScenario} 次，满血连打 ${params.chainKills} 只，两只之间 ${params.travelTicksBetweenMobs} tick；击杀时间取第一只`,
    formatKillTable(params.levels, classIds, cells),
  ].join("\n"),
);

// 2. 升级时间估算
const leveling = BOTS.map((bot) =>
  estimateLeveling(content, simContent, bot, params, params.leveling),
);
for (const lv of leveling) assertions.push(...evaluateLeveling(lv));
const questXp = Object.values(content.quests).reduce((sum, q) => sum + q.rewards.xp, 0);
const totalXp = content.balance.xpToNext.reduce((a, b) => a + b, 0);
assertions.push(
  evaluateQuestXpShare(
    params.leveling.questXpShare,
    questXp / totalXp,
    params.leveling.questXpShareTolerance,
  ),
);
console.log(
  [
    "",
    `升级时间估算：questXpShare = ${params.leveling.questXpShare}（内容里任务经验共 ${questXp}，占 1→10 级 ${totalXp} 的 ${((questXp / totalXp) * 100).toFixed(1)}%）`,
    ...leveling.map(formatLeveling),
  ].join("\n"),
);

// 3. M1-09：潮卫 + 输出打锈锚，两种输出职业各一组
const bossScenarios: BossScenario[] = ["mist-mage", "tide-hunter"].map((dpsClassId) => ({
  mapId: "lighthouse-bay",
  bossId: "rust-anchor",
  level: 9,
  dpsClassId,
}));
const bossResults = bossScenarios.map((s) => runBossScenario(content, params.bossFight, s));
const bossAssertions = bossResults.flatMap((r) =>
  evaluateBoss(r, params.bossFight).map((a) => ({
    ...a,
    name: `[潮卫 + ${r.scenario.dpsClassId} 打 ${r.scenario.bossId}] ${a.name}`,
  })),
);
assertions.push(...bossAssertions);
console.log(
  `\n首领战：${bossScenarios[0]?.level} 级潮卫（玩家）+ 同级输出（盟友）打锈锚，每组 ${params.bossFight.runsPerScenario} 次`,
);

console.log(
  [
    "",
    "断言：",
    ...assertions.map((a) => `  ${a.ok ? "通过" : "失败"}  ${a.name}：${a.detail}`),
  ].join("\n"),
);

const outDir = fileURLToPath(new URL("../../sim-report/", import.meta.url));
mkdirSync(outDir, { recursive: true });
writeFileSync(
  `${outDir}report.json`,
  JSON.stringify(
    { params, cells: Object.fromEntries(cells), leveling, bossResults, assertions },
    null,
    2,
  ),
);

const failed = assertions.filter((a) => !a.ok);
if (failed.length > 0) {
  console.error(`\n数值模拟断言失败：${failed.length} 条。`);
  process.exit(1);
}
console.log(`\n全部 ${assertions.length} 条断言通过。`);

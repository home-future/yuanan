/**
 * 无界面数值模拟入口（ADR 0006、程序设计 §7）。
 * 读 content/，用 src/sim 的同一套规则，让机器人（雾术师）打同级怪，
 * 断言平均击杀时间在 GDD §7 的 8–12 秒内；再让潮卫加一个输出职业打首领「锈锚」（M1-09），
 * 断言首领多数时间在打潮卫。任一断言失败时退出码非 0。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildContentDb } from "../../src/content";
import { loadContentFromFs } from "../content/loadFs";
import { evaluateBoss, runBossScenario, type BossScenario, type BossSimParams } from "./boss";
import { mistMageBot } from "./bots/mistMage";
import { evaluate, formatReport } from "./report";
import { runScenario, type SimParams } from "./scenario";

// 可用 --content <目录> 指定另一份内容（测试里用来验证"超出范围时退出码非 0"）
const contentArg = process.argv.indexOf("--content");
const contentRoot =
  contentArg >= 0 && process.argv[contentArg + 1]
    ? pathToFileURL(resolve(process.argv[contentArg + 1] as string) + "/")
    : new URL("../../content/", import.meta.url);
const content = buildContentDb(loadContentFromFs(contentRoot));
const params = JSON.parse(
  readFileSync(new URL("./params.json", import.meta.url), "utf8"),
) as SimParams & { bossFight: BossSimParams };

const MAP_ID = "landing-beach";
const LEVEL = 4;

const result = runScenario(content, mistMageBot, params, { mapId: MAP_ID, level: LEVEL });
const killAssertions = evaluate(result, params);
console.log(formatReport(result, params, killAssertions));

// M1-09：潮卫 + 输出打锈锚，两种输出职业各一组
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
console.log(
  [
    "",
    `首领战：${bossScenarios[0]?.level} 级潮卫（玩家）+ 同级输出（盟友）打锈锚，每组 ${params.bossFight.runsPerScenario} 次`,
    ...bossAssertions.map((a) => `  ${a.ok ? "通过" : "失败"}  ${a.name}：${a.detail}`),
  ].join("\n"),
);
const assertions = [...killAssertions, ...bossAssertions];

const outDir = fileURLToPath(new URL("../../sim-report/", import.meta.url));
mkdirSync(outDir, { recursive: true });
writeFileSync(
  `${outDir}report.json`,
  JSON.stringify({ params, result, bossResults, assertions }, null, 2),
);

if (assertions.some((a) => !a.ok)) {
  console.error("\n数值模拟断言失败。");
  process.exit(1);
}

/**
 * 无界面数值模拟入口（ADR 0006、程序设计 §7）。
 * 读 content/，用 src/sim 的同一套规则，让机器人（雾术师）打同级怪，
 * 断言平均击杀时间在 GDD §7 的 8–12 秒内；超出时退出码非 0。
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildContentDb } from "../../src/content";
import { loadContentFromFs } from "../content/loadFs";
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
) as SimParams;

const MAP_ID = "landing-beach";
const LEVEL = 4;

const result = runScenario(content, mistMageBot, params, { mapId: MAP_ID, level: LEVEL });
const assertions = evaluate(result, params);
console.log(formatReport(result, params, assertions));

const outDir = fileURLToPath(new URL("../../sim-report/", import.meta.url));
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}report.json`, JSON.stringify({ params, result, assertions }, null, 2));

if (assertions.some((a) => !a.ok)) {
  console.error("\n数值模拟断言失败。");
  process.exit(1);
}

import { loadContentFromFs, loadPresentationFromFs } from "./content/loadFs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  checkAtlasManifest,
  checkContentCompleteness,
  checkMonsterRoster,
  checkNpcRoster,
  presentationFrameRefs,
  validateContent,
  validatePresentation,
} from "../src/content";
import { checkRepoAssets } from "./check-assets/checkAssets";

// 可用 --content <目录> 指定另一份内容（测试里用来验证"数量不足时退出码非 0"）；素材仍读仓库的 assets/
const contentArg = process.argv.indexOf("--content");
const root =
  contentArg >= 0 && process.argv[contentArg + 1]
    ? pathToFileURL(resolve(process.argv[contentArg + 1] as string) + "/")
    : new URL("../content/", import.meta.url);
const assets = new URL("../assets/", import.meta.url);
const result = validateContent(loadContentFromFs(root));

if (!result.ok) {
  console.error(`内容校验失败（${result.errors.length} 个问题）：`);
  for (const error of result.errors) console.error(`  - ${error}`);
  process.exit(1);
}
const db = result.db;

// 内容完整度（程序设计 §4.2 第 4 条，M1-27 起是错误）：GDD 的职业、技能、怪物、任务、NPC 数量与装备 5 部位 × 3 品质
const completeness = checkContentCompleteness(db);
if (completeness.length > 0) {
  console.error(`内容完整度检查失败（${completeness.length} 个问题）：`);
  for (const error of completeness) console.error(`  - ${error}`);
  process.exit(1);
}

// GDD §6 / M1-08：3 种普通怪、2 种精英怪，都有刷新点，精英比同级普通怪强并带读条技能
const roster = checkMonsterRoster(db);
if (roster.length > 0) {
  console.error(`怪物名册检查失败（${roster.length} 个问题）：`);
  for (const error of roster) console.error(`  - ${error}`);
  process.exit(1);
}

// GDD §6 / M1-14：8 个 NPC，全部在地图上有位置（文字键与对话结构由 validateContent 检查）
const npcRoster = checkNpcRoster(db);
if (npcRoster.length > 0) {
  console.error(`NPC 名册检查失败（${npcRoster.length} 个问题）：`);
  for (const error of npcRoster) console.error(`  - ${error}`);
  process.exit(1);
}

// 表现层：精灵、动画帧、特效、粒子、图集帧名、墙格碰撞（ADR 0009）
const view = validatePresentation(loadPresentationFromFs(root, assets), db);
for (const warning of view.warnings) console.warn(`  警告：${warning}`);
if (!view.ok) {
  console.error(`表现层内容校验失败（${view.errors.length} 个问题）：`);
  for (const error of view.errors) console.error(`  - ${error}`);
  process.exit(1);
}

// 图集清单（M1-26）：打包产物引用的每一帧都在 assets/game/atlas.json 列出的图集里，且没有占位图形
const rawView = loadPresentationFromFs(root, assets);
let manifest: unknown = null;
try {
  manifest = JSON.parse(readFileSync(new URL("game/atlas.json", assets), "utf8"));
} catch {
  manifest = null;
}
const manifestErrors = checkAtlasManifest({
  manifest,
  atlases: rawView.atlases,
  refs: presentationFrameRefs(view.db, db),
});
if (manifestErrors.length > 0) {
  console.error(`图集清单检查失败（${manifestErrors.length} 个问题）：`);
  for (const error of manifestErrors) console.error(`  - ${error}`);
  process.exit(1);
}

// 素材台账（ADR 0008）也在这里跑一遍，CI 的内容校验步骤因此同时覆盖 check-assets
const assetResult = checkRepoAssets(fileURLToPath(new URL("../", import.meta.url)));
for (const w of assetResult.warnings) console.warn(`  警告：${w}`);
if (assetResult.errors.length > 0) {
  console.error(`素材检查失败（${assetResult.errors.length} 个问题）：`);
  for (const e of assetResult.errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(
  `内容校验通过：${Object.keys(db.maps).length} 张地图，${Object.keys(db.classes).length} 个职业，` +
    `${Object.keys(db.skills).length} 个技能，${Object.keys(db.statuses).length} 个状态，${Object.keys(db.traps).length} 个陷阱，` +
    `${Object.keys(db.monsters).length} 种怪物（${Object.values(db.monsters).filter((m) => m.tier === "normal").length} 普通、${Object.values(db.monsters).filter((m) => m.tier === "elite").length} 精英），${Object.keys(db.loot).length} 张掉落表，${Object.keys(db.items).length} 件装备，${Object.keys(db.npcs).length} 个 NPC（${Object.values(db.npcs).filter((n) => n.vendor).length} 个商人），${Object.keys(db.quests).length} 个任务，${Object.keys(db.strings).length} 条文字；` +
    `${Object.keys(view.db.sprites).length} 个精灵，${Object.keys(view.db.vfx).length} 份技能特效，` +
    `${Object.keys(view.db.particles).length} 个粒子预设。`,
);

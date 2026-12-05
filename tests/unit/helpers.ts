import { readFileSync, readdirSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { buildContentDb, type ContentDb, type RawContent } from "../../src/content";

const fixtureRoot = new URL("../fixtures/content/", import.meta.url);

function readKind(kind: string): Record<string, unknown> {
  const dir = new URL(`${kind}/`, fixtureRoot);
  const out: Record<string, unknown> = {};
  for (const name of readdirSync(fileURLToPath(dir)).filter((n) => n.endsWith(".json"))) {
    out[basename(name, ".json")] = JSON.parse(readFileSync(new URL(name, dir), "utf8"));
  }
  return out;
}

/** 最小内容集：1 张 5×5 小地图（中间有一根柱子）和 1 种怪物。 */
export function fixtureRaw(): RawContent {
  return { maps: readKind("maps"), monsters: readKind("monsters") };
}

export function fixtureContent(): ContentDb {
  return buildContentDb(fixtureRaw());
}

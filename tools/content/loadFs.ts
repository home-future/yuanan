import { readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import type { RawContent } from "../../src/content";

function readKind(dir: URL): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const path = fileURLToPath(dir);
  let names: string[];
  try {
    names = readdirSync(path);
  } catch {
    return out;
  }
  for (const name of names.filter((n) => n.endsWith(".json")).sort()) {
    out[basename(name, ".json")] = JSON.parse(readFileSync(new URL(name, dir), "utf8"));
  }
  return out;
}

/** 从磁盘读取 content/ 目录（只在 tools/ 和测试里使用，程序设计 §1.1 规则 6）。 */
export function loadContentFromFs(root: URL): RawContent {
  return {
    maps: readKind(new URL("maps/", root)),
    monsters: readKind(new URL("monsters/", root)),
  };
}

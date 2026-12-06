import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RawContent, RawPresentation } from "../../src/content";

/** 读一个类别目录下的全部 JSON（含子目录，例如 skills/<职业>/），键是文件名（不含扩展名）。 */
function readKind(dir: URL): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const walk = (path: string): void => {
    let names: string[];
    try {
      names = readdirSync(path).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(path, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith(".json")) {
        const key = basename(name, ".json");
        if (key in out) throw new Error(`重复的文件名：${full}（同类内容的文件名不能重复）`);
        out[key] = JSON.parse(readFileSync(full, "utf8"));
      }
    }
  };
  walk(fileURLToPath(dir));
  return out;
}

/** 从磁盘读取 content/ 目录（只在 tools/ 和测试里使用，程序设计 §1.1 规则 6）。 */
export function loadContentFromFs(root: URL): RawContent {
  return {
    maps: readKind(new URL("maps/", root)),
    monsters: readKind(new URL("monsters/", root)),
    classes: readKind(new URL("classes/", root)),
    skills: readKind(new URL("skills/", root)),
    statuses: readKind(new URL("statuses/", root)),
    traps: readKind(new URL("traps/", root)),
    items: readKind(new URL("items/", root)),
    loot: readKind(new URL("loot/", root)),
    npcs: readKind(new URL("npcs/", root)),
    quests: readKind(new URL("quests/", root)),
    balance: readKind(new URL("balance/", root)),
    strings: readKind(new URL("strings/", root)),
  };
}

/** 读表现层内容（ADR 0009）：content/sprites、content/vfx、assets/game/atlas 下的图集 JSON、Tiled 原始地图。 */
export function loadPresentationFromFs(contentRoot: URL, assetsRoot: URL): RawPresentation {
  return {
    sprites: readKind(new URL("sprites/", contentRoot)),
    vfx: readKind(new URL("vfx/skills/", contentRoot)),
    particles: readKind(new URL("vfx/particles/", contentRoot)),
    atlases: readKind(new URL("game/atlas/", assetsRoot)),
    maps: readKind(new URL("maps/", contentRoot)),
  };
}

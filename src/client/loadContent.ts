import {
  buildContentDb,
  validatePresentation,
  type ContentDb,
  type PresentationDb,
  type RawContent,
  type RawPresentation,
} from "../content";

/** 文件名（不含扩展名）作为键，与 tools 里的 loadContentFromFs 得到同样的形状。 */
function byFileName(modules: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(modules)) {
    const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.json$/, "");
    out[name] = value;
  }
  return out;
}

export function loadContentFromBundle(): ContentDb {
  const raw: RawContent = {
    maps: byFileName(
      import.meta.glob("../../content/maps/*.json", { eager: true, import: "default" }),
    ),
    monsters: byFileName(
      import.meta.glob("../../content/monsters/*.json", { eager: true, import: "default" }),
    ),
    classes: byFileName(
      import.meta.glob("../../content/classes/*.json", { eager: true, import: "default" }),
    ),
    skills: byFileName(
      import.meta.glob("../../content/skills/**/*.json", { eager: true, import: "default" }),
    ),
    statuses: byFileName(
      import.meta.glob("../../content/statuses/*.json", { eager: true, import: "default" }),
    ),
    traps: byFileName(
      import.meta.glob("../../content/traps/*.json", { eager: true, import: "default" }),
    ),
    items: byFileName(
      import.meta.glob("../../content/items/*.json", { eager: true, import: "default" }),
    ),
    loot: byFileName(
      import.meta.glob("../../content/loot/*.json", { eager: true, import: "default" }),
    ),
    npcs: byFileName(
      import.meta.glob("../../content/npcs/*.json", { eager: true, import: "default" }),
    ),
    quests: byFileName(
      import.meta.glob("../../content/quests/**/*.json", { eager: true, import: "default" }),
    ),
    balance: byFileName(
      import.meta.glob("../../content/balance/*.json", { eager: true, import: "default" }),
    ),
    strings: byFileName(
      import.meta.glob("../../content/strings/*.json", { eager: true, import: "default" }),
    ),
  };
  // 骨架在加载时再校验一次，坏数据会直接报错而不是白屏。ADR 0004 的"运行时不再校验"留给后续用构建插件实现。
  return buildContentDb(raw);
}

/** 表现层内容（ADR 0009）：精灵、特效、粒子、图集帧表、Tiled 原始地图。 */
export function loadPresentationFromBundle(content: ContentDb): PresentationDb {
  const raw: RawPresentation = {
    sprites: byFileName(
      import.meta.glob("../../content/sprites/*.json", { eager: true, import: "default" }),
    ),
    vfx: byFileName(
      import.meta.glob("../../content/vfx/skills/*.json", { eager: true, import: "default" }),
    ),
    particles: byFileName(
      import.meta.glob("../../content/vfx/particles/*.json", { eager: true, import: "default" }),
    ),
    atlases: ATLAS_JSON,
    maps: byFileName(
      import.meta.glob("../../content/maps/*.json", { eager: true, import: "default" }),
    ),
  };
  const result = validatePresentation(raw, content);
  if (!result.ok) {
    throw new Error(`表现层内容校验失败：\n${result.errors.map((e) => `  - ${e}`).join("\n")}`);
  }
  return result.db;
}

/** 图集 key -> 帧表 JSON。 */
export const ATLAS_JSON: Record<string, unknown> = byFileName(
  import.meta.glob("../../assets/game/atlas/*.json", { eager: true, import: "default" }),
);

/** 图集 key -> 图片地址（Vite 处理成带哈希的文件）。 */
export const ATLAS_IMAGES: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("../../assets/game/atlas/*.png", {
      eager: true,
      query: "?url",
      import: "default",
    }),
  ).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1).replace(/\.png$/, ""), url]),
);

export const GROUND_TILES_URL: string = Object.values(
  import.meta.glob<string>("../../assets/game/tiles/shore-ground.png", {
    eager: true,
    query: "?url",
    import: "default",
  }),
)[0] as string;

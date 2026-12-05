import { buildContentDb, type ContentDb, type RawContent } from "../content";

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

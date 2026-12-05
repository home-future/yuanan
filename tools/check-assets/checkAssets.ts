import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * 素材台账检查（ADR 0008、0009）：
 * - assets/ 下每个素材文件（LICENSES.csv 与 *.md 以外）在台账里恰好一行，台账每行都有对应文件；
 * - license 只能是 CC0-1.0、CC-BY-4.0、CC-BY-3.0、project；字段不能缺；
 * - 路径、来源、作者、备注里不得出现暴雪或其他游戏的名字；
 * - 每页图集不超过 2048×2048；全部图集下载量超过 12 MB 时给警告。
 */
export const LICENSE_WHITELIST = ["CC0-1.0", "CC-BY-4.0", "CC-BY-3.0", "project"] as const;
export const FIELDS = [
  "path",
  "source_url",
  "author",
  "license",
  "license_url",
  "retrieved_on",
  "modified",
  "notes",
] as const;
export const BUDGET_BYTES = 12 * 1024 * 1024;
export const MAX_PAGE = 2048;
/** 不许出现的来源名（小写比较）。 */
export const BANNED_SOURCES = [
  "blizzard",
  "warcraft",
  "azeroth",
  "world of warcraft",
  "hearthstone",
  "diablo",
  "starcraft",
  "ripped",
  "spriters-resource",
];

export interface AssetFile {
  path: string;
  bytes: number;
}

export interface CheckAssetsInput {
  csv: string;
  files: AssetFile[];
  /** 图集清单 assets/game/atlas.json 的内容；没有时为 null。 */
  manifest: unknown;
}

export interface CheckAssetsResult {
  errors: string[];
  warnings: string[];
  atlasBytes: number;
}

/** 简单 CSV：逗号分隔，字段可用双引号包住，"" 表示一个引号。 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const cells: string[] = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') quoted = false;
        else cell += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ",") {
        cells.push(cell);
        cell = "";
      } else cell += ch;
    }
    cells.push(cell);
    rows.push(cells);
  }
  return rows;
}

export function checkAssets(input: CheckAssetsInput): CheckAssetsResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const rows = parseCsv(input.csv);
  const header = rows.shift() ?? [];
  if (header.join(",") !== FIELDS.join(",")) {
    errors.push(`LICENSES.csv 表头应为 ${FIELDS.join(",")}`);
  }
  const ledger = new Map<string, number>();
  rows.forEach((cells, i) => {
    const line = i + 2;
    if (cells.length !== FIELDS.length) {
      errors.push(`LICENSES.csv 第 ${line} 行有 ${cells.length} 个字段，应为 ${FIELDS.length}`);
      return;
    }
    const rec = Object.fromEntries(FIELDS.map((f, j) => [f, cells[j] ?? ""])) as Record<
      (typeof FIELDS)[number],
      string
    >;
    for (const f of FIELDS) {
      if (rec[f].trim() === "") errors.push(`LICENSES.csv 第 ${line} 行缺少字段 ${f}`);
    }
    if (!(LICENSE_WHITELIST as readonly string[]).includes(rec.license)) {
      errors.push(`LICENSES.csv 第 ${line} 行（${rec.path}）授权 "${rec.license}" 不在白名单里`);
    }
    if (rec.modified !== "yes" && rec.modified !== "no") {
      errors.push(`LICENSES.csv 第 ${line} 行 modified 只能是 yes 或 no`);
    }
    const text = [rec.path, rec.source_url, rec.author, rec.notes].join(" ").toLowerCase();
    for (const banned of BANNED_SOURCES) {
      if (text.includes(banned)) {
        errors.push(
          `LICENSES.csv 第 ${line} 行（${rec.path}）提到 "${banned}"：不得使用其他游戏的素材`,
        );
      }
    }
    ledger.set(rec.path, (ledger.get(rec.path) ?? 0) + 1);
  });

  const files = new Set(input.files.map((f) => f.path));
  for (const path of files) {
    const n = ledger.get(path) ?? 0;
    if (n === 0) errors.push(`${path} 不在 assets/LICENSES.csv 里`);
    if (n > 1) errors.push(`${path} 在 assets/LICENSES.csv 里有 ${n} 行`);
  }
  for (const path of ledger.keys()) {
    if (!files.has(path)) errors.push(`LICENSES.csv 里的 ${path} 没有对应文件`);
  }

  let atlasBytes = 0;
  const manifest = input.manifest as {
    atlases?: Record<string, { image: string; width: number; height: number }>;
  } | null;
  for (const [key, atlas] of Object.entries(manifest?.atlases ?? {})) {
    if (atlas.width > MAX_PAGE || atlas.height > MAX_PAGE) {
      errors.push(
        `图集 ${key} 是 ${atlas.width}×${atlas.height}，超过一页 ${MAX_PAGE}×${MAX_PAGE}`,
      );
    }
  }
  for (const f of input.files) {
    if (f.path.startsWith("assets/game/")) atlasBytes += f.bytes;
  }
  if (atlasBytes > BUDGET_BYTES) {
    warnings.push(
      `assets/game/ 合计 ${(atlasBytes / 1024 / 1024).toFixed(2)} MB，超过 STYLE.md 的预算 12 MB`,
    );
  }
  return { errors, warnings, atlasBytes };
}

/** 列出 assets/ 下的素材文件（LICENSES.csv 与说明文档除外），路径相对仓库根。 */
export function listAssetFiles(repoRoot: string): AssetFile[] {
  const out: AssetFile[] = [];
  const walk = (dir: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const name of names) {
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else if (name !== "LICENSES.csv" && !name.endsWith(".md") && name !== ".DS_Store") {
        out.push({ path: relative(repoRoot, full).split("\\").join("/"), bytes: st.size });
      }
    }
  };
  walk(join(repoRoot, "assets"));
  return out;
}

export function checkRepoAssets(repoRoot: string): CheckAssetsResult {
  const read = (rel: string): string | null => {
    try {
      return readFileSync(join(repoRoot, rel), "utf8");
    } catch {
      return null;
    }
  };
  const csv = read("assets/LICENSES.csv");
  const manifest = read("assets/game/atlas.json");
  const result = checkAssets({
    csv: csv ?? "",
    files: listAssetFiles(repoRoot),
    manifest: manifest ? (JSON.parse(manifest) as unknown) : null,
  });
  if (csv === null) result.errors.unshift("缺少 assets/LICENSES.csv");
  return result;
}

/**
 * 素材授权台账 assets/LICENSES.csv 的解析与致谢清单（ADR 0008）。
 * tools/check-assets 用它检查台账，客户端的致谢界面用它生成 CC-BY 署名。纯函数，不读文件。
 */

export const LEDGER_FIELDS = [
  "path",
  "source_url",
  "author",
  "license",
  "license_url",
  "retrieved_on",
  "modified",
  "notes",
] as const;
export type LedgerField = (typeof LEDGER_FIELDS)[number];
export type LedgerRow = Record<LedgerField, string>;

/** 需要署名的授权（ADR 0008 白名单里的 CC-BY 两个版本）。 */
export const ATTRIBUTION_LICENSES = ["CC-BY-4.0", "CC-BY-3.0"] as const;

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

/** 台账的数据行（跳过表头；字段数不对的行跳过，由 check-assets 报错）。 */
export function parseLedger(csv: string): LedgerRow[] {
  const rows = parseCsv(csv);
  rows.shift();
  return rows
    .filter((cells) => cells.length === LEDGER_FIELDS.length)
    .map(
      (cells) => Object.fromEntries(LEDGER_FIELDS.map((f, j) => [f, cells[j] ?? ""])) as LedgerRow,
    );
}

/** 致谢界面的一条署名：同一作者、同一来源、同一授权的文件合成一条。 */
export interface CreditEntry {
  author: string;
  sourceUrl: string;
  license: string;
  licenseUrl: string;
  modified: boolean;
  files: string[];
}

export interface Credits {
  /** 需要署名的 CC-BY 素材，按作者、来源排序。 */
  attributions: CreditEntry[];
  /** CC0 素材文件数（不要求署名）。 */
  cc0Files: number;
  /** 项目自制（程序生成）素材文件数。 */
  projectFiles: number;
}

/** 从台账生成致谢清单：每个 CC-BY 文件都出现在某一条署名里。 */
export function creditsFromLedger(csv: string): Credits {
  const byKey = new Map<string, CreditEntry>();
  let cc0Files = 0;
  let projectFiles = 0;
  for (const row of parseLedger(csv)) {
    if (row.license === "CC0-1.0") cc0Files++;
    else if (row.license === "project") projectFiles++;
    if (!(ATTRIBUTION_LICENSES as readonly string[]).includes(row.license)) continue;
    const key = [row.author, row.source_url, row.license].join("\u0000");
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        author: row.author,
        sourceUrl: row.source_url,
        license: row.license,
        licenseUrl: row.license_url,
        modified: false,
        files: [],
      };
      byKey.set(key, entry);
    }
    entry.files.push(row.path);
    if (row.modified === "yes") entry.modified = true;
  }
  const attributions = [...byKey.values()].sort(
    (a, b) => a.author.localeCompare(b.author) || a.sourceUrl.localeCompare(b.sourceUrl),
  );
  for (const a of attributions) a.files.sort();
  return { attributions, cc0Files, projectFiles };
}

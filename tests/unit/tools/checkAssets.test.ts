import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BUDGET_BYTES,
  FIELDS,
  checkAssets,
  checkRepoAssets,
  parseCsv,
} from "../../../tools/check-assets/checkAssets";

const HEADER = FIELDS.join(",");
const row = (
  path: string,
  license = "CC0-1.0",
  extra: Partial<Record<string, string>> = {},
): string =>
  [
    path,
    extra["source_url"] ?? "https://kenney.nl/assets/example",
    extra["author"] ?? "Kenney",
    license,
    "https://creativecommons.org/publicdomain/zero/1.0/",
    "2026-12-01",
    "no",
    extra["notes"] ?? '"示例, 带逗号"',
  ].join(",");

const files = [
  { path: "assets/game/atlas/a.png", bytes: 1000 },
  { path: "assets/game/atlas/a.json", bytes: 100 },
];
const manifest = { atlases: { a: { image: "atlas/a.png", width: 512, height: 512 } } };

describe("check-assets", () => {
  it("台账与文件一一对应、授权在白名单里时通过", () => {
    const csv = [HEADER, row(files[0]!.path), row(files[1]!.path, "project")].join("\n");
    const result = checkAssets({ csv, files, manifest });
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.atlasBytes).toBe(1100);
  });

  it("CSV 引号与逗号", () => {
    expect(parseCsv('a,"b, c","d ""e"""')).toEqual([["a", "b, c", 'd "e"']]);
  });

  it("台账缺行：文件没登记", () => {
    const csv = [HEADER, row(files[0]!.path)].join("\n");
    expect(checkAssets({ csv, files, manifest }).errors.join()).toContain(
      "a.json 不在 assets/LICENSES.csv 里",
    );
  });

  it("台账多行：同一文件登记两次；台账里有文件不存在", () => {
    const csv = [
      HEADER,
      row(files[0]!.path),
      row(files[0]!.path),
      row(files[1]!.path),
      row("assets/x.png"),
    ].join("\n");
    const errors = checkAssets({ csv, files, manifest }).errors.join("\n");
    expect(errors).toContain("a.png 在 assets/LICENSES.csv 里有 2 行");
    expect(errors).toContain("assets/x.png 没有对应文件");
  });

  it("白名单外的授权失败", () => {
    for (const lic of ["CC-BY-SA-4.0", "CC-BY-NC-4.0", "GPL-3.0"]) {
      const csv = [HEADER, row(files[0]!.path, lic), row(files[1]!.path)].join("\n");
      expect(checkAssets({ csv, files, manifest }).errors.join()).toContain(
        `授权 "${lic}" 不在白名单里`,
      );
    }
  });

  it("缺字段失败", () => {
    const csv = [HEADER, row(files[0]!.path, "CC0-1.0", { author: "" }), row(files[1]!.path)].join(
      "\n",
    );
    expect(checkAssets({ csv, files, manifest }).errors.join()).toContain("缺少字段 author");
  });

  it("来源提到暴雪或其他游戏时失败", () => {
    const csv = [
      HEADER,
      row(files[0]!.path, "CC0-1.0", { source_url: "https://example.com/warcraft-icons" }),
      row(files[1]!.path),
    ].join("\n");
    expect(checkAssets({ csv, files, manifest }).errors.join()).toContain('"warcraft"');
  });

  it("图集总大小超过 12 MB 给警告；单页超过 2048 失败", () => {
    const big = [{ path: "assets/game/atlas/a.png", bytes: BUDGET_BYTES + 1 }, files[1]!];
    const csv = [HEADER, row(big[0]!.path), row(big[1]!.path)].join("\n");
    const huge = { atlases: { a: { image: "atlas/a.png", width: 4096, height: 512 } } };
    const result = checkAssets({ csv, files: big, manifest: huge });
    expect(result.warnings.join()).toContain("超过 STYLE.md 的预算 12 MB");
    expect(result.errors.join()).toContain("超过一页 2048×2048");
  });

  it("仓库里的真实素材通过，且在预算内", () => {
    const result = checkRepoAssets(fileURLToPath(new URL("../../../", import.meta.url)));
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.atlasBytes).toBeLessThan(BUDGET_BYTES);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildContentDb,
  checkAtlasManifest,
  creditsFromLedger,
  parseLedger,
  presentationFrameRefs,
  UI_FRAMES,
  validatePresentation,
  type FrameRef,
} from "../../../src/content";
import { loadContentFromFs, loadPresentationFromFs } from "../../../tools/content/loadFs";

const contentRoot = new URL("../../../content/", import.meta.url);
const assetsRoot = new URL("../../../assets/", import.meta.url);
const realCsv = readFileSync(new URL("LICENSES.csv", assetsRoot), "utf8");

const HEADER = "path,source_url,author,license,license_url,retrieved_on,modified,notes";
const FIXTURE_CSV = [
  HEADER,
  "assets/game/atlas/a.png,https://example.org/pack-a,Alice Shore,CC-BY-4.0,https://creativecommons.org/licenses/by/4.0/,2026-12-01,yes,a",
  "assets/source/a/a.glb,https://example.org/pack-a,Alice Shore,CC-BY-4.0,https://creativecommons.org/licenses/by/4.0/,2026-12-01,no,a 原件",
  'assets/game/atlas/b.png,https://example.org/b,"Bo, Reef",CC-BY-3.0,https://creativecommons.org/licenses/by/3.0/,2026-12-01,no,b',
  "assets/game/atlas/c.png,https://example.org/c,Cee,CC0-1.0,https://creativecommons.org/publicdomain/zero/1.0/,2026-12-01,no,c",
  "assets/game/atlas.json,tools/assets/procgen/generate.ts,Yuanan project,project,tools/assets/procgen/README.md,2026-12-06,no,清单",
].join("\n");

describe("致谢清单（creditsFromLedger）", () => {
  it("每个 CC-BY 文件都出现在署名里，同作者同来源合并，带作者、来源、授权", () => {
    const credits = creditsFromLedger(FIXTURE_CSV);
    expect(credits.attributions).toEqual([
      {
        author: "Alice Shore",
        sourceUrl: "https://example.org/pack-a",
        license: "CC-BY-4.0",
        licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
        modified: true,
        files: ["assets/game/atlas/a.png", "assets/source/a/a.glb"],
      },
      {
        author: "Bo, Reef",
        sourceUrl: "https://example.org/b",
        license: "CC-BY-3.0",
        licenseUrl: "https://creativecommons.org/licenses/by/3.0/",
        modified: false,
        files: ["assets/game/atlas/b.png"],
      },
    ]);
    expect(credits.cc0Files).toBe(1);
    expect(credits.projectFiles).toBe(1);
  });

  it("真实台账：CC-BY 行与署名里的文件一一对应，各类计数与台账行数相符", () => {
    const rows = parseLedger(realCsv);
    const credits = creditsFromLedger(realCsv);
    const ccBy = rows.filter((r) => r.license.startsWith("CC-BY-")).map((r) => r.path);
    expect(credits.attributions.flatMap((a) => a.files).sort()).toEqual(ccBy.sort());
    for (const a of credits.attributions) {
      expect(a.author.trim()).not.toBe("");
      expect(a.sourceUrl.trim()).not.toBe("");
    }
    expect(
      ccBy.length + credits.cc0Files + credits.projectFiles,
      "台账每行都是白名单里的授权",
    ).toBe(rows.length);
  });
});

describe("图集清单检查（checkAtlasManifest）", () => {
  const db = buildContentDb(loadContentFromFs(contentRoot));
  const raw = loadPresentationFromFs(contentRoot, assetsRoot);
  const view = validatePresentation(raw, db);
  if (!view.ok) throw new Error(view.errors.join("\n"));
  const realManifest = JSON.parse(readFileSync(new URL("game/atlas.json", assetsRoot), "utf8")) as {
    atlases: Record<string, Record<string, unknown>>;
  };
  const refs = presentationFrameRefs(view.db, db);

  const run = (
    mutate: (m: typeof realManifest, atlases: Record<string, unknown>) => FrameRef[] | void,
  ): string[] => {
    const manifest = structuredClone(realManifest);
    const atlases = structuredClone(raw.atlases);
    const extra = mutate(manifest, atlases) ?? [];
    return checkAtlasManifest({ manifest, atlases, refs: [...refs, ...extra] });
  };

  it("仓库里的真实图集通过：引用的帧都在清单里，没有占位图形", () => {
    expect(checkAtlasManifest({ manifest: realManifest, atlases: raw.atlases, refs })).toEqual([]);
  });

  it("引用覆盖精灵、图标、特效、地图道具与全部界面框", () => {
    const frames = new Set(refs.flatMap((r) => ("frame" in r ? [r.frame] : [])));
    const atlases = new Set(refs.flatMap((r) => ("atlas" in r ? [r.atlas] : [])));
    for (const f of Object.values(UI_FRAMES)) expect(frames).toContain(f);
    for (const s of Object.values(db.skills)) expect(frames).toContain(s.iconId);
    for (const i of Object.values(db.items)) expect(frames).toContain(i.iconId);
    for (const c of Object.values(db.classes)) expect(atlases).toContain(c.spriteId);
    expect(frames).toContain("shore/rock-tall-a");
  });

  it("被引用的图集标了 placeholder 时失败", () => {
    const errors = run((m) => {
      m.atlases["mist-mage"]!["placeholder"] = true;
      m.atlases["ui"]!["placeholder"] = true;
    });
    expect(errors.join("\n")).toContain('引用了占位图形的图集 "mist-mage"');
    expect(errors.join("\n")).toContain('引用了占位图形 "ui/panel"');
  });

  it("引用 placeholder/ 开头的帧时失败", () => {
    const errors = run((m, atlases) => {
      const ui = atlases["ui"] as { frames: Record<string, unknown> };
      ui.frames["placeholder/dot"] = { frame: { x: 0, y: 0, w: 4, h: 4 } };
      m.atlases["ui"]!["frameCount"] = Object.keys(ui.frames).length;
      return [{ where: "测试", frame: "placeholder/dot" }];
    });
    expect(errors).toEqual(['测试: 引用了占位图形 "placeholder/dot"（图集 ui）']);
  });

  it("图集没列进清单、清单列了不存在的图集、帧数或尺寸不符时失败", () => {
    const errors = run((m) => {
      delete m.atlases["items"];
      m.atlases["ghost"] = { ...m.atlases["fx"] };
      m.atlases["fx"]!["frameCount"] = 1;
      m.atlases["shore"]!["width"] = 1;
    }).join("\n");
    expect(errors).toContain("assets/game/atlas/items.json 不在图集清单");
    expect(errors).toContain("ghost 没有帧表");
    expect(errors).toContain("fx 的 frameCount 是 1");
    expect(errors).toContain("shore 是 1×");
    expect(errors).toContain("不在图集清单列出的任何图集里");
  });

  it("缺少清单或清单格式错误时失败", () => {
    expect(checkAtlasManifest({ manifest: null, atlases: raw.atlases, refs })).toEqual([
      "缺少图集清单 assets/game/atlas.json",
    ]);
    expect(
      checkAtlasManifest({ manifest: { atlases: { x: {} } }, atlases: {}, refs: [] })[0],
    ).toMatch(/^assets\/game\/atlas.json: atlases.x/);
  });
});

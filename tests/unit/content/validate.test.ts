import { describe, expect, it } from "vitest";
import { buildContentDb, validateContent, type RawContent } from "../../../src/content";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { fixtureRaw } from "../helpers";

function errorsOf(mutate: (raw: RawContent) => void): string[] {
  const raw = structuredClone(fixtureRaw());
  mutate(raw);
  const result = validateContent(raw);
  expect(result.ok).toBe(false);
  return result.errors;
}

describe("内容校验: 通过", () => {
  it("最小内容集通过", () => {
    expect(validateContent(fixtureRaw()).ok).toBe(true);
  });

  it("真实内容通过（与 pnpm content:check 同一份检查）", () => {
    const raw = loadContentFromFs(new URL("../../../content/", import.meta.url));
    const result = validateContent(raw);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.db.getMap("training-yard").monsterSpawns.length).toBeGreaterThan(0);
  });
});

describe("内容校验: 坏数据必须报错", () => {
  it("缺字段", () => {
    const errors = errorsOf((raw) => {
      delete (raw.monsters["dummy"] as Record<string, unknown>)["maxHp"];
    });
    expect(errors.some((e) => e.includes("monsters/dummy.json") && e.includes("maxHp"))).toBe(true);
  });

  it("未知字段", () => {
    const errors = errorsOf((raw) => {
      (raw.monsters["dummy"] as Record<string, unknown>)["script"] = "alert(1)";
    });
    expect(errors.some((e) => e.includes("script"))).toBe(true);
  });

  it("文件名与 id 不一致", () => {
    const errors = errorsOf((raw) => {
      raw.monsters["other-name"] = raw.monsters["dummy"];
    });
    expect(errors.some((e) => e.includes("文件名与 id 不一致"))).toBe(true);
  });

  it("悬空引用：刷新点引用不存在的怪物", () => {
    const errors = errorsOf((raw) => {
      const map = raw.maps["tiny"] as { monsterSpawns: { monsterId: string }[] };
      map.monsterSpawns[0]!.monsterId = "no-such-monster";
    });
    expect(errors.some((e) => e.includes("no-such-monster"))).toBe(true);
  });

  it("重复的 spawnId", () => {
    const errors = errorsOf((raw) => {
      const map = raw.maps["tiny"] as { monsterSpawns: unknown[] };
      map.monsterSpawns.push(structuredClone(map.monsterSpawns[0]));
    });
    expect(errors.some((e) => e.includes("重复的 spawnId"))).toBe(true);
  });

  it("地图行数、行长度与 width/height 不符", () => {
    const errors = errorsOf((raw) => {
      (raw.maps["tiny"] as { tiles: string[] }).tiles = ["#####", "#..#"];
    });
    expect(errors.some((e) => e.includes("height"))).toBe(true);
    expect(errors.some((e) => e.includes("width"))).toBe(true);
  });

  it("出生点落在墙上", () => {
    const errors = errorsOf((raw) => {
      (raw.maps["tiny"] as { playerSpawn: { x: number; y: number } }).playerSpawn = {
        x: 0.5,
        y: 0.5,
      };
    });
    expect(errors.some((e) => e.includes("playerSpawn"))).toBe(true);
  });

  it("buildContentDb 失败时抛出并列出问题", () => {
    const raw = structuredClone(fixtureRaw());
    raw.monsters = {};
    expect(() => buildContentDb(raw)).toThrow(/内容校验失败/);
  });
});

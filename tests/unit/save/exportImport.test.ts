import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildContentDb } from "../../../src/content";
import {
  LocalStorageSaveStore,
  SAVE_KEY,
  SaveError,
  damagedExportFileName,
  exportFileName,
  exportSaveText,
  fromSaveFile,
  importSaveText,
  toSaveFile,
  type SaveFile,
} from "../../../src/save";
import { createNewGame, nextFloat, type GameState } from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { MemoryStorage } from "./memoryStorage";

/**
 * M1-24 存档导出与导入（程序设计 §5.5）：导出的是 SaveFile 的 JSON，导入走与读档相同的 migrate；
 * 不合法的文件报错，不写任何东西。
 */

const real = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
const MAP = "lighthouse-bay";
const NOW = new Date("2026-12-06T12:00:00.000Z");

function sample(name: string): string {
  return readFileSync(new URL(`../../fixtures/saves/${name}`, import.meta.url), "utf8");
}

function playedGame(): GameState {
  const state = createNewGame(real, {
    mapId: MAP,
    classId: "tide-hunter",
    name: "归岸",
    seed: 9,
    level: 4,
    xp: 60,
    worldFlags: ["boss.rust-anchor.defeated"],
  });
  const p = state.player;
  p.equipment = { weapon: { defId: "reef-blade", quality: "rare" } };
  p.inventory[0] = { defId: "kelp-vest", quality: "fine" };
  p.inventory[7] = { defId: "sea-kelp", quality: "common" };
  p.gold = 35;
  state.quests = {
    active: [{ questId: "gate-crawlers", progress: { objectiveIndex: 0, count: 1 } }],
    completed: ["harbor-message"],
  };
  for (let i = 0; i < 3; i++) nextFloat(state.rng);
  p.pos = { x: 17.5, y: 15.5 };
  return state;
}

function kindOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof SaveError) return e.kind;
    throw e;
  }
  return "no-error";
}

describe("导出再导入", () => {
  it("导出再导入后，存档与原存档等价", () => {
    const file = toSaveFile(playedGame(), NOW);
    const imported = importSaveText(exportSaveText(file));
    expect(imported).toEqual(file);
    // 读回的游戏状态也一样：再写一次存档得到同一份文件
    const loaded = fromSaveFile(imported, real, { mapId: MAP, seed: 1, warn: () => {} });
    expect(toSaveFile(loaded, NOW)).toEqual(file);
  });

  it("当前版本样本：导出再导入等价", () => {
    const file = JSON.parse(sample("v2.json")) as SaveFile;
    expect(importSaveText(exportSaveText(file))).toEqual(file);
  });

  it("导出文本就是 SaveFile 的 JSON", () => {
    const file = toSaveFile(playedGame(), NOW);
    expect(JSON.parse(exportSaveText(file))).toEqual(file);
  });

  it("导入经过 migrate：旧版本（v1）的导出文件迁移到当前版本", () => {
    const imported = importSaveText(sample("v1.json"));
    expect(imported.schemaVersion).toBe(2);
    expect(imported.character.name).toBe("旅人");
  });

  it("带 BOM 的文件也能导入", () => {
    const file = toSaveFile(playedGame(), NOW);
    expect(importSaveText(`\uFEFF${exportSaveText(file)}`)).toEqual(file);
  });
});

describe("导入不合法的内容", () => {
  it("不是 JSON：corrupt", () => {
    expect(kindOf(() => importSaveText(""))).toBe("corrupt");
    expect(kindOf(() => importSaveText("这不是存档"))).toBe("corrupt");
    expect(kindOf(() => importSaveText("{"))).toBe("corrupt");
  });

  it("是 JSON 但不是存档：corrupt，并说明原因", () => {
    for (const text of ["null", "[]", "42", '{"hello":1}', '{"schemaVersion":2}']) {
      expect(kindOf(() => importSaveText(text))).toBe("corrupt");
    }
    const file = toSaveFile(playedGame(), NOW);
    const bad = { ...file, inventory: { ...file.inventory, gold: -1 } };
    expect(() => importSaveText(JSON.stringify(bad))).toThrow(/inventory\.gold/);
  });

  it("来自更新的版本：newer", () => {
    const file = toSaveFile(playedGame(), NOW);
    expect(kindOf(() => importSaveText(JSON.stringify({ ...file, schemaVersion: 3 })))).toBe(
      "newer",
    );
  });

  it("导入失败不写存储，当前存档不被覆盖", async () => {
    const storage = new MemoryStorage();
    const store = new LocalStorageSaveStore(storage);
    const current = toSaveFile(playedGame(), NOW);
    await store.save(current);
    const before = new Map(storage.data);

    // 界面的顺序：先 importSaveText，成功才 store.save；失败时停在第一步
    for (const text of ["坏文件", '{"schemaVersion":99}', '{"schemaVersion":2}']) {
      expect(() => importSaveText(text)).toThrow(SaveError);
    }
    expect(storage.data).toEqual(before);
    expect(await store.load()).toEqual(current);
    expect(storage.getItem(SAVE_KEY)).toBe(JSON.stringify(current));
  });
});

describe("文件名", () => {
  it("yuanan-save-<日期>.json，按当地日期", () => {
    const local = new Date(2026, 0, 5, 23, 59);
    expect(exportFileName(local)).toBe("yuanan-save-2026-01-05.json");
    expect(damagedExportFileName(local)).toBe("yuanan-save-2026-01-05-damaged.txt");
  });
});

import { describe, expect, it } from "vitest";
import { newCharacterSave } from "../../../src/client/ui/characterCreate";
import {
  DETAIL_MAX,
  importConfirmText,
  importErrorText,
} from "../../../src/client/ui/saveTransfer";
import { buildContentDb } from "../../../src/content";
import { SaveError, importSaveText } from "../../../src/save";
import { loadContentFromFs } from "../../../tools/content/loadFs";

const real = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
const NOW = new Date("2026-12-06T00:00:00.000Z");

function errorOf(text: string): unknown {
  try {
    importSaveText(text);
  } catch (e) {
    return e;
  }
  throw new Error("应当失败");
}

describe("导入前确认", () => {
  const current = newCharacterSave(real, { classId: "mist-mage", name: "潮生", level: 1 }, NOW);
  const imported = newCharacterSave(real, { classId: "tide-hunter", name: "归岸", level: 1 }, NOW);

  it("有存档时说明会替换哪一个", () => {
    expect(importConfirmText(real, imported, current)).toBe(
      "只能保存一个角色。导入「归岸」（潮猎，等级 1）会替换当前存档「潮生」（雾术师，等级 1），确定吗？",
    );
  });

  it("没有存档时也要确认", () => {
    expect(importConfirmText(real, imported, null)).toBe(
      "导入「归岸」（潮猎，等级 1）并进入世界？",
    );
  });
});

describe("导入失败的提示", () => {
  it("不是存档：说明当前存档没有改动，并带上原因", () => {
    const text = importErrorText(real, errorOf("坏文件"));
    expect(text).toContain("不是有效的存档");
    expect(text).toContain("当前存档没有改动");
    expect(text).toContain("文件不是有效的 JSON");
  });

  it("很长的 Schema 报错只显示开头", () => {
    const text = importErrorText(real, errorOf('{"schemaVersion":2}'));
    expect(text).toContain("…");
    expect(text.length).toBeLessThan(DETAIL_MAX + 60);
  });

  it("来自更新的版本", () => {
    expect(importErrorText(real, errorOf('{"schemaVersion":99}'))).toContain("更新的游戏版本");
  });

  it("写入失败", () => {
    expect(importErrorText(real, new SaveError("storage", "写入存档失败：配额"))).toContain(
      "浏览器拒绝写入",
    );
  });
});

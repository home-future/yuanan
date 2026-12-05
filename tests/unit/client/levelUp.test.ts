import { describe, expect, it } from "vitest";
import { levelUpNotice } from "../../../src/client/ui/levelUp";
import { buildContentDb } from "../../../src/content";
import { loadContentFromFs } from "../../../tools/content/loadFs";

const real = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));

describe("levelUpNotice: 升级提示", () => {
  it("没有 levelUp 事件时没有提示", () => {
    expect(levelUpNotice(real, [{ type: "saveRequested", reason: "kill" }])).toBeNull();
  });

  it("升级并解锁技能：标题写等级，下面列出新技能", () => {
    expect(
      levelUpNotice(real, [
        { type: "death", entityId: 2 },
        { type: "levelUp", level: 6, unlockedSkills: ["mist-blink"] },
        { type: "saveRequested", reason: "levelUp" },
      ]),
    ).toEqual({
      level: 6,
      title: "升级！等级 6",
      detail: "学会新技能：雾隐闪现",
      skillIds: ["mist-blink"],
    });
  });

  it("没有新技能的等级只显示标题", () => {
    expect(
      levelUpNotice(real, [{ type: "levelUp", level: 5, unlockedSkills: [] }])?.detail,
    ).toBeNull();
  });

  it("连升几级：标题写最后的等级，技能合在一起", () => {
    const notice = levelUpNotice(real, [
      { type: "levelUp", level: 7, unlockedSkills: [] },
      { type: "levelUp", level: 8, unlockedSkills: ["hold-fast"] },
      { type: "levelUp", level: 9, unlockedSkills: [] },
    ]);
    expect(notice?.title).toBe("升级！等级 9");
    expect(notice?.detail).toBe("学会新技能：坚守");
    expect(notice?.skillIds).toEqual(["hold-fast"]);
  });
});

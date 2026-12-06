import { describe, expect, it } from "vitest";
import {
  checkName,
  classOptions,
  existingCharacterLabel,
  nameHint,
  newCharacterSave,
} from "../../../src/client/ui/characterCreate";
import { buildContentDb } from "../../../src/content";
import { migrate, NAME_MAX_LENGTH, type SaveFile } from "../../../src/save";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { contentWith, fixtureContent } from "../helpers";

const real = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
const NOW = new Date("2026-12-06T00:00:00.000Z");

describe("characterCreate: 职业列表由内容数据驱动", () => {
  it("真实内容里的雾术师、潮猎和潮卫都列出，按 id 排序", () => {
    expect(classOptions(real)).toEqual([
      { id: "mist-mage", name: "雾术师" },
      { id: "tide-hunter", name: "潮猎" },
      { id: "tide-warden", name: "潮卫" },
    ]);
  });

  it("内容里加一个职业，列表就多一项，按 id 排序", () => {
    const content = contentWith((raw) => {
      const caster = raw.classes["caster"] as { id: string; nameKey: string };
      raw.classes["archer"] = { ...caster, id: "archer", nameKey: "class.archer.name" };
      (raw.strings["zh-CN"] as Record<string, string>)["class.archer.name"] = "弓手";
    });
    expect(classOptions(content)).toEqual([
      { id: "archer", name: "弓手" },
      { id: "caster", name: "施法者" },
    ]);
  });
});

describe("characterCreate: 名字检查", () => {
  it("上限与存档 Schema 一致，为 12", () => {
    expect(NAME_MAX_LENGTH).toBe(12);
  });

  it("空名字和只有空白的名字不能确认", () => {
    expect(checkName("")).toEqual({ ok: false, problem: "empty", length: 0 });
    expect(checkName("   ")).toEqual({ ok: false, problem: "empty", length: 0 });
  });

  it("12 个字可以，13 个字不行；首尾空白不计入", () => {
    expect(checkName("一二三四五六七八九十甲乙")).toEqual({
      ok: true,
      name: "一二三四五六七八九十甲乙",
      length: 12,
    });
    expect(checkName("  abcdefghijkl  ")).toEqual({ ok: true, name: "abcdefghijkl", length: 12 });
    expect(checkName("一二三四五六七八九十甲乙丙")).toEqual({
      ok: false,
      problem: "tooLong",
      length: 13,
    });
  });

  it("按字符计数：一个表情算 1 个字", () => {
    expect(checkName("🌊".repeat(12))).toMatchObject({ ok: true, length: 12 });
    expect(checkName("🌊".repeat(13))).toMatchObject({ ok: false, problem: "tooLong" });
  });

  it("不合法时有提示文字，合法时没有", () => {
    expect(nameHint(real, checkName(""))).toBe("请输入名字");
    expect(nameHint(real, checkName("一二三四五六七八九十甲乙丙"))).toBe(
      "名字最多 12 个字（现在 13 个）",
    );
    expect(nameHint(real, checkName("潮生"))).toBeNull();
  });
});

describe("characterCreate: 新角色存档", () => {
  it("生成的存档能通过存档 Schema，名字去掉首尾空白，经验为 0", () => {
    const file = newCharacterSave(real, { classId: "mist-mage", name: " 潮生 ", level: 4 }, NOW);
    expect(file).toEqual({
      schemaVersion: 2,
      savedAt: "2026-12-06T00:00:00.000Z",
      character: { classId: "mist-mage", name: "潮生", level: 4, xp: 0, equipment: {} },
      inventory: { gold: 0, slots: Array.from({ length: 20 }, () => null) },
      quests: { active: [], completed: [] },
      world: { mapId: "lighthouse-bay", pos: null, flags: [], rngState: null },
    });
    expect(migrate(JSON.parse(JSON.stringify(file)))).toEqual(file);
  });

  it("12 个表情的名字也能存进去再读回来", () => {
    const name = "🌊".repeat(12);
    const file = newCharacterSave(real, { classId: "mist-mage", name, level: 1 }, NOW);
    expect(migrate(JSON.parse(JSON.stringify(file))).character.name).toBe(name);
  });

  it("名字不合法或职业不存在时不生成存档", () => {
    expect(() =>
      newCharacterSave(real, { classId: "mist-mage", name: "", level: 4 }, NOW),
    ).toThrow();
    expect(() =>
      newCharacterSave(real, { classId: "mist-mage", name: "a".repeat(13), level: 4 }, NOW),
    ).toThrow();
    expect(() =>
      newCharacterSave(fixtureContent(), { classId: "nope", name: "a", level: 1 }, NOW),
    ).toThrow();
  });

  it('"继续"按钮显示已有角色的名字、职业和等级', () => {
    const save: SaveFile = {
      ...newCharacterSave(real, { classId: "mist-mage", name: "潮生", level: 5 }, NOW),
    };
    expect(existingCharacterLabel(real, save)).toBe("继续：潮生（雾术师，等级 5）");
  });
});

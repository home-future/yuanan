import { describe, expect, it } from "vitest";
import { REJECT_FLASH_MS, rejectFlashOn, rejectText } from "../../../src/client/ui/feedback";
import { buildContentDb } from "../../../src/content";
import type { RejectReason, ResourceKind } from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";

const real = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));

const ALL_REASONS: RejectReason[] = [
  "onGcd",
  "onCooldown",
  "noResource",
  "outOfRange",
  "noTarget",
  "casting",
  "dead",
  "notUnlocked",
  "wrongSlot",
  "invalid",
];

describe("rejectText: 技能被拒的提示文字", () => {
  it.each<[string, ResourceKind]>([
    ["mist-mage", "mana"],
    ["tide-warden", "rage"],
    ["tide-hunter", "focus"],
  ])("%s：资源不足、距离不够、无目标三种提示各不相同", (classId, kind) => {
    expect(real.getClass(classId).resource?.kind).toBe(kind);
    const texts = (["noResource", "outOfRange", "noTarget"] as const).map((r) =>
      rejectText(real, r, kind),
    );
    expect(new Set(texts).size).toBe(3);
    for (const t of texts) expect(t).not.toMatch(/^ui\./);
  });

  it("资源不足按职业资源说法力、怒意或专注", () => {
    expect(rejectText(real, "noResource", "mana")).toBe("法力不足");
    expect(rejectText(real, "noResource", "rage")).toBe("怒意不足");
    expect(rejectText(real, "noResource", "focus")).toBe("专注不足");
  });

  it("具体文字", () => {
    expect(rejectText(real, "outOfRange", "mana")).toBe("距离太远或视线被挡住");
    expect(rejectText(real, "noTarget", "mana")).toBe("请先选中一个目标");
    expect(rejectText(real, "onGcd", "mana")).toBe("公共冷却中");
    expect(rejectText(real, "onCooldown", "mana")).toBe("技能冷却中");
  });

  it("每个拒绝原因都有文字（不会把字符串 key 原样显示出来）", () => {
    for (const reason of ALL_REASONS) {
      expect(rejectText(real, reason, null)).not.toMatch(/^ui\./);
    }
  });

  it("没有资源时资源不足退回通用文字", () => {
    expect(rejectText(real, "noResource", null)).toBe(real.text("ui.reject.noResource"));
  });
});

describe("rejectFlashOn: 技能栏被拒闪烁", () => {
  const at = 1000;
  const until = at + REJECT_FLASH_MS;

  it("没被拒或已过闪烁时间时不亮", () => {
    expect(rejectFlashOn(undefined, at)).toBe(false);
    expect(rejectFlashOn(until, until)).toBe(false);
    expect(rejectFlashOn(until, until + 50)).toBe(false);
  });

  it("被拒那一刻先亮，之后亮暗交替至少闪两下", () => {
    const phases: boolean[] = [];
    for (let t = at; t < until; t += 25) phases.push(rejectFlashOn(until, t));
    expect(phases[0]).toBe(true);
    let onsets = 0;
    phases.forEach((on, i) => {
      if (on && (i === 0 || !phases[i - 1])) onsets++;
    });
    expect(onsets).toBeGreaterThanOrEqual(2);
    expect(phases).toContain(false);
  });
});

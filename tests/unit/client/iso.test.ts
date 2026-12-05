import { describe, expect, it } from "vitest";
import {
  HIT_ANIM_MS,
  depthKey,
  frameDir,
  occluderAlpha,
  project,
  screenDirToSim,
  selectAnim,
  toDir8,
  unproject,
  type EntityAnimInput,
} from "../../../src/client/iso/iso";

const S = Math.SQRT1_2;

describe("client/iso：投影", () => {
  it("project 按 sx = (x − y)·32、sy = (x + y)·16", () => {
    expect(project({ x: 0, y: 0 })).toEqual({ sx: 0, sy: 0 });
    expect(project({ x: 1, y: 0 })).toEqual({ sx: 32, sy: 16 });
    expect(project({ x: 0, y: 1 })).toEqual({ sx: -32, sy: 16 });
    expect(project({ x: 4.5, y: 6.5 })).toEqual({ sx: -64, sy: 176 });
  });

  it("unproject(project(p)) ≈ p", () => {
    for (const p of [
      { x: 0, y: 0 },
      { x: 3.25, y: -1.5 },
      { x: 11.5, y: 5.5 },
      { x: -7, y: 19.75 },
    ]) {
      const back = unproject(project(p));
      expect(back.x).toBeCloseTo(p.x, 9);
      expect(back.y).toBeCloseTo(p.y, 9);
    }
  });
});

describe("client/iso：WASD 按屏幕方向换算", () => {
  const close = (v: { x: number; y: number } | null, x: number, y: number): void => {
    expect(v).not.toBeNull();
    expect(v?.x).toBeCloseTo(x, 9);
    expect(v?.y).toBeCloseTo(y, 9);
  };
  it("四个键", () => {
    close(screenDirToSim({ dx: 0, dy: -1 }), -S, -S); // W
    close(screenDirToSim({ dx: 1, dy: 0 }), S, -S); // D
    close(screenDirToSim({ dx: 0, dy: 1 }), S, S); // S
    close(screenDirToSim({ dx: -1, dy: 0 }), -S, S); // A
  });
  it("斜向组合沿格子边走，且是单位向量", () => {
    close(screenDirToSim({ dx: 1, dy: -1 }), 0, -1); // W + D
    close(screenDirToSim({ dx: 1, dy: 1 }), 1, 0); // S + D
    close(screenDirToSim({ dx: -1, dy: 1 }), 0, 1); // S + A
    close(screenDirToSim({ dx: -1, dy: -1 }), -1, 0); // W + A
  });
  it("没有方向时为 null；投影后方向与屏幕方向一致", () => {
    expect(screenDirToSim({ dx: 0, dy: 0 })).toBeNull();
    const d = screenDirToSim({ dx: 1, dy: 0 });
    if (!d) throw new Error("null");
    const s = project(d);
    expect(s.sy).toBeCloseTo(0, 9);
    expect(s.sx).toBeGreaterThan(0);
  });
});

describe("client/iso：toDir8", () => {
  /** 屏幕角度（度，顺时针，0 = 右）对应的规则层向量。 */
  const atScreenAngle = (deg: number): { x: number; y: number } => {
    const r = (deg * Math.PI) / 180;
    return unproject({ sx: Math.cos(r), sy: Math.sin(r) });
  };
  it("8 个分区中心", () => {
    const dirs = ["e", "se", "s", "sw", "w", "nw", "n", "ne"];
    dirs.forEach((d, i) => expect(toDir8(atScreenAngle(i * 45))).toBe(d));
  });
  it("分区边界：±22.5° 处归顺时针的下一个", () => {
    expect(toDir8(atScreenAngle(22.4))).toBe("e");
    expect(toDir8(atScreenAngle(22.5 + 1e-6))).toBe("se");
    expect(toDir8(atScreenAngle(-22.4))).toBe("e");
    expect(toDir8(atScreenAngle(-22.6))).toBe("ne");
    expect(toDir8(atScreenAngle(180 - 22.6))).toBe("sw");
    expect(toDir8(atScreenAngle(180 + 22.4))).toBe("w");
    expect(toDir8(atScreenAngle(270 - 22.4))).toBe("n");
  });
  it("规则层 +x 在屏幕上是 se，+y 是 sw", () => {
    expect(toDir8({ x: 1, y: 0 })).toBe("se");
    expect(toDir8({ x: 0, y: 1 })).toBe("sw");
    expect(toDir8({ x: -1, y: -1 })).toBe("n");
  });
  it("零向量保持上一帧方向", () => {
    expect(toDir8({ x: 0, y: 0 }, "nw")).toBe("nw");
  });
});

describe("client/iso：frameDir", () => {
  it("mirrored：sw、w、nw 翻转成 se、e、ne", () => {
    const m = { mirrored: true };
    expect(frameDir(m, "sw")).toEqual({ dir: "se", flipX: true });
    expect(frameDir(m, "w")).toEqual({ dir: "e", flipX: true });
    expect(frameDir(m, "nw")).toEqual({ dir: "ne", flipX: true });
    for (const d of ["s", "se", "e", "ne", "n"] as const) {
      expect(frameDir(m, d)).toEqual({ dir: d, flipX: false });
    }
  });
  it("不翻转的精灵 8 个方向原样", () => {
    expect(frameDir({ mirrored: false }, "w")).toEqual({ dir: "w", flipX: false });
  });
});

describe("client/iso：depthKey", () => {
  const wall = depthKey("prop", { x: 5, y: 3 }, 0); // 格 (5, 3)
  it("实体在墙前（右下方）深度更大，在墙后（左上方）更小", () => {
    expect(depthKey("entity", { x: 6.5, y: 3.5 }, 1)).toBeGreaterThan(wall);
    expect(depthKey("entity", { x: 5.5, y: 4.5 }, 1)).toBeGreaterThan(wall);
    expect(depthKey("entity", { x: 4.5, y: 3.5 }, 1)).toBeLessThan(wall);
    expect(depthKey("entity", { x: 5.5, y: 2.5 }, 1)).toBeLessThan(wall);
  });
  it("左右相邻（同一条 x + y 线上）的墙和实体看位置和类别", () => {
    // 屏幕上左右相邻：x + y 相同
    const left = depthKey("entity", { x: 5, y: 4 }, 2);
    const right = depthKey("entity", { x: 6, y: 3 }, 3);
    expect(left).toBeLessThan(right); // 同值按 id
    expect(depthKey("prop", { x: 4, y: 3 }, 0)).toBeLessThan(depthKey("prop", { x: 5, y: 3 }, 0));
  });
  it("同值时道具在实体之前，再按 id 稳定排序", () => {
    const e = depthKey("entity", { x: 5.5, y: 3.5 }, 1); // x + y = 9 = 5 + 3 + 1
    expect(wall).toBeLessThan(e);
    expect(depthKey("entity", { x: 5.5, y: 3.5 }, 1)).toBeLessThan(
      depthKey("entity", { x: 5.5, y: 3.5 }, 2),
    );
    expect(depthKey("prop", { x: 5, y: 3 }, 7)).toBeLessThan(depthKey("prop", { x: 5, y: 3 }, 8));
  });
  it("遮挡淡出：玩家在墙后且屏幕矩形相交时透明度 0.5", () => {
    const rect = { x: 0, y: 0, w: 10, h: 10 };
    expect(occluderAlpha(1, rect, 2, { x: 5, y: 5, w: 10, h: 10 })).toBe(0.5);
    expect(occluderAlpha(3, rect, 2, { x: 5, y: 5, w: 10, h: 10 })).toBe(1);
    expect(occluderAlpha(1, rect, 2, { x: 20, y: 0, w: 10, h: 10 })).toBe(1);
  });
});

describe("client/iso 动画：selectAnim", () => {
  const base: EntityAnimInput = {
    dead: false,
    casting: false,
    moved: false,
    lastHitAtMs: null,
    nowMs: 1000,
  };
  it("死亡优先，且不被受击打断", () => {
    expect(selectAnim("idle", { ...base, dead: true })).toBe("death");
    expect(
      selectAnim("death", { ...base, dead: true, lastHitAtMs: 990, casting: true, moved: true }),
    ).toBe("death");
  });
  it("受击不打断正在播的施法", () => {
    expect(selectAnim("cast", { ...base, casting: true, lastHitAtMs: 990 })).toBe("cast");
  });
  it("受击窗口内开始的施法等受击播完", () => {
    expect(selectAnim("hit", { ...base, casting: true, lastHitAtMs: 900 })).toBe("hit");
    expect(selectAnim("hit", { ...base, casting: true, lastHitAtMs: 1000 - HIT_ANIM_MS })).toBe(
      "cast",
    );
  });
  it("受击优先于行走和待机，窗口过后恢复", () => {
    expect(selectAnim("walk", { ...base, moved: true, lastHitAtMs: 950 })).toBe("hit");
    expect(selectAnim("hit", { ...base, moved: true, lastHitAtMs: 500 })).toBe("walk");
  });
  it("施法优先于行走；停止移动回到待机", () => {
    expect(selectAnim("walk", { ...base, casting: true, moved: true })).toBe("cast");
    expect(selectAnim("idle", { ...base, moved: true })).toBe("walk");
    expect(selectAnim("walk", base)).toBe("idle");
    expect(selectAnim("cast", base)).toBe("idle");
  });
});

import { describe, expect, it } from "vitest";
import { GameLoop, MAX_FRAME_MS } from "../../../src/client/loop/GameLoop";

describe("GameLoop 固定步长累加器", () => {
  it("不足 50 ms 不推进，累计够了才推进", () => {
    const loop = new GameLoop();
    expect(loop.advance(30)).toBe(0);
    expect(loop.advance(30)).toBe(1);
    expect(loop.alpha).toBeCloseTo(0.2, 5);
  });

  it("一帧推进多个 tick", () => {
    expect(new GameLoop().advance(160)).toBe(3);
  });

  it("单帧时间有上限，切回标签页不会一次追几十 tick", () => {
    expect(new GameLoop().advance(60_000)).toBe(MAX_FRAME_MS / 50);
  });

  it("负的 delta 当作 0", () => {
    expect(new GameLoop().advance(-100)).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { createRng, nextFloat } from "../../../src/sim";

describe("rng", () => {
  it("同种子给出同序列", () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = Array.from({ length: 5 }, () => nextFloat(a));
    const seqB = Array.from({ length: 5 }, () => nextFloat(b));
    expect(seqA).toEqual(seqB);
  });

  it("不同种子给出不同序列", () => {
    expect(nextFloat(createRng(1))).not.toBe(nextFloat(createRng(2)));
  });

  it("结果落在 [0, 1)", () => {
    const rng = createRng(7);
    for (let i = 0; i < 1000; i++) {
      const v = nextFloat(rng);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("状态可 JSON 往返后继续同一序列", () => {
    const a = createRng(9);
    nextFloat(a);
    const b = JSON.parse(JSON.stringify(a)) as typeof a;
    expect(nextFloat(b)).toBe(nextFloat(a));
  });
});

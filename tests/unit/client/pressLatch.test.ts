import { describe, expect, it } from "vitest";
import { PressLatch, type DownEmitter } from "../../../src/client/input/pressLatch";

/** 只模拟 down 事件的按键；Phaser 的 Key 在 keydown（不含自动重复）时发出 down。 */
class FakeKey implements DownEmitter {
  private readonly handlers: (() => void)[] = [];
  on(_event: "down", fn: () => void): this {
    this.handlers.push(fn);
    return this;
  }
  press(): void {
    for (const fn of this.handlers) fn();
  }
}

describe("PressLatch（M1-30：同一帧里按下又松开的按键不丢）", () => {
  it("按下后读出一次 true，再读是 false", () => {
    const key = new FakeKey();
    const latch = new PressLatch(key);
    expect(latch.take()).toBe(false);
    key.press();
    expect(latch.take()).toBe(true);
    expect(latch.take()).toBe(false);
  });

  it("两帧之间按下又松开（松开不发 down），下一帧仍读到按下", () => {
    const key = new FakeKey();
    const latch = new PressLatch(key);
    key.press(); // keydown；随后的 keyup 不影响锁存
    expect(latch.take()).toBe(true);
  });

  it("两次读取之间按了多次，只算一次", () => {
    const key = new FakeKey();
    const latch = new PressLatch(key);
    key.press();
    key.press();
    expect(latch.take()).toBe(true);
    expect(latch.take()).toBe(false);
  });
});

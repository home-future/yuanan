import { TICK_MS } from "../../sim";

/** 单帧最多追的时间，防止切回标签页后一次追几十个 tick（程序设计 §3.1）。 */
export const MAX_FRAME_MS = 250;

/** 固定步长累加器。渲染帧调用 advance()，得到本帧要推进的 tick 数。 */
export class GameLoop {
  private accumulatorMs = 0;

  advance(deltaMs: number): number {
    this.accumulatorMs += Math.min(Math.max(deltaMs, 0), MAX_FRAME_MS);
    const ticks = Math.floor(this.accumulatorMs / TICK_MS);
    this.accumulatorMs -= ticks * TICK_MS;
    return ticks;
  }

  /** 当前帧在两个 tick 之间的位置，0 到 1，用于插值。 */
  get alpha(): number {
    return this.accumulatorMs / TICK_MS;
  }
}

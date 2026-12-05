/** 可播种 PRNG（mulberry32）。状态存在 GameState.rng 里，保证可序列化、可复现。 */
export interface RngState {
  seed: number;
  state: number;
}

export function createRng(seed: number): RngState {
  const s = seed | 0;
  return { seed: s, state: s };
}

/** 返回 [0, 1) 的浮点数，并推进状态。 */
export function nextFloat(rng: RngState): number {
  rng.state = (rng.state + 0x6d2b79f5) | 0;
  let t = rng.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

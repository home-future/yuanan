import { describe, expect, it } from "vitest";
import {
  createNewGame,
  step,
  TICKS_PER_SECOND,
  type Command,
  type GameState,
} from "../../../src/sim";
import { fixtureContent } from "../helpers";

const content = fixtureContent();
const right: Command = { type: "move", dir: { x: 1, y: 0 } };
const left: Command = { type: "move", dir: { x: -1, y: 0 } };
const stop: Command = { type: "move", dir: null };

function newGame(): GameState {
  return createNewGame(content, { mapId: "tiny", seed: 1 });
}

function run(state: GameState, ticks: number, first: Command[] = []): void {
  step(state, first, content);
  for (let i = 1; i < ticks; i++) step(state, [], content);
}

describe("createNewGame", () => {
  it("玩家出现在出生点，怪物出现在刷新点", () => {
    const state = newGame();
    expect(state.player.pos).toEqual({ x: 1.5, y: 1.5 });
    expect(state.monsters).toHaveLength(1);
    expect(state.monsters[0]?.pos).toEqual({ x: 3.5, y: 3.5 });
    expect(state.monsters[0]?.hp).toBe(10);
  });

  it("状态是纯数据，可 JSON 往返", () => {
    const state = newGame();
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});

describe("step: 移动", () => {
  it("每次推进一个 tick", () => {
    const state = newGame();
    step(state, [], content);
    expect(state.tick).toBe(1);
  });

  it("没有指令时不动", () => {
    const state = newGame();
    run(state, 10);
    expect(state.player.pos).toEqual({ x: 1.5, y: 1.5 });
  });

  it("按方向匀速移动：3 格/秒", () => {
    const state = newGame();
    run(state, 4, [right]); // 4 tick = 0.2 秒 = 0.6 格
    expect(state.player.pos.x).toBeCloseTo(2.1, 5);
    expect(state.player.pos.y).toBeCloseTo(1.5, 5);
  });

  it("move 指令持续生效，stop 后停下", () => {
    const state = newGame();
    run(state, 2, [right]);
    const x = state.player.pos.x;
    step(state, [stop], content);
    step(state, [], content);
    expect(state.player.pos.x).toBe(x);
    expect(state.player.moveDir).toBeNull();
  });

  it("斜向移动不比直线快", () => {
    const diagonal = newGame();
    diagonal.player.pos = { x: 3.5, y: 1.5 }; // 周围是空地
    run(diagonal, 1, [{ type: "move", dir: { x: 1, y: 1 } }]);
    const travelled = Math.hypot(diagonal.player.pos.x - 3.5, diagonal.player.pos.y - 1.5);
    expect(travelled).toBeCloseTo(3 / TICKS_PER_SECOND, 5);
  });

  it("撞墙后停在墙前，不会穿过", () => {
    const state = newGame();
    run(state, TICKS_PER_SECOND * 5, [left]);
    // 左边是第 0 列的墙，角色半宽 0.3，所以 x 不会小于 1.3
    expect(state.player.pos.x).toBeGreaterThanOrEqual(1.3 - 1e-9);
    expect(state.player.pos.x).toBeLessThan(1.5);
  });

  it("贴墙斜走时沿墙滑行", () => {
    const state = newGame();
    run(state, TICKS_PER_SECOND, [{ type: "move", dir: { x: -1, y: 1 } }]);
    expect(state.player.pos.x).toBeGreaterThanOrEqual(1.3 - 1e-9);
    expect(state.player.pos.y).toBeGreaterThan(1.5);
  });

  it("怪物挡路", () => {
    const state = newGame();
    state.player.pos = { x: 1.5, y: 3.5 };
    run(state, TICKS_PER_SECOND * 3, [right]);
    // 怪物在 (3.5, 3.5)，碰撞盒半宽 0.4 + 角色 0.3，所以 x 不超过 2.8
    expect(state.player.pos.x).toBeLessThanOrEqual(2.8 + 1e-9);
  });

  it("非法方向被拒绝且不改状态", () => {
    const state = newGame();
    const events = step(state, [{ type: "move", dir: { x: Number.NaN, y: 0 } }], content);
    expect(events).toEqual([{ type: "commandRejected", reason: "invalid" }]);
    expect(state.player.moveDir).toBeNull();
  });

  it("同种子同指令序列，两次结果逐字节相等", () => {
    const a = newGame();
    const b = newGame();
    for (const s of [a, b]) {
      run(s, 200, [right]);
      step(s, [{ type: "move", dir: { x: 0, y: 1 } }], content);
      run(s, 200);
    }
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

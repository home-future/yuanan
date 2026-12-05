import type { Command, GameState, SimEvent } from "../types";

function isFiniteNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/** 校验并应用玩家指令。校验失败产生 commandRejected，不改状态。 */
export function commandsSystem(
  state: GameState,
  commands: readonly Command[],
  events: SimEvent[],
): void {
  for (const command of commands) {
    switch (command.type) {
      case "move": {
        const dir = command.dir;
        if (dir === null) {
          state.player.moveDir = null;
          break;
        }
        if (!isFiniteNumber(dir.x) || !isFiniteNumber(dir.y)) {
          events.push({ type: "commandRejected", reason: "invalid" });
          break;
        }
        const length = Math.hypot(dir.x, dir.y);
        if (length === 0) {
          state.player.moveDir = null;
        } else {
          // 方向统一成单位向量，防止斜向走得更快。
          state.player.moveDir = { x: dir.x / length, y: dir.y / length };
        }
        break;
      }
    }
  }
}

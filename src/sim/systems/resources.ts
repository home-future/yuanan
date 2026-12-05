import type { ContentDb } from "../../content";
import type { GameState } from "../types";

/** step 第 6 步：资源恢复，不超过上限。M1-01 只有雾术师的法力随时间恢复。 */
export function resourceSystem(state: GameState, content: ContentDb): void {
  const player = state.player;
  if (player.dead || !player.resource) return;
  const regen = content.getClass(player.classId).resource.regenPerTick;
  player.resource.value = Math.min(player.resource.max, player.resource.value + regen);
}

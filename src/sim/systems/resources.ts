import type { ContentDb } from "../../content";
import type { Combatant, GameState, ResourceKind } from "../types";

/** 给战斗者加资源，不超过上限。资源种类不同（或没有资源）时不加。 */
export function gainResource(c: Combatant, kind: ResourceKind, amount: number): void {
  const resource = c.resource;
  if (!resource || resource.kind !== kind || c.dead) return;
  resource.value = Math.min(resource.max, resource.value + amount);
}

/** step 第 6 步：资源随时间恢复，不超过上限。怒意的 regenPerTick 为 0，只靠攻击和受击获得。 */
export function resourceSystem(state: GameState, content: ContentDb): void {
  const player = state.player;
  if (player.dead || !player.resource) return;
  const regen = content.getClass(player.classId).resource.regenPerTick;
  player.resource.value = Math.min(player.resource.max, player.resource.value + regen);
}

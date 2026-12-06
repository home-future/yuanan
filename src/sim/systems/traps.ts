import type { ContentDb } from "../../content";
import { allCombatants, getCombatant, isHostile } from "../combatants";
import { distance } from "../geometry";
import type { GameState, SimEvent } from "../types";
import { applyTrapEffects } from "./effects";

/**
 * step 第 2b 步（紧跟移动）：陷阱触发与到期。
 * 与放陷阱者敌对、活着的战斗者进入 triggerRadius 格内时，对第一个（按 id）结算陷阱效果，然后移除陷阱，
 * 所以每个陷阱只触发一次。到期还没被触发的陷阱直接移除。
 */
export function trapSystem(state: GameState, content: ContentDb, events: SimEvent[]): void {
  if (state.groundObjects.length === 0) return;
  const remaining: typeof state.groundObjects = [];
  for (const obj of state.groundObjects) {
    if (obj.kind !== "trap") {
      remaining.push(obj);
      continue;
    }
    if (state.tick >= obj.expiresAt) continue;
    const def = content.getTrap(obj.trapId);
    const owner = getCombatant(state, obj.ownerId);
    const victim = owner
      ? allCombatants(state).find(
          (c) =>
            !c.dead && isHostile(state, owner, c) && distance(c.pos, obj.pos) <= def.triggerRadius,
        )
      : undefined;
    if (!owner || !victim) {
      remaining.push(obj);
      continue;
    }
    applyTrapEffects(state, content, owner, victim, obj.skillId, def, events);
  }
  state.groundObjects = remaining;
}

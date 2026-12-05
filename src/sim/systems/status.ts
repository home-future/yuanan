import type { ContentDb } from "../../content";
import { allCombatants } from "../combatants";
import type { GameState, SimEvent } from "../types";
import { dealDamage } from "./effects";

/**
 * step 第 5 步：持续伤害按间隔结算，到期的状态和减伤移除。到期的那个 tick 先结算最后一次伤害。
 * 定身（root）没有周期效果，只在移动系统里生效，到期时同样在这里移除。
 */
export function statusSystem(state: GameState, content: ContentDb, events: SimEvent[]): void {
  for (const combatant of allCombatants(state)) {
    if (combatant.dead) continue;
    for (const status of combatant.statuses) {
      const def = content.getStatus(status.defId);
      if (def.kind === "dot" && status.nextTickAt !== null && state.tick >= status.nextTickAt) {
        dealDamage(
          state,
          content,
          {
            sourceId: status.sourceId,
            target: combatant,
            school: def.school,
            base: def.base,
            powerCoef: def.powerCoef,
            skillId: null,
          },
          events,
        );
        status.nextTickAt += def.tickTicks;
      }
    }
    combatant.statuses = combatant.statuses.filter((s) => state.tick < s.expiresAt);
    combatant.mitigations = combatant.mitigations.filter((m) => state.tick < m.expiresAt);
  }
}

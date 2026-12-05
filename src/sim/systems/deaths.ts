import type { ContentDb } from "../../content";
import type { GameState, SimEvent } from "../types";
import { clearForcedTarget } from "../threat";
import { addXp, xpForKill } from "./progression";

/**
 * step 第 7 步：统一处理本 tick 内标记为 dead 的战斗者（respawnAt 为 null 表示还没处理）。
 * 怪物：发经验、清空施法和状态、安排重生。玩家：清空施法和状态、安排复活。
 */
export function deathSystem(state: GameState, content: ContentDb, events: SimEvent[]): void {
  const player = state.player;

  for (const monster of state.monsters) {
    if (!monster.dead || monster.respawnAt !== null) continue;
    const def = content.getMonster(monster.defId);
    monster.hp = 0;
    monster.cast = null;
    monster.statuses = [];
    monster.mitigations = [];
    monster.threat = [];
    clearForcedTarget(monster);
    monster.ai = "idle";
    monster.respawnAt = state.tick + def.respawnTicks;
    events.push({ type: "death", entityId: monster.id });
    if (player.targetId === monster.id) player.targetId = null;
    if (!player.dead) {
      addXp(state, content, xpForKill(content, player.level, def.level, def.xpReward), events);
    }
  }

  if (player.dead && player.respawnAt === null) {
    player.hp = 0;
    player.cast = null;
    player.statuses = [];
    player.mitigations = [];
    player.moveDir = null;
    player.respawnAt = state.tick + content.balance.playerRespawnTicks;
    events.push({ type: "death", entityId: player.id });
  }
}

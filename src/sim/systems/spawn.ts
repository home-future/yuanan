import type { ContentDb } from "../../content";
import { clearForcedTarget } from "../threat";
import type { GameState } from "../types";

/**
 * step 第 8 步：到期的怪物在刷新点满血重生；玩家在出生点满血复活（无惩罚，程序设计 §3.4 的 4.5）。
 */
export function spawnSystem(state: GameState, content: ContentDb): void {
  for (const monster of state.monsters) {
    if (monster.respawnAt === null || state.tick < monster.respawnAt) continue;
    monster.dead = false;
    monster.respawnAt = null;
    monster.hp = monster.maxHp;
    monster.pos = { x: monster.home.x, y: monster.home.y };
    monster.cast = null;
    monster.gcdUntil = 0;
    monster.cooldowns = {};
    monster.statuses = [];
    monster.mitigations = [];
    monster.threat = [];
    clearForcedTarget(monster);
    monster.ai = "idle";
  }

  const player = state.player;
  if (player.respawnAt !== null && state.tick >= player.respawnAt) {
    const map = content.getMap(state.mapId);
    player.dead = false;
    player.respawnAt = null;
    player.hp = player.maxHp;
    if (player.resource) player.resource.value = player.resource.max;
    player.pos = { x: map.playerSpawn.x, y: map.playerSpawn.y };
    player.cast = null;
    player.gcdUntil = 0;
    player.cooldowns = {};
    player.statuses = [];
    player.mitigations = [];
    player.targetId = null;
  }
}

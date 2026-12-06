import { respawnPosition, type ContentDb } from "../../content";
import { clearForcedTarget } from "../threat";
import type { GameState, SimEvent } from "../types";

/**
 * step 第 8 步：到期的怪物在刷新点满血重生；玩家在离倒下位置最近的安全区满血满资源复活
 * （无惩罚，程序设计 §3.4 的 4.5、M1-22）：等级、经验、装备、背包、金币、任务都不变。
 * 复活即进入安全区，请求存档（saveRequested safeZone，ADR 0003 的“进入安全区”）。
 */
export function spawnSystem(state: GameState, content: ContentDb, events: SimEvent[]): void {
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
    player.pos = respawnPosition(map, player.pos);
    player.moveDir = null;
    player.cast = null;
    player.gcdUntil = 0;
    player.cooldowns = {};
    player.statuses = [];
    player.mitigations = [];
    player.targetId = null;
    events.push({ type: "saveRequested", reason: "safeZone" });
  }
}

import { getCombatant, isHostile } from "./combatants";
import type { EntityId, GameState, MonsterState } from "./types";

function sortThreat(monster: MonsterState): void {
  monster.threat.sort((a, b) => b.value - a.value || a.sourceId - b.sourceId);
}

/** 增加来源的仇恨值，并保持按 value 降序（同值按 sourceId 升序，保证可复现）。 */
export function addThreat(monster: MonsterState, sourceId: EntityId, value: number): void {
  const entry = monster.threat.find((t) => t.sourceId === sourceId);
  if (entry) entry.value += value;
  else monster.threat.push({ sourceId, value });
  sortThreat(monster);
}

/** 嘲讽：把来源的仇恨抬到当前最高值以上（程序设计 §3.4 的 4.2）。 */
export function raiseThreatAboveTop(monster: MonsterState, sourceId: EntityId): void {
  const top = monster.threat[0]?.value ?? 0;
  const entry = monster.threat.find((t) => t.sourceId === sourceId);
  if (entry) entry.value = top + 1;
  else monster.threat.push({ sourceId, value: top + 1 });
  sortThreat(monster);
}

/** 仇恨最高者；没有则 null。是否存活由调用方判断。 */
export function topThreat(monster: MonsterState): EntityId | null {
  return monster.threat[0]?.sourceId ?? null;
}

/** 能当怪物目标：在场、存活、与怪物敌对。 */
function validTarget(state: GameState, monster: MonsterState, id: EntityId): boolean {
  const c = getCombatant(state, id);
  return c !== undefined && !c.dead && isHostile(state, monster, c);
}

/**
 * 怪物这个 tick 的目标（程序设计 §3.4 的 4.4）：嘲讽生效中且被嘲讽者存活时取被嘲讽者，
 * 否则取仇恨表里最高的、在场且存活的敌对来源（死了或不在场的跳过，仇恨值保留）；都不行返回 null。
 */
export function currentTargetId(state: GameState, monster: MonsterState): EntityId | null {
  const forced = monster.forcedTargetId;
  if (forced !== null && state.tick < monster.forcedTargetUntil) {
    if (validTarget(state, monster, forced)) return forced;
  }
  const entry = monster.threat.find((t) => validTarget(state, monster, t.sourceId));
  return entry?.sourceId ?? null;
}

/** 清掉嘲讽（回归、死亡、重生时）。 */
export function clearForcedTarget(monster: MonsterState): void {
  monster.forcedTargetId = null;
  monster.forcedTargetUntil = 0;
}

import type { EntityId, MonsterState } from "./types";

/** 增加来源的仇恨值，并保持按 value 降序（同值按 sourceId 升序，保证可复现）。 */
export function addThreat(monster: MonsterState, sourceId: EntityId, value: number): void {
  const entry = monster.threat.find((t) => t.sourceId === sourceId);
  if (entry) entry.value += value;
  else monster.threat.push({ sourceId, value });
  monster.threat.sort((a, b) => b.value - a.value || a.sourceId - b.sourceId);
}

/** 仇恨最高者；没有则 null。是否存活由调用方判断。 */
export function topThreat(monster: MonsterState): EntityId | null {
  return monster.threat[0]?.sourceId ?? null;
}

import type { ContentDb, StatBlock } from "../content";
import { PLAYER_ID } from "./constants";
import type { Combatant, GameState, MonsterState, PlayerState } from "./types";

/** 受指令控制的那名玩家（经验、存档、指令只对它）。 */
export function isPlayer(state: GameState, c: Combatant): c is PlayerState {
  return c.id === PLAYER_ID && c === state.player;
}

/** 玩家阵营：玩家本人或盟友（state.allies）。按职业算属性、受击获得资源、与怪物敌对。 */
export function isPlayerSide(state: GameState, c: Combatant): c is PlayerState {
  return isPlayer(state, c) || (state.allies?.includes(c as PlayerState) ?? false);
}

/** 按 id 取战斗者。系统通过它取实体，不直接写 state.player（程序设计 §2.2）。 */
export function getCombatant(state: GameState, id: number): Combatant | undefined {
  if (id === state.player.id) return state.player;
  return state.monsters.find((m) => m.id === id) ?? state.allies?.find((a) => a.id === id);
}

export function getMonster(state: GameState, id: number): MonsterState | undefined {
  return state.monsters.find((m) => m.id === id);
}

/** 全部战斗者，玩家在前，然后怪物按 id 升序，最后盟友按 id 升序。 */
export function allCombatants(state: GameState): Combatant[] {
  return [state.player, ...state.monsters, ...(state.allies ?? [])];
}

/** 玩家阵营：职业基础值 + 每级成长；怪物：定义里的属性。 */
export function statsOf(state: GameState, content: ContentDb, c: Combatant): StatBlock {
  if (isPlayerSide(state, c)) return playerStats(content, c.classId, c.level);
  const monster = c as MonsterState;
  return content.getMonster(monster.defId).stats;
}

export function playerStats(content: ContentDb, classId: string, level: number): StatBlock {
  const cls = content.getClass(classId);
  const n = level - 1;
  return {
    maxHp: cls.baseStats.maxHp + cls.perLevel.maxHp * n,
    power: cls.baseStats.power + cls.perLevel.power * n,
    armor: cls.baseStats.armor + cls.perLevel.armor * n,
    resist: cls.baseStats.resist + cls.perLevel.resist * n,
  };
}

/** 敌对：玩家阵营与怪物互相敌对。 */
export function isHostile(state: GameState, a: Combatant, b: Combatant): boolean {
  return isPlayerSide(state, a) !== isPlayerSide(state, b);
}

/** 是否处于定身状态（生效中的 root 状态）：不能移动，仍可在原地出手。 */
export function isRooted(state: GameState, content: ContentDb, c: Combatant): boolean {
  return c.statuses.some(
    (s) => state.tick < s.expiresAt && content.getStatus(s.defId).kind === "root",
  );
}

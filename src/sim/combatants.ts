import type { ContentDb, StatBlock } from "../content";
import { PLAYER_ID } from "./constants";
import { playerStats } from "./stats";
import type { Combatant, EscortState, GameState, MonsterState, PlayerState } from "./types";

/** 受指令控制的那名玩家（经验、存档、指令只对它）。 */
export function isPlayer(state: GameState, c: Combatant): c is PlayerState {
  return c.id === PLAYER_ID && c === state.player;
}

/** 玩家阵营：玩家本人或盟友（state.allies）。按职业算属性、受击获得资源、与怪物敌对。 */
export function isPlayerSide(state: GameState, c: Combatant): c is PlayerState {
  return isPlayer(state, c) || (state.allies?.includes(c as PlayerState) ?? false);
}

/** 护送对象（M1-16）：与玩家同一阵营，但不是职业角色。 */
export function isEscort(state: GameState, c: Combatant): c is EscortState {
  return state.escorts.includes(c as EscortState);
}

/** 怪物。 */
export function isMonster(state: GameState, c: Combatant): c is MonsterState {
  return state.monsters.includes(c as MonsterState);
}

/** 按 id 取战斗者。系统通过它取实体，不直接写 state.player（程序设计 §2.2）。 */
export function getCombatant(state: GameState, id: number): Combatant | undefined {
  if (id === state.player.id) return state.player;
  return (
    state.monsters.find((m) => m.id === id) ??
    state.allies?.find((a) => a.id === id) ??
    state.escorts.find((e) => e.id === id)
  );
}

export function getMonster(state: GameState, id: number): MonsterState | undefined {
  return state.monsters.find((m) => m.id === id);
}

/** 全部战斗者，玩家在前，然后怪物按 id 升序，再是盟友，最后护送对象。 */
export function allCombatants(state: GameState): Combatant[] {
  return [state.player, ...state.monsters, ...(state.allies ?? []), ...state.escorts];
}

/**
 * 玩家阵营：职业基础值 + 每级成长 + 装备（stats.ts）；怪物：定义里的属性；
 * 护送对象：只有血量（护送目标的 maxHp），没有攻击力和防御。
 */
export function statsOf(state: GameState, content: ContentDb, c: Combatant): StatBlock {
  if (isPlayerSide(state, c)) return playerStats(content, c.classId, c.level, c.equipment);
  if (isEscort(state, c)) return { maxHp: c.maxHp, power: 0, armor: 0, resist: 0 };
  const monster = c as MonsterState;
  return content.getMonster(monster.defId).stats;
}

/** 敌对：怪物与其他人（玩家阵营、护送对象）互相敌对。 */
export function isHostile(state: GameState, a: Combatant, b: Combatant): boolean {
  return isMonster(state, a) !== isMonster(state, b);
}

/** 是否处于定身状态（生效中的 root 状态）：不能移动，仍可在原地出手。 */
export function isRooted(state: GameState, content: ContentDb, c: Combatant): boolean {
  return c.statuses.some(
    (s) => state.tick < s.expiresAt && content.getStatus(s.defId).kind === "root",
  );
}

/** 固定逻辑步长：20 Hz（ADR 0001）。 */
export const TICKS_PER_SECOND = 20;
export const TICK_MS = 1000 / TICKS_PER_SECOND;

/** 角色碰撞盒半宽（格）。 */
export const PLAYER_HALF_SIZE = 0.3;
/** 怪物碰撞盒半宽（格）。 */
export const MONSTER_HALF_SIZE = 0.4;

/** 护送对象离玩家超过这么多格才跟上去（M1-16）。 */
export const ESCORT_FOLLOW_DISTANCE = 1.5;

/** 玩家 EntityId 固定为 1，怪物从 2 开始。 */
export const PLAYER_ID = 1;

/** 背包格数（GDD §6、程序设计 §5.2：slots 长度恒为 20）。 */
export const INVENTORY_SIZE = 20;

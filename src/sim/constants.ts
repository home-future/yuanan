/** 固定逻辑步长：20 Hz（ADR 0001）。 */
export const TICKS_PER_SECOND = 20;
export const TICK_MS = 1000 / TICKS_PER_SECOND;

/**
 * 骨架里的移动参数。程序设计要求数值进 content/balance/global.json，
 * 骨架阶段还没有 balance 内容类型，先放在这里，加入 balance 时迁移。
 */
export const PLAYER_SPEED_TILES_PER_SECOND = 3;
export const PLAYER_SPEED_PER_TICK = PLAYER_SPEED_TILES_PER_SECOND / TICKS_PER_SECOND;
/** 角色碰撞盒半宽（格）。 */
export const PLAYER_HALF_SIZE = 0.3;
/** 怪物碰撞盒半宽（格）。 */
export const MONSTER_HALF_SIZE = 0.4;

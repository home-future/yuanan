import type { ContentDb, MapData } from "../../content";
import {
  ESCORT_FOLLOW_DISTANCE,
  MONSTER_HALF_SIZE,
  PLAYER_HALF_SIZE,
  TICKS_PER_SECOND,
} from "../constants";
import { distance, tileSolid } from "../geometry";
import { getCombatant, isRooted } from "../combatants";
import { currentTargetId } from "../threat";
import type { Combatant, EntityId, EscortState, GameState, MonsterState, Vec2 } from "../types";

function boxHitsWall(map: MapData, x: number, y: number, half: number): boolean {
  const x0 = Math.floor(x - half);
  const x1 = Math.floor(x + half);
  const y0 = Math.floor(y - half);
  const y1 = Math.floor(y + half);
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      if (tileSolid(map, tx, ty)) return true;
    }
  }
  return false;
}

function playerBlocked(state: GameState, map: MapData, x: number, y: number): boolean {
  if (boxHitsWall(map, x, y, PLAYER_HALF_SIZE)) return true;
  const reach = PLAYER_HALF_SIZE + MONSTER_HALF_SIZE;
  return state.monsters.some(
    (m) => !m.dead && Math.abs(m.pos.x - x) < reach && Math.abs(m.pos.y - y) < reach,
  );
}

function monsterBlocked(
  state: GameState,
  map: MapData,
  x: number,
  y: number,
  avoidPlayer: boolean,
): boolean {
  if (boxHitsWall(map, x, y, MONSTER_HALF_SIZE)) return true;
  if (!avoidPlayer || state.player.dead) return false;
  const reach = PLAYER_HALF_SIZE + MONSTER_HALF_SIZE;
  return Math.abs(state.player.pos.x - x) < reach && Math.abs(state.player.pos.y - y) < reach;
}

/** 怪物这个 tick 要去哪里：回归时是出生点，追击和战斗时是当前目标（嘲讽者或仇恨最高者）；不需要动返回 null。 */
function monsterGoal(state: GameState, monster: MonsterState, stopDistance: number): Vec2 | null {
  if (monster.ai === "leash") {
    return distance(monster.pos, monster.home) > 0.05 ? monster.home : null;
  }
  if (monster.ai === "idle") return null;
  const targetId = currentTargetId(state, monster);
  const target = targetId === null ? undefined : getCombatant(state, targetId);
  if (!target || target.dead || target.id === monster.id) return null;
  return distance(monster.pos, target.pos) > stopDistance ? target.pos : null;
}

function moveMonster(
  state: GameState,
  content: ContentDb,
  map: MapData,
  monster: MonsterState,
): void {
  if (monster.dead || monster.cast || isRooted(state, content, monster)) return;
  const def = content.getMonster(monster.defId);
  const goal = monsterGoal(state, monster, def.attackRange);
  if (!goal) return;

  const dx = goal.x - monster.pos.x;
  const dy = goal.y - monster.pos.y;
  const length = Math.hypot(dx, dy);
  const step = Math.min(length, def.speedTilesPerSecond / TICKS_PER_SECOND);
  const stepX = (dx / length) * step;
  const stepY = (dy / length) * step;
  const avoidPlayer = monster.ai !== "leash";

  const next: Vec2 = { x: monster.pos.x, y: monster.pos.y };
  if (stepX !== 0 && !monsterBlocked(state, map, next.x + stepX, next.y, avoidPlayer))
    next.x += stepX;
  if (stepY !== 0 && !monsterBlocked(state, map, next.x, next.y + stepY, avoidPlayer))
    next.y += stepY;
  monster.pos = next;
  monster.facing = { x: dx / length, y: dy / length };
}

function movePlayer(state: GameState, content: ContentDb, map: MapData): void {
  const player = state.player;
  const dir = player.moveDir;
  if (!dir || player.dead || isRooted(state, content, player)) return;

  const perTick = content.balance.playerSpeedTilesPerSecond / TICKS_PER_SECOND;
  const next: Vec2 = { x: player.pos.x, y: player.pos.y };
  const dx = dir.x * perTick;
  const dy = dir.y * perTick;
  // X、Y 轴分开检测，贴墙时沿墙滑行
  if (dx !== 0 && !playerBlocked(state, map, next.x + dx, next.y)) next.x += dx;
  if (dy !== 0 && !playerBlocked(state, map, next.x, next.y + dy)) next.y += dy;

  player.pos = next;
  player.facing = { x: dir.x, y: dir.y };
}

/**
 * 护送对象（M1-16）跟着玩家走：离玩家超过 ESCORT_FOLLOW_DISTANCE 格就朝玩家走，速度与玩家相同，
 * 碰撞盒和玩家一样大，会被墙挡住（沿墙滑行），不被怪物挡。玩家倒下时原地不动。
 */
function moveEscort(state: GameState, content: ContentDb, map: MapData, escort: EscortState): void {
  const player = state.player;
  if (escort.dead || player.dead || isRooted(state, content, escort)) return;
  const dx = player.pos.x - escort.pos.x;
  const dy = player.pos.y - escort.pos.y;
  const length = Math.hypot(dx, dy);
  if (length <= ESCORT_FOLLOW_DISTANCE) return;
  const perTick = content.balance.playerSpeedTilesPerSecond / TICKS_PER_SECOND;
  const step = Math.min(length - ESCORT_FOLLOW_DISTANCE, perTick);
  const stepX = (dx / length) * step;
  const stepY = (dy / length) * step;
  const next: Vec2 = { x: escort.pos.x, y: escort.pos.y };
  if (stepX !== 0 && !boxHitsWall(map, next.x + stepX, next.y, PLAYER_HALF_SIZE)) next.x += stepX;
  if (stepY !== 0 && !boxHitsWall(map, next.x, next.y + stepY, PLAYER_HALF_SIZE)) next.y += stepY;
  escort.pos = next;
  escort.facing = { x: dx / length, y: dy / length };
}

/** step 第 2 步：玩家按指令移动，护送对象跟着玩家，怪物按 AI 状态移动。返回本 tick 位置变化了的实体 id。 */
export function moveSystem(state: GameState, content: ContentDb): EntityId[] {
  const map = content.getMap(state.mapId);
  const before = new Map<EntityId, Vec2>();
  before.set(state.player.id, state.player.pos);
  for (const m of state.monsters) before.set(m.id, m.pos);

  movePlayer(state, content, map);
  for (const escort of state.escorts) moveEscort(state, content, map, escort);
  for (const monster of state.monsters) moveMonster(state, content, map, monster);

  const moved: EntityId[] = [];
  const check = (id: EntityId, pos: Vec2): void => {
    const old = before.get(id);
    if (old && (old.x !== pos.x || old.y !== pos.y)) moved.push(id);
  };
  check(state.player.id, state.player.pos);
  for (const m of state.monsters) check(m.id, m.pos);
  return moved;
}

/** 瞬移时每次前进的步长（格）。小于碰撞盒半宽，保证不会跨过一整格墙。 */
const BLINK_STEP = 0.05;

/**
 * 瞬移（blink 效果）：沿 dir 一小步一小步前进，最多 distance 格，下一步会撞上碰撞格（或挡路的战斗者）
 * 就停在原地，所以不会穿过碰撞格。返回实际移动的距离。
 */
export function blink(
  state: GameState,
  content: ContentDb,
  caster: Combatant,
  dir: Vec2,
  maxDistance: number,
): number {
  const length = Math.hypot(dir.x, dir.y);
  if (length === 0 || caster.dead) return 0;
  const ux = dir.x / length;
  const uy = dir.y / length;
  const map = content.getMap(state.mapId);
  const blocked = (x: number, y: number): boolean =>
    caster === state.player
      ? playerBlocked(state, map, x, y)
      : monsterBlocked(state, map, x, y, true);
  const steps = Math.ceil(maxDistance / BLINK_STEP - 1e-9);
  const start = caster.pos;
  let pos: Vec2 = { x: start.x, y: start.y };
  for (let i = 1; i <= steps; i++) {
    const d = Math.min(maxDistance, BLINK_STEP * i);
    const next = { x: start.x + ux * d, y: start.y + uy * d };
    if (blocked(next.x, next.y)) break;
    pos = next;
  }
  caster.pos = pos;
  return distance(start, pos);
}

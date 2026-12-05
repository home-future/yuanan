import type { ContentDb, MapData } from "../../content";
import { MONSTER_HALF_SIZE, PLAYER_HALF_SIZE, TICKS_PER_SECOND } from "../constants";
import { distance, tileSolid } from "../geometry";
import { getCombatant } from "../combatants";
import { currentTargetId } from "../threat";
import type { EntityId, GameState, MonsterState, Vec2 } from "../types";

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
  if (monster.dead || monster.cast) return;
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
  if (!dir || player.dead) return;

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

/** step 第 2 步：玩家按指令移动，怪物按 AI 状态移动。返回本 tick 位置变化了的实体 id。 */
export function moveSystem(state: GameState, content: ContentDb): EntityId[] {
  const map = content.getMap(state.mapId);
  const before = new Map<EntityId, Vec2>();
  before.set(state.player.id, state.player.pos);
  for (const m of state.monsters) before.set(m.id, m.pos);

  movePlayer(state, content, map);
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

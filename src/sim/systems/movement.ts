import type { MapData } from "../../content";
import { MONSTER_HALF_SIZE, PLAYER_HALF_SIZE, PLAYER_SPEED_PER_TICK } from "../constants";
import type { GameState, Vec2 } from "../types";

function tileSolid(map: MapData, tx: number, ty: number): boolean {
  const cell = map.tiles[ty]?.[tx];
  return cell !== ".";
}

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

function boxHitsMonster(state: GameState, x: number, y: number): boolean {
  const reach = PLAYER_HALF_SIZE + MONSTER_HALF_SIZE;
  return state.monsters.some(
    (m) => !m.dead && Math.abs(m.pos.x - x) < reach && Math.abs(m.pos.y - y) < reach,
  );
}

function blocked(state: GameState, map: MapData, x: number, y: number): boolean {
  return boxHitsWall(map, x, y, PLAYER_HALF_SIZE) || boxHitsMonster(state, x, y);
}

/** 玩家按 moveDir 前进一个 tick。X、Y 轴分开检测，贴墙时沿墙滑行。 */
export function moveSystem(state: GameState, map: MapData): void {
  const player = state.player;
  const dir = player.moveDir;
  if (!dir || player.dead) return;

  const next: Vec2 = { x: player.pos.x, y: player.pos.y };
  const dx = dir.x * PLAYER_SPEED_PER_TICK;
  const dy = dir.y * PLAYER_SPEED_PER_TICK;
  if (dx !== 0 && !blocked(state, map, next.x + dx, next.y)) next.x += dx;
  if (dy !== 0 && !blocked(state, map, next.x, next.y + dy)) next.y += dy;

  player.pos = next;
  player.facing = { x: dir.x, y: dir.y };
}

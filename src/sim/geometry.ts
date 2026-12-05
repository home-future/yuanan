import type { MapData } from "../content";
import type { Vec2 } from "./types";

export function tileSolid(map: MapData, tx: number, ty: number): boolean {
  const cell = map.tiles[ty]?.[tx];
  return cell !== ".";
}

export function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** 沿线段按 0.25 格取样，任何一点落在不可走格上就算视线被挡（程序设计 §3.4 的 4.1 第 6 步）。 */
export function lineClear(map: MapData, a: Vec2, b: Vec2): boolean {
  const steps = Math.max(1, Math.ceil(distance(a, b) / 0.25));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    if (tileSolid(map, Math.floor(x), Math.floor(y))) return false;
  }
  return true;
}

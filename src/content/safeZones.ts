import type { MapData } from "./schema";

type Rect = MapData["safeZones"][number];
type Point = { x: number; y: number };

/** 点到矩形的距离（格）；点在矩形里为 0。 */
function distanceToRect(p: Point, r: Rect): number {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w));
  const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h));
  return Math.hypot(dx, dy);
}

function inRect(p: Point, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

/** p 是否在地图的某个安全区里（M1-23：进入安全区时自动存档，读档时留在原地）。 */
export function inSafeZone(map: MapData, p: Point): boolean {
  return map.safeZones.some((zone) => inRect(p, zone));
}

/**
 * 安全区里的复活点（M1-22）：出生点在这个安全区里就用出生点；
 * 否则取区内离区域中心最近的可走格中心（距离相同先比 y 再比 x）。区内没有可走格时返回 null。
 */
export function safeZoneRespawnPoint(map: MapData, zone: Rect): Point | null {
  if (inRect(map.playerSpawn, zone)) return { x: map.playerSpawn.x, y: map.playerSpawn.y };
  const cx = zone.x + zone.w / 2;
  const cy = zone.y + zone.h / 2;
  let best: Point | null = null;
  let bestD = Infinity;
  for (let ty = Math.floor(zone.y); ty < Math.ceil(zone.y + zone.h); ty++) {
    for (let tx = Math.floor(zone.x); tx < Math.ceil(zone.x + zone.w); tx++) {
      if (map.tiles[ty]?.[tx] !== ".") continue;
      const p = { x: tx + 0.5, y: ty + 0.5 };
      if (!inRect(p, zone)) continue;
      const d = Math.hypot(p.x - cx, p.y - cy);
      if (d < bestD) {
        best = p;
        bestD = d;
      }
    }
  }
  return best;
}

/**
 * 玩家倒在 pos 时的复活位置（程序设计 §3.4 的 4.5、§10：在最近的安全区复活）。
 * 按 pos 到安全区矩形的距离选最近的一个（距离相同取地图里靠前的）；
 * 地图没有安全区（或安全区里没有可走格）时退回出生点。
 */
export function respawnPosition(map: MapData, pos: Point): Point {
  let best: Point | null = null;
  let bestD = Infinity;
  for (const zone of map.safeZones) {
    const d = distanceToRect(pos, zone);
    if (d >= bestD) continue;
    const point = safeZoneRespawnPoint(map, zone);
    if (!point) continue;
    best = point;
    bestD = d;
  }
  return best ?? { x: map.playerSpawn.x, y: map.playerSpawn.y };
}

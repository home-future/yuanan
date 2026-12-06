import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildContentDb,
  convertTiledMap,
  reachableFromSpawn,
  walkable,
  type MapData,
  type TiledArea,
} from "../../../src/content";
import { createNewGame, step, type GameState, type Vec2 } from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";

/**
 * 灯塔湾（M1-07）：用规则层真实的移动与碰撞，从出生点走到港口小镇、礁石海滩、潮洞入口，
 * 并确认墙、栅栏和海水挡住玩家。怪物先移走，只测地图本身。
 */
const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
const MAP_ID = "lighthouse-bay";
const map: MapData = content.getMap(MAP_ID);

/** 区域只在 Tiled 转换结果里（MapData 只有 safeZones，程序设计 §2.5）。 */
const areas: TiledArea[] = (() => {
  const raw: unknown = JSON.parse(
    readFileSync(new URL(`../../../content/maps/${MAP_ID}.json`, import.meta.url), "utf8"),
  );
  const result = convertTiledMap(MAP_ID, raw);
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result.areas;
})();

function newGame(): GameState {
  const state = createNewGame(content, {
    mapId: MAP_ID,
    classId: "mist-mage",
    name: "灯塔湾",
    seed: 7,
    level: 4,
  });
  state.monsters = [];
  return state;
}

/** 四邻域 BFS 求格子路径（含起点和终点）。 */
function cellPath(from: Vec2, to: Vec2): Vec2[] {
  const key = (x: number, y: number): string => `${x},${y}`;
  const start = { x: Math.floor(from.x), y: Math.floor(from.y) };
  const goal = { x: Math.floor(to.x), y: Math.floor(to.y) };
  const prev = new Map<string, string | null>([[key(start.x, start.y), null]]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i]!;
    if (c.x === goal.x && c.y === goal.y) break;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const n = { x: c.x + dx, y: c.y + dy };
      if (prev.has(key(n.x, n.y)) || !walkable(map, n.x, n.y)) continue;
      prev.set(key(n.x, n.y), key(c.x, c.y));
      queue.push(n);
    }
  }
  const path: Vec2[] = [];
  let k: string | null | undefined = key(goal.x, goal.y);
  if (!prev.has(k)) throw new Error(`走不到 (${goal.x}, ${goal.y})`);
  while (k) {
    const [x, y] = k.split(",").map(Number) as [number, number];
    path.unshift({ x, y });
    k = prev.get(k);
  }
  return path;
}

/** 沿格子中心逐个下 move 指令走过去，返回用掉的 tick 数。 */
function walk(state: GameState, path: Vec2[]): number {
  let ticks = 0;
  for (const cell of path) {
    const target = { x: cell.x + 0.5, y: cell.y + 0.5 };
    for (let guard = 0; guard < 200; guard++) {
      const dx = target.x - state.player.pos.x;
      const dy = target.y - state.player.pos.y;
      const len = Math.hypot(dx, dy);
      if (len < 0.08) break;
      step(state, [{ type: "move", dir: { x: dx / len, y: dy / len } }], content);
      ticks++;
    }
  }
  step(state, [{ type: "move", dir: null }], content);
  return ticks;
}

/** 区域里离区域中心最近、从出生点走得到的格。 */
function goalIn(areaId: string): Vec2 {
  const area = areas.find((a) => a.id === areaId);
  if (!area) throw new Error(`没有区域 ${areaId}`);
  const reachable = reachableFromSpawn(map);
  const cx = area.rect.x + area.rect.w / 2;
  const cy = area.rect.y + area.rect.h / 2;
  let best: Vec2 | null = null;
  for (const k of reachable) {
    const [x, y] = k.split(",").map(Number) as [number, number];
    const inside =
      x >= area.rect.x &&
      x < area.rect.x + area.rect.w &&
      y >= area.rect.y &&
      y < area.rect.y + area.rect.h;
    if (!inside) continue;
    if (!best || Math.hypot(x - cx, y - cy) < Math.hypot(best.x - cx, best.y - cy)) {
      best = { x, y };
    }
  }
  if (!best) throw new Error(`区域 ${areaId} 没有可达格`);
  return best;
}

function inArea(pos: Vec2, areaId: string): boolean {
  const r = areas.find((a) => a.id === areaId)!.rect;
  return pos.x >= r.x && pos.x < r.x + r.w && pos.y >= r.y && pos.y < r.y + r.h;
}

/** 朝一个方向一直走 ticks 个 tick。 */
function push(state: GameState, dir: Vec2, ticks: number): void {
  for (let i = 0; i < ticks; i++) step(state, [{ type: "move", dir }], content);
}

describe("灯塔湾：从出生点走到三个区域", () => {
  for (const areaId of ["harbor-town", "reef-beach", "tide-cave-entrance"]) {
    it(`走到 ${areaId}`, () => {
      const state = newGame();
      const goal = goalIn(areaId);
      walk(state, cellPath(state.player.pos, goal));
      expect(Math.floor(state.player.pos.x)).toBe(goal.x);
      expect(Math.floor(state.player.pos.y)).toBe(goal.y);
      expect(inArea(state.player.pos, areaId)).toBe(true);
    });
  }

  it("一路上玩家从不进入碰撞格（从小镇走到潮洞入口最深处）", () => {
    const state = newGame();
    const path = cellPath(state.player.pos, { x: 57.5, y: 18.5 });
    for (const cell of path) {
      walk(state, [cell]);
      expect(walkable(map, state.player.pos.x, state.player.pos.y)).toBe(true);
    }
    expect(Math.floor(state.player.pos.x)).toBe(57);
  });
});

describe("灯塔湾：碰撞格不可穿过", () => {
  it("小镇东侧的栅栏挡住玩家（镇门以外）", () => {
    const state = newGame();
    state.player.pos = { x: 19.5, y: 10.5 };
    push(state, { x: 1, y: 0 }, 60);
    expect(state.player.pos.x).toBeLessThan(21);
    expect(state.player.pos.x).toBeGreaterThan(20.5);
  });

  it("码头外的海水挡住玩家", () => {
    const state = newGame();
    state.player.pos = { x: 11.5, y: 3.5 };
    push(state, { x: 0, y: -1 }, 60);
    expect(state.player.pos.y).toBeGreaterThanOrEqual(3);
  });

  it("房屋墙挡住玩家", () => {
    const state = newGame();
    state.player.pos = { x: 7.5, y: 8.5 }; // 铁匠铺 (2–5, 7–10) 东侧
    push(state, { x: -1, y: 0 }, 60);
    expect(state.player.pos.x).toBeGreaterThanOrEqual(6);
  });

  it("海滩与潮洞之间的礁石岭只能从通道过去", () => {
    const state = newGame();
    state.player.pos = { x: 40.5, y: 8.5 };
    push(state, { x: 1, y: 0 }, 80);
    expect(state.player.pos.x).toBeLessThan(42);
    state.player.pos = { x: 40.5, y: 19.5 }; // 通道 y 17–21
    push(state, { x: 1, y: 0 }, 40);
    expect(state.player.pos.x).toBeGreaterThan(43);
  });
});

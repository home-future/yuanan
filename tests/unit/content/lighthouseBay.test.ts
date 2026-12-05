import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkPlacements,
  convertTiledMap,
  convertTiledRender,
  reachableFromSpawn,
  walkable,
  type MapData,
} from "../../../src/content";

/** 灯塔湾（M1-07，程序设计 §4.3）：content/maps/lighthouse-bay.json 的转换与校验。 */

type Obj = Record<string, unknown>;

function rawBay(): Obj {
  return JSON.parse(
    readFileSync(new URL("../../../content/maps/lighthouse-bay.json", import.meta.url), "utf8"),
  ) as Obj;
}

function convert(raw: Obj = rawBay()): MapData {
  const result = convertTiledMap("lighthouse-bay", raw);
  if (!result.ok) throw new Error(result.errors.join("\n"));
  return result.map;
}

function errorsOf(mutate: (raw: Obj) => void): string[] {
  const raw = rawBay();
  mutate(raw);
  const result = convertTiledMap("lighthouse-bay", raw);
  return result.ok ? [] : result.errors;
}

function layer(raw: Obj, name: string): Obj {
  const found = (raw["layers"] as Obj[]).find((l) => l["name"] === name);
  if (!found) throw new Error(`缺少图层 ${name}`);
  return found;
}

const objects = (raw: Obj, name: string): Obj[] => layer(raw, name)["objects"] as Obj[];

/** 登岸滩（约一屏）是 20×12 格；3×3 屏约为它的 9 倍格数。 */
const ONE_SCREEN_CELLS = 20 * 12;

describe("tiled: 灯塔湾地图", () => {
  const map = convert();

  it("约 3×3 屏：格数是一屏小地图的 8–10 倍，isometric 64×32", () => {
    const raw = rawBay();
    expect(raw["orientation"]).toBe("isometric");
    expect([raw["tilewidth"], raw["tileheight"]]).toEqual([64, 32]);
    const ratio = (map.width * map.height) / ONE_SCREEN_CELLS;
    expect(ratio).toBeGreaterThanOrEqual(8);
    expect(ratio).toBeLessThanOrEqual(10);
  });

  it("有一个安全区（港口小镇）、礁石海滩和潮洞入口三个区域，出生点在安全区里", () => {
    expect(map.areas.map((a) => [a.id, a.safe])).toEqual([
      ["harbor-town", true],
      ["reef-beach", false],
      ["tide-cave-entrance", false],
    ]);
    expect(map.safeZones).toEqual([map.areas[0]?.rect]);
    const town = map.safeZones[0]!;
    const { x, y } = map.playerSpawn;
    expect(x >= town.x && x < town.x + town.w && y >= town.y && y < town.y + town.h).toBe(true);
  });

  it("对象坐标按 tileheight 换算成格（已知位置的对象）", () => {
    const raw = rawBay();
    const start = objects(raw, "spawns").find((o) => o["type"] === "player")!;
    expect([start["x"], start["y"]]).toEqual([17.5 * 32, 16.5 * 32]);
    expect(map.playerSpawn).toEqual({ x: 17.5, y: 16.5 });
    const keeper = map.npcPlacements.find((n) => n.npcId === "lighthouse-keeper");
    expect(keeper?.pos).toEqual({ x: 14.5, y: 2.5 });
    expect(map.areas[1]?.rect).toEqual({ x: 22, y: 3, w: 20, h: 32 });
  });

  it("有 8 个 NPC 位置、怪物刷新点和采集点", () => {
    expect(map.npcPlacements).toHaveLength(8);
    expect(new Set(map.npcPlacements.map((n) => n.npcId)).size).toBe(8);
    expect(map.monsterSpawns.length).toBeGreaterThan(1);
    expect(map.gatherPoints.length).toBeGreaterThan(0);
  });

  it("出生点与每个 NPC 位置之间可通行（洪水填充）", () => {
    const reachable = reachableFromSpawn(map);
    for (const npc of map.npcPlacements) {
      const key = `${Math.floor(npc.pos.x)},${Math.floor(npc.pos.y)}`;
      expect(reachable.has(key), `NPC ${npc.npcId}`).toBe(true);
    }
  });

  it("所有对象落在可走格上，转换校验没有错误", () => {
    const points = [
      map.playerSpawn,
      ...map.monsterSpawns.map((s) => s.pos),
      ...map.npcPlacements.map((n) => n.pos),
      ...map.gatherPoints.map((g) => g.pos),
    ];
    for (const p of points) expect(walkable(map, p.x, p.y), `(${p.x}, ${p.y})`).toBe(true);
    expect(checkPlacements(map)).toEqual([]);
  });

  it("每个区域里都有从出生点走得到的格", () => {
    const reachable = reachableFromSpawn(map);
    for (const area of map.areas) {
      const { x, y, w, h } = area.rect;
      let count = 0;
      for (let ty = y; ty < y + h; ty++)
        for (let tx = x; tx < x + w; tx++) if (reachable.has(`${tx},${ty}`)) count++;
      expect(count, area.id).toBeGreaterThan(50);
    }
  });

  it("walls 图层转成表现层道具，且每个墙格都是碰撞格", () => {
    const render = convertTiledRender(rawBay());
    if (!render.ok) throw new Error(render.errors.join("\n"));
    const walls = render.render.props.filter((p) => p.layer === "walls");
    expect(walls.length).toBeGreaterThan(0);
    for (const w of walls) expect(walkable(map, w.cell.x + 0.5, w.cell.y + 0.5)).toBe(false);
  });
});

describe("tiled: 地图对象校验失败的情况", () => {
  it("NPC 落在墙上", () => {
    const errors = errorsOf((raw) => {
      const npc = objects(raw, "npcs")[0]!;
      npc["x"] = 0.5 * 32; // 西侧外圈礁石
      npc["y"] = 10.5 * 32;
    });
    expect(errors.join()).toContain("落在不可走格上");
  });

  it("NPC 被墙围住，从出生点走不到", () => {
    const errors = errorsOf((raw) => {
      const width = raw["width"] as number;
      const data = layer(raw, "collision")["data"] as number[];
      // 把港口小镇 (19, 30) 周围一圈改成碰撞格，NPC 放进去
      for (const [x, y] of [
        [18, 29],
        [19, 29],
        [20, 29],
        [18, 30],
        [20, 30],
        [18, 31],
        [19, 31],
        [20, 31],
      ] as const) {
        data[y * width + x] = 2;
      }
      const npc = objects(raw, "npcs")[0]!;
      npc["x"] = 19.5 * 32;
      npc["y"] = 30.5 * 32;
    });
    expect(errors.join()).toContain("走不到");
  });

  it("采集点落在海里、NPC 缺 npcId、区域没有宽高", () => {
    const inSea = errorsOf((raw) => {
      const g = objects(raw, "gather")[0]!;
      g["x"] = 30.5 * 32;
      g["y"] = 1.5 * 32;
    });
    expect(inSea.join()).toContain("采集点");

    const noId = errorsOf((raw) => void (objects(raw, "npcs")[0]!["properties"] = []));
    expect(noId.join()).toContain("npcId");

    const flat = errorsOf((raw) => void (objects(raw, "zones")[0]!["width"] = 0));
    expect(flat.join()).toContain("宽高");
  });

  it("区域里没有可达格（整块落在海里）", () => {
    const errors = errorsOf((raw) => {
      const zone = objects(raw, "zones")[1]!;
      zone["x"] = 22 * 32;
      zone["y"] = 0;
      zone["height"] = 3 * 32;
    });
    expect(errors.join()).toContain("没有从玩家出生点走得到的格");
  });

  it("npcs、zones、gather 图层可以没有（只有一屏的小地图）", () => {
    const raw = rawBay();
    raw["layers"] = (raw["layers"] as Obj[]).filter(
      (l) => !["npcs", "zones", "gather"].includes(l["name"] as string),
    );
    const map = convert(raw);
    expect([map.npcPlacements, map.areas, map.safeZones, map.gatherPoints]).toEqual([
      [],
      [],
      [],
      [],
    ]);
  });
});

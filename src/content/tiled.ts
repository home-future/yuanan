import { z } from "zod";
import type { MapData } from "./schema";

/**
 * Tiled 1.11 导出的 JSON（ADR 0004）。只声明转换要用的字段，其余字段允许存在。
 *
 * 约定：
 * - 图层 "collision"（tilelayer）：瓦片带自定义属性 solid=true 的格不可走，空格（gid 0）可走。
 * - 对象层 "spawns"：点对象。type 为 "player" 是玩家出生点；type 为 "monster" 是怪物刷新点，
 *   对象名是 spawnId，自定义属性 monsterId 指向怪物。位置按像素写，转换时除以瓦片尺寸得到格。
 *   isometric 地图里 Tiled 把对象坐标存成"每格 tileheight × tileheight 像素"的未投影坐标，
 *   两个轴都除以 tileheight（程序设计 §4.3）。
 * - 对象层 "npcs"（可选）：点对象，type 为 "npc"，自定义属性 npcId 指向 NPC。
 * - 对象层 "zones"（可选）：矩形对象，对象名是区域 id；type 为 "safe" 是安全区，"area" 是普通区域。
 * - 对象层 "gather"（可选）：点对象，type 为 "gather"，对象名是采集点 id，自定义属性 itemId 指向物品。
 * - 转换时校验（程序设计 §4.3）：点对象都落在可走格上，且从出生点走得到（四邻域洪水填充）；
 *   每个区域在地图内，且含有从出生点走得到的格；NPC、区域、采集点的 id 各自不重复。
 *   区域列表随转换结果一起返回（TiledConversion.areas），不放进 MapData。
 * - isometric 地图的表现层图层（ADR 0009）：
 *   "ground" 平地图块（客户端用 TilemapLayer 画）；"decals" 贴地装饰；"walls"、"props" 有高度的图块。
 *   decals / walls / props 的瓦片带字符串属性 frame，指向图集里的帧名。
 */
const property = z.object({ name: z.string(), type: z.string().optional(), value: z.unknown() });

const tiledSchema = z.object({
  orientation: z.enum(["orthogonal", "isometric"]).optional(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  tilewidth: z.number().positive(),
  tileheight: z.number().positive(),
  tilesets: z.array(
    z.object({
      firstgid: z.number().int().positive(),
      tiles: z
        .array(
          z.object({
            id: z.number().int().nonnegative(),
            properties: z.array(property).optional(),
          }),
        )
        .optional(),
    }),
  ),
  layers: z.array(
    z.object({
      name: z.string(),
      type: z.string(),
      data: z.array(z.number().int().nonnegative()).optional(),
      objects: z
        .array(
          z.object({
            name: z.string(),
            type: z.string().optional(),
            x: z.number(),
            y: z.number(),
            width: z.number().nonnegative().optional(),
            height: z.number().nonnegative().optional(),
            point: z.boolean().optional(),
            properties: z.array(property).optional(),
          }),
        )
        .optional(),
    }),
  ),
});

/**
 * zones 图层里的一个命名区域（含安全区）。只在转换结果里给出，不进 MapData：
 * 程序设计 §2.5 的 MapData 只有 safeZones。
 */
export interface TiledArea {
  id: string;
  safe: boolean;
  rect: MapData["safeZones"][number];
}

export type TiledConversion =
  { ok: true; map: MapData; areas: TiledArea[] } | { ok: false; errors: string[] };

type TiledMap = z.infer<typeof tiledSchema>;

/** 把 Tiled JSON 转成规则层的 MapData。id 取文件名。不检查引用（由 validate.ts 做）。 */
export function convertTiledMap(id: string, raw: unknown): TiledConversion {
  const parsed = tiledSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map(
        (i) => `${i.path.length > 0 ? i.path.join(".") : "(根)"}: ${i.message}`,
      ),
    };
  }
  const tiled = parsed.data;
  const errors: string[] = [];

  const solidGids = new Set<number>();
  for (const set of tiled.tilesets) {
    for (const tile of set.tiles ?? []) {
      const solid = tile.properties?.find((p) => p.name === "solid");
      if (solid?.value === true) solidGids.add(set.firstgid + tile.id);
    }
  }

  const collision = tiled.layers.find((l) => l.name === "collision" && l.type === "tilelayer");
  if (!collision?.data) {
    errors.push('缺少名为 "collision" 的图块层');
  } else if (collision.data.length !== tiled.width * tiled.height) {
    errors.push(
      `collision 图层有 ${collision.data.length} 格，应为 ${tiled.width * tiled.height}（width × height）`,
    );
  }

  const tiles: string[] = [];
  if (collision?.data && collision.data.length === tiled.width * tiled.height) {
    for (let y = 0; y < tiled.height; y++) {
      let row = "";
      for (let x = 0; x < tiled.width; x++) {
        const gid = collision.data[y * tiled.width + x] ?? 0;
        row += solidGids.has(gid) ? "#" : ".";
      }
      tiles.push(row);
    }
  }

  const spawns = tiled.layers.find((l) => l.name === "spawns" && l.type === "objectgroup");
  if (!spawns?.objects) errors.push('缺少名为 "spawns" 的对象层');

  const iso = tiled.orientation === "isometric";
  const toTile = (o: { x: number; y: number }): { x: number; y: number } => ({
    x: o.x / (iso ? tiled.tileheight : tiled.tilewidth),
    y: o.y / tiled.tileheight,
  });

  let playerSpawn: { x: number; y: number } | null = null;
  const monsterSpawns: MapData["monsterSpawns"] = [];
  for (const o of spawns?.objects ?? []) {
    if (o.type === "player") {
      if (playerSpawn) errors.push("spawns 图层里有多个 player 对象");
      playerSpawn = toTile(o);
    } else if (o.type === "monster") {
      const monsterId = o.properties?.find((p) => p.name === "monsterId")?.value;
      if (typeof monsterId !== "string") {
        errors.push(`刷新点 "${o.name}" 缺少字符串属性 monsterId`);
        continue;
      }
      monsterSpawns.push({ spawnId: o.name, monsterId, pos: toTile(o) });
    } else {
      errors.push(`spawns 图层里的对象 "${o.name}" 的 type 必须是 player 或 monster`);
    }
  }
  if (!playerSpawn) errors.push("spawns 图层里没有 type 为 player 的出生点");

  const objectLayer = (name: string): TiledObject[] =>
    tiled.layers.find((l) => l.name === name && l.type === "objectgroup")?.objects ?? [];
  const stringProp = (o: TiledObject, name: string): string | null => {
    const value = o.properties?.find((p) => p.name === name)?.value;
    return typeof value === "string" ? value : null;
  };

  const npcPlacements: MapData["npcPlacements"] = [];
  for (const o of objectLayer("npcs")) {
    const npcId = stringProp(o, "npcId");
    if (o.type !== "npc") errors.push(`npcs 图层里的对象 "${o.name}" 的 type 必须是 npc`);
    else if (npcId === null) errors.push(`NPC "${o.name}" 缺少字符串属性 npcId`);
    else npcPlacements.push({ npcId, pos: toTile(o) });
  }

  const safeZones: MapData["safeZones"] = [];
  const areas: TiledArea[] = [];
  for (const o of objectLayer("zones")) {
    if (o.type !== "safe" && o.type !== "area") {
      errors.push(`zones 图层里的对象 "${o.name}" 的 type 必须是 safe 或 area`);
      continue;
    }
    const corner = toTile(o);
    const size = toTile({ x: o.width ?? 0, y: o.height ?? 0 });
    if (size.x <= 0 || size.y <= 0) {
      errors.push(`区域 "${o.name}" 必须是有宽高的矩形`);
      continue;
    }
    const rect = { x: corner.x, y: corner.y, w: size.x, h: size.y };
    areas.push({ id: o.name, safe: o.type === "safe", rect });
    if (o.type === "safe") safeZones.push(rect);
  }

  const gatherPoints: MapData["gatherPoints"] = [];
  for (const o of objectLayer("gather")) {
    const itemId = stringProp(o, "itemId");
    if (o.type !== "gather") errors.push(`gather 图层里的对象 "${o.name}" 的 type 必须是 gather`);
    else if (itemId === null) errors.push(`采集点 "${o.name}" 缺少字符串属性 itemId`);
    else gatherPoints.push({ id: o.name, itemId, pos: toTile(o) });
  }

  if (errors.length > 0 || !playerSpawn) return { ok: false, errors };
  const map: MapData = {
    id,
    width: tiled.width,
    height: tiled.height,
    tiles,
    playerSpawn,
    monsterSpawns,
    safeZones,
    npcPlacements,
    gatherPoints,
  };
  const placementErrors = checkPlacements(map, areas);
  if (placementErrors.length > 0) return { ok: false, errors: placementErrors };
  return { ok: true, map, areas };
}

type TiledObject = NonNullable<TiledMap["layers"][number]["objects"]>[number];

/** 格 (x, y) 是否可走；越界算不可走。坐标可以带小数，取所在格。 */
export function walkable(map: MapData, x: number, y: number): boolean {
  return map.tiles[Math.floor(y)]?.[Math.floor(x)] === ".";
}

/** 从出生点出发，四邻域洪水填充能走到的格，键为 "x,y"。 */
export function reachableFromSpawn(map: MapData): Set<string> {
  const start: [number, number] = [Math.floor(map.playerSpawn.x), Math.floor(map.playerSpawn.y)];
  const seen = new Set<string>();
  if (!walkable(map, start[0], start[1])) return seen;
  seen.add(`${start[0]},${start[1]}`);
  const queue: [number, number][] = [start];
  for (let i = 0; i < queue.length; i++) {
    const [x, y] = queue[i] as [number, number];
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      const key = `${nx},${ny}`;
      if (seen.has(key) || !walkable(map, nx, ny)) continue;
      seen.add(key);
      queue.push([nx, ny]);
    }
  }
  return seen;
}

/**
 * 程序设计 §4.3 的转换校验：点对象落在可走格上，且从出生点走得到；区域在图内且可达；
 * NPC、区域、采集点各自的 id 不重复（spawnId 重复由 validate.ts 检查）。
 */
export function checkPlacements(map: MapData, areas: readonly TiledArea[] = []): string[] {
  const errors: string[] = [];
  const unique = (what: string, ids: string[]): void => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) errors.push(`${what} id "${id}" 重复`);
      seen.add(id);
    }
  };
  unique(
    "NPC",
    map.npcPlacements.map((n) => n.npcId),
  );
  unique(
    "区域",
    areas.map((a) => a.id),
  );
  unique(
    "采集点",
    map.gatherPoints.map((g) => g.id),
  );

  const at = (p: { x: number; y: number }): string => `(${p.x}, ${p.y})`;
  const points: { what: string; pos: { x: number; y: number } }[] = [
    { what: "玩家出生点 playerSpawn", pos: map.playerSpawn },
    ...map.monsterSpawns.map((s) => ({ what: `刷新点 "${s.spawnId}"`, pos: s.pos })),
    ...map.npcPlacements.map((n) => ({ what: `NPC "${n.npcId}"`, pos: n.pos })),
    ...map.gatherPoints.map((g) => ({ what: `采集点 "${g.id}"`, pos: g.pos })),
  ];
  const reachable = reachableFromSpawn(map);
  const cell = (p: { x: number; y: number }): string => `${Math.floor(p.x)},${Math.floor(p.y)}`;
  for (const { what, pos } of points) {
    if (!walkable(map, pos.x, pos.y)) errors.push(`${what} ${at(pos)} 落在不可走格上`);
    else if (!reachable.has(cell(pos))) errors.push(`${what} ${at(pos)} 从玩家出生点走不到`);
  }
  for (const area of areas) {
    const { x, y, w, h } = area.rect;
    if (x < 0 || y < 0 || x + w > map.width || y + h > map.height) {
      errors.push(`区域 "${area.id}" 超出地图范围`);
      continue;
    }
    let any = false;
    for (let ty = Math.floor(y); ty < Math.ceil(y + h) && !any; ty++) {
      for (let tx = Math.floor(x); tx < Math.ceil(x + w) && !any; tx++) {
        any = reachable.has(`${tx},${ty}`);
      }
    }
    if (!any) errors.push(`区域 "${area.id}" 里没有从玩家出生点走得到的格`);
  }
  return errors;
}

/** 给客户端的地图表现数据（程序设计 §2.6）。只从 isometric 地图产出。 */
export interface RenderMapData {
  tileW: 64;
  tileH: 32;
  /** 交给 Phaser TilemapLayer 绘制的图层名。 */
  groundLayers: string[];
  /** 有高度的格子，逐个转成 Image，和实体一起按深度排序。 */
  props: { cell: { x: number; y: number }; frame: string; layer: "walls" | "props" }[];
  decals: { cell: { x: number; y: number }; frame: string }[];
}

export type RenderConversion =
  { ok: true; render: RenderMapData } | { ok: false; errors: string[] };

/** gid -> 瓦片的 frame 属性。 */
function frameByGid(tiled: TiledMap): Map<number, string> {
  const out = new Map<number, string>();
  for (const set of tiled.tilesets) {
    for (const tile of set.tiles ?? []) {
      const frame = tile.properties?.find((p) => p.name === "frame")?.value;
      if (typeof frame === "string") out.set(set.firstgid + tile.id, frame);
    }
  }
  return out;
}

/** 把 isometric Tiled JSON 转成 RenderMapData（ADR 0009）。图块必须是 64×32。 */
export function convertTiledRender(raw: unknown): RenderConversion {
  const parsed = tiledSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: ["不是 Tiled 地图 JSON"] };
  const tiled = parsed.data;
  const errors: string[] = [];
  if (tiled.orientation !== "isometric") errors.push('地图方向必须是 "isometric"（ADR 0009）');
  if (tiled.tilewidth !== 64 || tiled.tileheight !== 32) {
    errors.push(`图块必须是 64×32，实际 ${tiled.tilewidth}×${tiled.tileheight}`);
  }
  const frames = frameByGid(tiled);
  const cells = tiled.width * tiled.height;

  const tileLayer = (name: string): number[] | null => {
    const layer = tiled.layers.find((l) => l.name === name && l.type === "tilelayer");
    if (!layer?.data) return null;
    if (layer.data.length !== cells) {
      errors.push(`${name} 图层有 ${layer.data.length} 格，应为 ${cells}（width × height）`);
      return null;
    }
    return layer.data;
  };

  if (!tileLayer("ground")) errors.push('缺少名为 "ground" 的图块层');

  const collect = (
    name: string,
    push: (cell: { x: number; y: number }, frame: string) => void,
  ): void => {
    const data = tileLayer(name);
    if (!data) return;
    data.forEach((gid, i) => {
      if (gid === 0) return;
      const cell = { x: i % tiled.width, y: Math.floor(i / tiled.width) };
      const frame = frames.get(gid);
      if (!frame) {
        errors.push(`${name} 图层 (${cell.x}, ${cell.y}) 的瓦片 ${gid} 没有 frame 属性`);
        return;
      }
      push(cell, frame);
    });
  };

  const props: RenderMapData["props"] = [];
  const decals: RenderMapData["decals"] = [];
  collect("decals", (cell, frame) => decals.push({ cell, frame }));
  collect("walls", (cell, frame) => props.push({ cell, frame, layer: "walls" }));
  collect("props", (cell, frame) => props.push({ cell, frame, layer: "props" }));

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, render: { tileW: 64, tileH: 32, groundLayers: ["ground"], props, decals } };
}

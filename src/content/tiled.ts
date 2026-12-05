import { z } from "zod";
import type { MapData } from "./schema";

/**
 * Tiled 1.11 导出的 JSON（ADR 0004）。只声明转换要用的字段，其余字段允许存在。
 *
 * 约定：
 * - 图层 "collision"（tilelayer）：瓦片带自定义属性 solid=true 的格不可走，空格（gid 0）可走。
 * - 对象层 "spawns"：点对象。type 为 "player" 是玩家出生点；type 为 "monster" 是怪物刷新点，
 *   对象名是 spawnId，自定义属性 monsterId 指向怪物。位置按像素写，转换时除以瓦片尺寸得到格。
 */
const property = z.object({ name: z.string(), type: z.string().optional(), value: z.unknown() });

const tiledSchema = z.object({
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
            properties: z.array(property).optional(),
          }),
        )
        .optional(),
    }),
  ),
});

export type TiledConversion = { ok: true; map: MapData } | { ok: false; errors: string[] };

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

  const toTile = (o: { x: number; y: number }): { x: number; y: number } => ({
    x: o.x / tiled.tilewidth,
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

  if (errors.length > 0 || !playerSpawn) return { ok: false, errors };
  return {
    ok: true,
    map: { id, width: tiled.width, height: tiled.height, tiles, playerSpawn, monsterSpawns },
  };
}

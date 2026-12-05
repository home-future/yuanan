import { z } from "zod";
import { contentId, vec2 } from "./common";

/** 矩形区域，单位为格：左上角 (x, y)，宽 w、高 h。 */
const rect = z.strictObject({
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
});

/**
 * 规则层使用的地图。由 tiled.ts 从 Tiled 导出的 JSON 转换而来；
 * tiles 用字符行表示格子（"#" 不可走，"." 可走），转换后不再变。
 */
export const mapSchema = z
  .strictObject({
    id: contentId,
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    tiles: z.array(z.string()).min(1),
    playerSpawn: vec2,
    monsterSpawns: z.array(
      z.strictObject({ spawnId: z.string().min(1), monsterId: contentId, pos: vec2 }),
    ),
    /** 安全区（程序设计 §2.5），玩家复活与存档用。 */
    safeZones: z.array(rect),
    /** 全部命名区域（含安全区），供小地图区域名与可达性检查使用。 */
    areas: z.array(z.strictObject({ id: contentId, safe: z.boolean(), rect })),
    /** NPC 的位置；npcId 指向 content/npcs/（M1-14 起做引用检查）。 */
    npcPlacements: z.array(z.strictObject({ npcId: contentId, pos: vec2 })),
    /** 采集点；itemId 指向物品（M1-11 起做引用检查）。 */
    gatherPoints: z.array(z.strictObject({ id: contentId, itemId: contentId, pos: vec2 })),
  })
  .superRefine((map, ctx) => {
    if (map.tiles.length !== map.height) {
      ctx.addIssue({
        code: "custom",
        message: `tiles 有 ${map.tiles.length} 行，height 是 ${map.height}`,
        path: ["tiles"],
      });
    }
    map.tiles.forEach((row, y) => {
      if (row.length !== map.width) {
        ctx.addIssue({
          code: "custom",
          message: `第 ${y} 行长度 ${row.length}，width 是 ${map.width}`,
          path: ["tiles", y],
        });
      }
      if (!/^[#.]*$/.test(row)) {
        ctx.addIssue({
          code: "custom",
          message: `第 ${y} 行含有 "#" 和 "." 以外的字符`,
          path: ["tiles", y],
        });
      }
    });
  });

export type MapData = z.infer<typeof mapSchema>;

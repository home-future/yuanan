import { z } from "zod";
import { contentId, vec2 } from "./common";

/**
 * 骨架阶段的最小地图格式：用字符行表示格子（"#" 不可走，"." 可走）。
 * 正式地图按 ADR 0004 改用 Tiled JSON，由 tiled.ts 转换成同一个 MapData 形状。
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

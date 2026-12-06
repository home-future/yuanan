import { z } from "zod";
import { contentId } from "./common";
import { qualitySchema } from "./item";

/**
 * 掉落表（content/loot/<id>.json，ADR 0004）。怪物用 lootTableId 引用。
 * 这里只定数据形状和引用完整性；按种子掷骰、进背包是 M1-12 的 loot.ts。
 * 约定的含义：每次击杀以 dropChance 的概率掉一件，按 weight 从 entries 里抽一项。
 */
export const lootTableSchema = z.strictObject({
  id: contentId,
  dropChance: z.number().min(0).max(1),
  entries: z.array(
    z.strictObject({
      itemId: contentId,
      quality: qualitySchema,
      weight: z.number().int().positive(),
    }),
  ),
});

export type LootTableDef = z.infer<typeof lootTableSchema>;

import { z } from "zod";
import { contentId, stringKey } from "./common";

/** 装备部位（GDD §6：武器、头、胸、腿、饰品）。 */
export const SLOTS = ["weapon", "head", "chest", "legs", "trinket"] as const;
export const slotSchema = z.enum(SLOTS);
export type Slot = z.infer<typeof slotSchema>;

/** 品质，从低到高（GDD §6：普通、精良、稀有）。 */
export const QUALITIES = ["common", "fine", "rare"] as const;
export const qualitySchema = z.enum(QUALITIES);
export type Quality = z.infer<typeof qualitySchema>;

/** 装备加成：只写有加成的属性，省略等于 0。 */
export const statBonus = z.strictObject({
  maxHp: z.number().nonnegative().optional(),
  power: z.number().nonnegative().optional(),
  armor: z.number().nonnegative().optional(),
  resist: z.number().nonnegative().optional(),
});
export type StatBonus = z.infer<typeof statBonus>;

/**
 * 装备定义（content/items/<id>.json）。物品实例只存 defId 与 quality（程序设计 §2.2、§5），
 * 属性按品质写在 qualities 里；没写的品质表示这件装备不会以该品质出现。
 */
export const itemSchema = z.strictObject({
  id: contentId,
  nameKey: stringKey,
  slot: slotSchema,
  /** 图集帧名，只给客户端（背包、装备栏、提示）。 */
  iconId: z.string().min(1),
  qualities: z
    .strictObject({
      common: statBonus.optional(),
      fine: statBonus.optional(),
      rare: statBonus.optional(),
    })
    .refine((q) => Object.keys(q).length > 0, "至少要有一个品质"),
});
export type ItemDef = z.infer<typeof itemSchema>;

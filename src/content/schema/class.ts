import { z } from "zod";
import { contentId, resourceKind, statBlock, stringKey } from "./common";

export const classSchema = z.strictObject({
  id: contentId,
  nameKey: stringKey,
  resource: z.strictObject({
    kind: resourceKind,
    max: z.number().positive(),
    startValue: z.number().nonnegative(),
    /** 每 tick 恢复多少（20 tick = 1 秒）。 */
    regenPerTick: z.number().nonnegative(),
    /** 每次受到伤害获得多少（潮卫的怒意）。省略等于 0。 */
    gainOnDamageTaken: z.number().nonnegative().optional(),
  }),
  baseStats: statBlock,
  /** 每升一级的成长。 */
  perLevel: statBlock.omit({ maxHp: true }).extend({ maxHp: z.number().nonnegative() }),
  /** 按栏位顺序排列，含 1 级基础攻击。 */
  skills: z
    .array(
      z.strictObject({
        skillId: contentId,
        unlockLevel: z.number().int().min(1).max(10),
      }),
    )
    .min(1),
  /** 被动技能（引用一个带 passive 字段的技能）。雾术师、潮猎的被动在 M1-05、M1-04 补上之前可以省略。 */
  passive: z
    .strictObject({ skillId: contentId, unlockLevel: z.number().int().min(1).max(10) })
    .optional(),
  /** 只给客户端，规则层不读（ADR 0009）。 */
  spriteId: contentId,
});
export type ClassDef = z.infer<typeof classSchema>;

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
  /** 只给客户端，规则层不读（ADR 0009）。 */
  spriteId: contentId,
});
export type ClassDef = z.infer<typeof classSchema>;

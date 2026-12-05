import { z } from "zod";
import { contentId, damageSchool, resourceKind, stringKey, ticks } from "./common";

/** 效果清单（ADR 0004）：M1-01 只含伤害、状态和打断。 */
export const effectSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("damage"),
    school: damageSchool,
    base: z.number().nonnegative(),
    powerCoef: z.number().nonnegative(),
    threatMult: z.number().positive().optional(),
  }),
  z.strictObject({
    kind: z.literal("applyStatus"),
    statusId: contentId,
    durationTicks: z.number().int().positive(),
  }),
  z.strictObject({ kind: z.literal("interrupt") }),
]);
export type Effect = z.infer<typeof effectSchema>;

export const skillSchema = z.strictObject({
  id: contentId,
  nameKey: stringKey,
  iconId: z.string().min(1),
  /** 0 = 瞬发。 */
  castTicks: ticks,
  cooldownTicks: ticks,
  triggersGcd: z.boolean(),
  cost: z.strictObject({ kind: resourceKind, amount: z.number().positive() }).nullable(),
  /** 单位：格。 */
  range: z.number().positive(),
  /** M1-01 只有 "enemy"：与施法者敌对的一方。 */
  target: z.literal("enemy"),
  movableWhileCasting: z.boolean(),
  /** 施法被移动或打断后，该技能的冷却（GDD：2 秒 = 40 tick）。 */
  interruptLockoutTicks: ticks,
  effects: z.array(effectSchema).min(1),
});
export type SkillDef = z.infer<typeof skillSchema>;

export const statusSchema = z.strictObject({
  id: contentId,
  nameKey: stringKey,
  /** 持续伤害：每 tickTicks 造成一次伤害。 */
  kind: z.literal("dot"),
  school: damageSchool,
  tickTicks: z.number().int().positive(),
  base: z.number().nonnegative(),
  powerCoef: z.number().nonnegative(),
});
export type StatusDef = z.infer<typeof statusSchema>;

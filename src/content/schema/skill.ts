import { z } from "zod";
import { contentId, damageSchool, resourceKind, stringKey, ticks } from "./common";

/** 效果清单（ADR 0004、程序设计 §2.5）。 */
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
  /** 目标怪在 holdTicks 内强制攻击施法者，施法者仇恨抬到最高（GDD §7：3 秒 = 60 tick）。 */
  z.strictObject({ kind: z.literal("taunt"), holdTicks: z.number().int().positive() }),
  /** 施法者获得资源，不超过上限。 */
  z.strictObject({
    kind: z.literal("gainResource"),
    resource: resourceKind,
    amount: z.number().positive(),
  }),
  /** 施法者受到的伤害降低 percent%，持续 durationTicks（盾挡 / 坚守）。 */
  z.strictObject({
    kind: z.literal("mitigation"),
    percent: z.number().positive().max(100),
    durationTicks: z.number().int().positive(),
  }),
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
  /** 结算时施法者获得的资源（例如潮卫的攻击生成怒意）。省略等于 null。 */
  gain: z.strictObject({ kind: resourceKind, amount: z.number().positive() }).nullable().optional(),
  /** 单位：格。0 = 自身（只用于 target 为 "self" 的技能）。 */
  range: z.number().nonnegative(),
  /** "enemy"：与施法者敌对的一方；"self"：施法者自己。 */
  target: z.enum(["enemy", "self"]),
  movableWhileCasting: z.boolean(),
  /** 施法被移动或打断后，该技能的冷却（GDD：2 秒 = 40 tick）。 */
  interruptLockoutTicks: ticks,
  /**
   * 只有被动技能有：不能主动使用，满足 trigger 时对拥有者自己结算 effects。
   * "damageTaken"：拥有者每次受到伤害时触发；cooldownTicks 是内置冷却。
   */
  passive: z.strictObject({ trigger: z.literal("damageTaken") }).optional(),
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

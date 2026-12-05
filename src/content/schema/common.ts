import { z } from "zod";

/** 内容 id：小写字母、数字和连字符，与文件名一致。 */
export const contentId = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "id 只能用小写字母、数字和连字符");

/** 文字键：指向 strings/zh-CN.json，例如 "skill.frost-bolt.name"。 */
export const stringKey = z
  .string()
  .regex(/^[a-z0-9]+(\.[a-z0-9-]+)+$/, "文字键形如 skill.frost-bolt.name");

/** 单位：格（可带小数）。 */
export const vec2 = z.strictObject({ x: z.number(), y: z.number() });

/** tick 数：非负整数。20 Hz，1 tick = 50 ms。 */
export const ticks = z.number().int().nonnegative();

export const resourceKind = z.enum(["rage", "mana", "focus"]);
export const damageSchool = z.enum(["physical", "frost", "fire"]);

/** 属性块。physical 伤害用 armor 减伤，frost / fire 用 resist 减伤。 */
export const statBlock = z.strictObject({
  maxHp: z.number().positive(),
  power: z.number().nonnegative(),
  armor: z.number().nonnegative(),
  resist: z.number().nonnegative(),
});
export type StatBlock = z.infer<typeof statBlock>;

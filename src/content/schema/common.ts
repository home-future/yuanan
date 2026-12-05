import { z } from "zod";

/** 内容 id：小写字母、数字和连字符，与文件名一致。 */
export const contentId = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "id 只能用小写字母、数字和连字符");

/** 单位：格（可带小数）。 */
export const vec2 = z.strictObject({ x: z.number(), y: z.number() });

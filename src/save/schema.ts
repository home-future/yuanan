import { z } from "zod";

/** 当前代码写出的存档版本。每次改 SaveFile 结构：加迁移文件、更新这里的 Schema、加旧版样本。 */
export const LATEST_SCHEMA_VERSION = 1;

/** 角色名最多几个字符。按 Unicode 码点计，一个汉字或一个表情都算 1 个（创建角色界面用同一条规则）。 */
export const NAME_MAX_LENGTH = 12;

/** 名字的字符数（码点数，不是 UTF-16 长度）。 */
export function nameLength(name: string): number {
  return Array.from(name).length;
}

/**
 * schemaVersion 1（M1-01 的子集）：只存角色的职业、名字、等级和经验。
 * 背包、任务、世界标记在后续工作项加入时升版本。
 */
export const saveFileSchema = z.strictObject({
  schemaVersion: z.literal(LATEST_SCHEMA_VERSION),
  savedAt: z.iso.datetime(),
  character: z.strictObject({
    classId: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    name: z
      .string()
      .min(1)
      .refine((s) => nameLength(s) <= NAME_MAX_LENGTH, {
        message: `名字最多 ${NAME_MAX_LENGTH} 个字符`,
      }),
    level: z.number().int().min(1).max(10),
    xp: z.number().int().nonnegative(),
  }),
});

export type SaveFile = z.infer<typeof saveFileSchema>;

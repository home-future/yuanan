import { z } from "zod";

/** 当前代码写出的存档版本。每次改 SaveFile 结构：加迁移文件、更新这里的 Schema、加旧版样本。 */
export const LATEST_SCHEMA_VERSION = 1;

/**
 * schemaVersion 1（M1-01 的子集）：只存角色的职业、名字、等级和经验。
 * 背包、任务、世界标记在后续工作项加入时升版本。
 */
export const saveFileSchema = z.strictObject({
  schemaVersion: z.literal(LATEST_SCHEMA_VERSION),
  savedAt: z.iso.datetime(),
  character: z.strictObject({
    classId: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    name: z.string().min(1).max(12),
    level: z.number().int().min(1).max(10),
    xp: z.number().int().nonnegative(),
  }),
});

export type SaveFile = z.infer<typeof saveFileSchema>;

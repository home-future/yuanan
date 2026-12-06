import { z } from "zod";
import { INVENTORY_SIZE } from "../sim/constants";

/** 当前代码写出的存档版本。每次改 SaveFile 结构：加迁移文件、更新这里的 Schema、加旧版样本。 */
export const LATEST_SCHEMA_VERSION = 2;

/** 角色名最多几个字符。按 Unicode 码点计，一个汉字或一个表情都算 1 个（创建角色界面用同一条规则）。 */
export const NAME_MAX_LENGTH = 12;

/** 名字的字符数（码点数，不是 UTF-16 长度）。 */
export function nameLength(name: string): number {
  return Array.from(name).length;
}

/** 内容 id 的格式（与 content/schema 一致）。存档只校验格式；在当前内容里是否存在由 fromSaveFile 处理。 */
const contentIdText = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

const itemSave = z.strictObject({
  defId: contentIdText,
  quality: z.enum(["common", "fine", "rare"]),
});

const vec2Save = z.strictObject({ x: z.number().finite(), y: z.number().finite() });

/**
 * schemaVersion 2（M1-23，程序设计 §5.2）：角色（含已装备）、背包与金币、任务进度、世界标记、位置、随机数状态。
 * 与 §5.2 的样例相比多两处可为 null：
 * - world.pos 为 null：没有记录位置（从 v1 迁移来的存档、刚创建的角色），读档时放在出生点。
 * - world.rngState 为 null：还没有随机数状态，读档时用调用方给的种子。
 */
export const saveFileSchema = z.strictObject({
  schemaVersion: z.literal(LATEST_SCHEMA_VERSION),
  savedAt: z.iso.datetime(),
  character: z.strictObject({
    classId: contentIdText,
    name: z
      .string()
      .min(1)
      .refine((s) => nameLength(s) <= NAME_MAX_LENGTH, {
        message: `名字最多 ${NAME_MAX_LENGTH} 个字符`,
      }),
    level: z.number().int().min(1).max(10),
    xp: z.number().int().nonnegative(),
    equipment: z.strictObject({
      weapon: itemSave.optional(),
      head: itemSave.optional(),
      chest: itemSave.optional(),
      legs: itemSave.optional(),
      trinket: itemSave.optional(),
    }),
  }),
  inventory: z.strictObject({
    gold: z.number().int().nonnegative(),
    /** 长度恒为 20；null 表示空格。 */
    slots: z.array(itemSave.nullable()).length(INVENTORY_SIZE),
  }),
  quests: z.strictObject({
    active: z.array(
      z.strictObject({
        questId: contentIdText,
        progress: z.strictObject({
          objectiveIndex: z.number().int().nonnegative(),
          count: z.number().int().nonnegative(),
        }),
      }),
    ),
    completed: z.array(contentIdText),
  }),
  world: z.strictObject({
    mapId: contentIdText,
    pos: vec2Save.nullable(),
    flags: z.array(z.string().min(1)),
    rngState: z.number().int().nullable(),
  }),
});

export type SaveFile = z.infer<typeof saveFileSchema>;

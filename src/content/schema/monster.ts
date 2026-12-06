import { z } from "zod";
import { contentId, statBlock, stringKey } from "./common";

export const monsterSchema = z.strictObject({
  id: contentId,
  nameKey: stringKey,
  tier: z.enum(["normal", "elite", "boss"]),
  level: z.number().int().min(1).max(10),
  stats: statBlock,
  /** 追击速度，格/秒。 */
  speedTilesPerSecond: z.number().positive(),
  /** 玩家进入这个距离（格）怪物开始追击。 */
  aggroRange: z.number().positive(),
  /** 离出生点超过这个距离（格）怪物放弃追击并回归。 */
  leashRange: z.number().positive(),
  /** 追到离目标这么近（格）就停下来。 */
  attackRange: z.number().positive(),
  skills: z
    .array(
      z.strictObject({
        skillId: contentId,
        weight: z.number().int().positive(),
        minRange: z.number().nonnegative().optional(),
      }),
    )
    .min(1),
  /** 掉落表（content/loot/<id>.json）。 */
  lootTableId: contentId,
  xpReward: z.number().int().nonnegative(),
  /** 死后多少 tick 重生。 */
  respawnTicks: z.number().int().positive(),
  /** 只给客户端，规则层不读（ADR 0009）。 */
  spriteId: contentId,
});

export type MonsterDef = z.infer<typeof monsterSchema>;

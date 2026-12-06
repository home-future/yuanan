import { z } from "zod";
import { contentId, ticks } from "./common";

/** 全局数值常量（程序设计 §4.1）。公共冷却、减伤系数、经验曲线都在这里，不写进代码。 */
export const balanceSchema = z.strictObject({
  id: contentId,
  /** 公共冷却：1.0 秒 = 20 tick。 */
  gcdTicks: z.number().int().positive(),
  /** 减伤 = 防御 / (防御 + K)。 */
  armorK: z.number().positive(),
  resistK: z.number().positive(),
  playerSpeedTilesPerSecond: z.number().positive(),
  maxLevel: z.number().int().min(1).max(10),
  /** xpToNext[level - 1] = 从 level 升到 level + 1 需要的经验；长度 = maxLevel - 1。 */
  xpToNext: z.array(z.number().int().positive()),
  /** 怪物等级每高玩家一级，经验乘数增加这么多（低则减少），结果夹在 [0, xpScaleMax]。 */
  xpLevelDiffStep: z.number().nonnegative(),
  xpScaleMax: z.number().positive(),
  playerRespawnTicks: ticks,
  /** 拾取掉落物、与 NPC 交易时，玩家与对象的最大距离（格）。 */
  interactRange: z.number().positive(),
  /** 采集点被采过之后多久可以再采（M1-15）。 */
  gatherRespawnTicks: ticks,
  /** 卖给商人的价格（金币），按品质（M1-12）。 */
  sellPrice: z.strictObject({
    common: z.number().int().nonnegative(),
    fine: z.number().int().nonnegative(),
    rare: z.number().int().nonnegative(),
  }),
});

export type Balance = z.infer<typeof balanceSchema>;

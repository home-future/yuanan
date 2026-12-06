/**
 * 升级时间估算（程序设计 §7.2 第 4、5 行）。不跑整段练级，而是：
 * 1. 每个等级 L 的"可刷怪"= 等级在 [L − below, L + above] 内、tier 在 farmTiers 里的真实怪物；
 * 2. 用打怪模拟得到 L 级职业打每种可刷怪的平均击杀 tick 与掉血；
 * 3. 每只怪的循环 = 击杀 + travelTicksBetweenMobs + restRegenTicks × 掉血比例（休息按掉多少回多少折算）；
 * 4. 经验按 xpForKill（等级差缩放）算；玩家在可刷怪之间平均分配时间；
 * 5. 刷怪只需补足 (1 − questXpShare) 的经验；任务经验按同样的效率计入时间
 *    （升级时长 = 刷怪时长 ÷ (1 − questXpShare)），单种怪的需求时长 = 刷怪时长 ÷ 可刷怪种数。
 * 这是对内容数据与 params.json 假设的一致性检查，不是玩家实际体验（程序设计 §7.2 的说明）。
 */
import type { ContentDb } from "../../src/content";
import { xpForKill } from "../../src/sim";
import type { Bot } from "./bots/types";
import { runScenario, type SimParams } from "./scenario";

export interface LevelingParams {
  /** 估算里每种可刷怪跑多少次打怪模拟。 */
  runsPerScenario: number;
  restRegenTicks: number;
  questXpShare: number;
  /** questXpShare 与内容里任务经验实际占比允许相差多少（改任务奖励时提醒同步参数）。 */
  questXpShareTolerance: number;
  farmLevelWindow: { below: number; above: number };
  farmTiers: string[];
}

export interface FarmEntry {
  monsterId: string;
  monsterLevel: number;
  xpPerKill: number;
  killTicksMean: number;
  hpLostPercentMean: number;
  cycleTicks: number;
  /** 该怪在这一级里的刷怪需求（tick）。 */
  demandTicks: number;
  /** 模拟里打不死或玩家倒下，不算进可刷怪。 */
  excluded: boolean;
}

export interface LevelEstimate {
  level: number;
  xpToNext: number;
  farm: FarmEntry[];
  /** 从 level 升到 level+1 的估算 tick（含任务经验那部分时间）；没有可刷怪时为 Infinity。 */
  ticks: number;
}

export interface ClassLeveling {
  classId: string;
  levels: LevelEstimate[];
  totalTicks: number;
}

export function estimateLeveling(
  realContent: ContentDb,
  simContent: ContentDb,
  bot: Bot,
  simParams: SimParams,
  params: LevelingParams,
): ClassLeveling {
  const { xpToNext } = realContent.balance;
  const levels: LevelEstimate[] = [];
  for (let level = 1; level <= xpToNext.length; level++) {
    const need = xpToNext[level - 1] as number;
    const candidates = Object.values(realContent.monsters)
      .filter(
        (m) =>
          params.farmTiers.includes(m.tier) &&
          m.level >= level - params.farmLevelWindow.below &&
          m.level <= level + params.farmLevelWindow.above,
      )
      .sort((a, b) => a.level - b.level || a.id.localeCompare(b.id));
    const farm: FarmEntry[] = candidates.map((m) => {
      const r = runScenario(
        simContent,
        bot,
        { ...simParams, runsPerScenario: params.runsPerScenario },
        { mapId: "landing-beach", level, monsterId: m.id },
      );
      const hpLost = 100 - r.hpLeftPercentMean;
      const excluded = r.kills < r.runs || r.playerDeaths > 0;
      const cycleTicks =
        r.killTicks.mean +
        (simParams.travelTicksBetweenMobs ?? 0) +
        (params.restRegenTicks * hpLost) / 100;
      return {
        monsterId: m.id,
        monsterLevel: m.level,
        xpPerKill: xpForKill(realContent, level, m.level, m.xpReward),
        killTicksMean: r.killTicks.mean,
        hpLostPercentMean: hpLost,
        cycleTicks,
        demandTicks: 0,
        excluded,
      };
    });
    const usable = farm.filter((f) => !f.excluded && f.xpPerKill > 0);
    let ticks = Number.POSITIVE_INFINITY;
    if (usable.length > 0) {
      const rate = usable.reduce((s, f) => s + f.xpPerKill / f.cycleTicks, 0) / usable.length;
      const mobTicks = (need * (1 - params.questXpShare)) / rate;
      for (const f of usable) f.demandTicks = mobTicks / usable.length;
      ticks = mobTicks / (1 - params.questXpShare);
    }
    levels.push({ level, xpToNext: need, farm, ticks });
  }
  return {
    classId: bot.classId,
    levels,
    totalTicks: levels.reduce((s, l) => s + l.ticks, 0),
  };
}

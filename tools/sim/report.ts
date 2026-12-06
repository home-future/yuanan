import { TICKS_PER_SECOND } from "../../src/sim";
import type { ClassLeveling } from "./leveling";
import type { ScenarioResult, SimParams } from "./scenario";

/** GDD §7：同级单怪击杀 8–12 秒。 */
export const KILL_SECONDS_MIN = 8;
export const KILL_SECONDS_MAX = 12;
export const MIN_RUNS = 200;
/** GDD §7：三职业击杀时间差距不超过 20%。 */
export const MAX_CLASS_SPREAD = 0.2;
/** 程序设计 §7.2："约"取 ±17%：1→2 为 2.5–3.5 分钟，9→10 为 10–14 分钟。 */
export const FIRST_LEVEL_MINUTES = [2.5, 3.5] as const;
export const LAST_LEVEL_MINUTES = [10, 14] as const;
/** GDD §10-4：1 到 10 级共 60–90 分钟，单种怪需求不超过 5 分钟。 */
export const TOTAL_MINUTES = [60, 90] as const;
export const MAX_SPECIES_MINUTES = 5;

export interface Assertion {
  name: string;
  ok: boolean;
  detail: string;
}

const TICKS_PER_MINUTE = TICKS_PER_SECOND * 60;
const minutes = (ticks: number): number => ticks / TICKS_PER_MINUTE;

/** 一格（职业 × 等级）的击杀时间断言。 */
export function evaluate(result: ScenarioResult, params: SimParams): Assertion[] {
  const meanSeconds = result.killTicks.mean / TICKS_PER_SECOND;
  const cell = `[${result.classId} ${result.level} 级 打 ${result.monsterId}]`;
  return [
    {
      name: `${cell} 运行次数 >= ${MIN_RUNS}`,
      ok: result.runs >= MIN_RUNS,
      detail: `${result.runs} 次`,
    },
    {
      name: `${cell} 每次都打死了第一只怪，玩家没有倒下`,
      ok: result.kills === result.runs && result.playerDeaths === 0,
      detail: `击杀 ${result.kills}/${result.runs}，玩家倒下 ${result.playerDeaths} 次（单次上限 ${params.maxTicksPerRun} tick）`,
    },
    {
      name: `${cell} 平均击杀时间在 ${KILL_SECONDS_MIN}–${KILL_SECONDS_MAX} 秒`,
      ok:
        Number.isFinite(meanSeconds) &&
        meanSeconds >= KILL_SECONDS_MIN &&
        meanSeconds <= KILL_SECONDS_MAX,
      detail: `${meanSeconds.toFixed(2)} 秒（${result.killTicks.mean.toFixed(1)} tick）`,
    },
  ];
}

/** 同一等级三职业击杀时间的 (max − min) / min。 */
export function classSpread(results: readonly ScenarioResult[]): number {
  const means = results.map((r) => r.killTicks.mean);
  const min = Math.min(...means);
  return (Math.max(...means) - min) / min;
}

export function evaluateSpread(level: number, results: readonly ScenarioResult[]): Assertion {
  const spread = classSpread(results);
  return {
    name: `[${level} 级] 三职业击杀时间 (max − min) / min <= ${MAX_CLASS_SPREAD}`,
    ok: Number.isFinite(spread) && spread <= MAX_CLASS_SPREAD,
    detail: `${spread.toFixed(3)}（${results.map((r) => `${r.classId} ${(r.killTicks.mean / TICKS_PER_SECOND).toFixed(2)} 秒`).join("，")}）`,
  };
}

/**
 * 满血连打 N 只途中倒下的比例不超过上限。没有这条，"第 N 只后血量低于阈值"
 * 可以靠中途阵亡达成，而 GDD §7 要的是"打完 3 只后需要休息"。
 */
export function evaluateChainSurvival(result: ScenarioResult, maxDeathRate: number): Assertion {
  const rate = result.chainDeaths / (result.runs || 1);
  const n = result.hpLeftAfterNKills.length;
  return {
    name: `[${result.classId} ${result.level} 级] 满血连打 ${n} 只途中倒下的比例 <= ${(maxDeathRate * 100).toFixed(0)}%`,
    ok: result.runs > 0 && rate <= maxDeathRate,
    detail: `${result.chainDeaths}/${result.runs} 次（${(rate * 100).toFixed(1)}%）`,
  };
}

/** 满血连打：第 N 只后低于休息阈值，第 N−1 只后仍高于阈值（只统计 N 只全部打完的运行）。 */
export function evaluateRest(result: ScenarioResult, thresholdPercent: number): Assertion {
  const hp = result.hpLeftAfterNKills;
  const n = hp.length;
  const last = hp[n - 1] ?? Number.NaN;
  const prev = hp[n - 2] ?? Number.NaN;
  const p10 = result.hpLeftAfterNKillsP10;
  const p90 = result.hpLeftAfterNKillsP90;
  return {
    name: `[${result.classId} ${result.level} 级] 连打第 ${n} 只后血量 <= ${thresholdPercent}%，第 ${n - 1} 只后 > ${thresholdPercent}%`,
    ok: last <= thresholdPercent && prev > thresholdPercent,
    detail: `打完 ${result.runs - result.chainDeaths}/${result.runs} 次的平均（P10–P90）：${hp
      .map(
        (v, i) =>
          `第 ${i + 1} 只后 ${v.toFixed(1)}%（${(p10[i] ?? Number.NaN).toFixed(0)}–${(p90[i] ?? Number.NaN).toFixed(0)}）`,
      )
      .join("，")}`,
  };
}

const inRange = (x: number, [lo, hi]: readonly [number, number]): boolean => x >= lo && x <= hi;

export function evaluateLeveling(lv: ClassLeveling): Assertion[] {
  const first = lv.levels[0];
  const last = lv.levels[lv.levels.length - 1];
  const firstMin = minutes(first?.ticks ?? Number.NaN);
  const lastMin = minutes(last?.ticks ?? Number.NaN);
  const totalMin = minutes(lv.totalTicks);
  const worst = lv.levels
    .flatMap((l) => l.farm.filter((f) => !f.excluded).map((f) => ({ level: l.level, f })))
    .sort((a, b) => b.f.demandTicks - a.f.demandTicks)[0];
  const worstMin = worst ? minutes(worst.f.demandTicks) : Number.NaN;
  const noFarm = lv.levels.filter((l) => !Number.isFinite(l.ticks)).map((l) => l.level);
  const c = `[${lv.classId}]`;
  return [
    {
      name: `${c} 每一级都有可刷的怪`,
      ok: noFarm.length === 0,
      detail: noFarm.length === 0 ? "是" : `没有可刷怪的等级：${noFarm.join("、")}`,
    },
    {
      name: `${c} 1→2 级 ${FIRST_LEVEL_MINUTES[0]}–${FIRST_LEVEL_MINUTES[1]} 分钟`,
      ok: inRange(firstMin, FIRST_LEVEL_MINUTES),
      detail: `${firstMin.toFixed(2)} 分钟`,
    },
    {
      name: `${c} ${last?.level ?? "?"}→${(last?.level ?? 0) + 1} 级 ${LAST_LEVEL_MINUTES[0]}–${LAST_LEVEL_MINUTES[1]} 分钟`,
      ok: inRange(lastMin, LAST_LEVEL_MINUTES),
      detail: `${lastMin.toFixed(2)} 分钟`,
    },
    {
      name: `${c} 1–10 级共 ${TOTAL_MINUTES[0]}–${TOTAL_MINUTES[1]} 分钟`,
      ok: inRange(totalMin, TOTAL_MINUTES),
      detail: `${totalMin.toFixed(1)} 分钟（${lv.levels.map((l) => minutes(l.ticks).toFixed(1)).join(" / ")}）`,
    },
    {
      name: `${c} 没有单一怪种的刷怪需求超过 ${MAX_SPECIES_MINUTES} 分钟`,
      ok: Number.isFinite(worstMin) && worstMin <= MAX_SPECIES_MINUTES,
      detail: worst
        ? `最多的是 ${worst.level} 级刷 ${worst.f.monsterId}：${worstMin.toFixed(2)} 分钟`
        : "没有可刷的怪",
    },
  ];
}

/**
 * 跨等级累计：每种怪在 1→10 级里的刷怪需求之和（分钟），从多到少。
 * 验收 4 字面写的是"累计"，上面的断言按单个等级统计；这里只输出不断言，口径待制作人决定。
 */
export function cumulativeDemandMinutes(
  lv: ClassLeveling,
): { monsterId: string; minutes: number }[] {
  const sums = new Map<string, number>();
  for (const l of lv.levels) {
    for (const f of l.farm) {
      if (f.excluded) continue;
      sums.set(f.monsterId, (sums.get(f.monsterId) ?? 0) + f.demandTicks);
    }
  }
  return [...sums.entries()]
    .map(([monsterId, ticks]) => ({ monsterId, minutes: minutes(ticks) }))
    .sort((a, b) => b.minutes - a.minutes);
}

/** params.json 里的任务经验占比和内容里算出来的比例相差不超过 tolerance。 */
export function evaluateQuestXpShare(
  paramShare: number,
  contentShare: number,
  tolerance: number,
): Assertion {
  const gap = Math.abs(paramShare - contentShare);
  return {
    name: `questXpShare 与内容里任务经验的占比相差 <= ${tolerance}`,
    ok: Number.isFinite(contentShare) && gap <= tolerance,
    detail: `参数 ${paramShare}，内容 ${contentShare.toFixed(3)}，相差 ${gap.toFixed(3)}`,
  };
}

export function formatKillTable(
  levels: readonly number[],
  classIds: readonly string[],
  cells: ReadonlyMap<string, ScenarioResult>,
): string {
  const sec = (ticks: number): string => (ticks / TICKS_PER_SECOND).toFixed(2);
  const lines = [
    `等级 | 怪物 | ${classIds.map((c) => `${c} 击杀秒（P10–P90）/ 连打后血量%（打完的平均）/ 连打途中倒下`).join(" | ")}`,
  ];
  for (const level of levels) {
    const row = classIds.map((c) => {
      const r = cells.get(`${c}:${level}`);
      if (!r) return "-";
      return `${sec(r.killTicks.mean)}（${sec(r.killTicks.p10)}–${sec(r.killTicks.p90)}）/ ${r.hpLeftAfterNKills.map((v) => v.toFixed(0)).join("→")} / ${r.chainDeaths}`;
    });
    const monsterId = cells.get(`${classIds[0]}:${level}`)?.monsterId ?? "";
    lines.push(`${level} | ${monsterId} | ${row.join(" | ")}`);
  }
  return lines.join("\n");
}

export function formatLeveling(lv: ClassLeveling): string {
  const lines = [`${lv.classId}：共 ${minutes(lv.totalTicks).toFixed(1)} 分钟`];
  for (const l of lv.levels) {
    const farm = l.farm
      .map((f) =>
        f.excluded
          ? `${f.monsterId}（打不过，未计入） ${f.xpPerKill}xp`
          : `${f.monsterId} ${f.xpPerKill}xp ${(f.killTicksMean / TICKS_PER_SECOND).toFixed(1)}秒 掉血${f.hpLostPercentMean.toFixed(0)}% 需求${minutes(f.demandTicks).toFixed(2)}分`,
      )
      .join("；");
    lines.push(`  ${l.level}→${l.level + 1}：${minutes(l.ticks).toFixed(2)} 分钟；${farm}`);
  }
  const cumulative = cumulativeDemandMinutes(lv)
    .map((c) => `${c.monsterId} ${c.minutes.toFixed(2)}分`)
    .join("；");
  lines.push(`  跨等级累计需求（只输出，不断言）：${cumulative}`);
  return lines.join("\n");
}

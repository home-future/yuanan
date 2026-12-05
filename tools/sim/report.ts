import { TICKS_PER_SECOND } from "../../src/sim";
import type { ScenarioResult, SimParams } from "./scenario";

/** GDD §7：同级单怪击杀 8–12 秒。 */
export const KILL_SECONDS_MIN = 8;
export const KILL_SECONDS_MAX = 12;
export const MIN_RUNS = 200;

export interface Assertion {
  name: string;
  ok: boolean;
  detail: string;
}

export function evaluate(result: ScenarioResult, params: SimParams): Assertion[] {
  const meanSeconds = result.killTicks.mean / TICKS_PER_SECOND;
  return [
    {
      name: `运行次数 >= ${MIN_RUNS}`,
      ok: result.runs >= MIN_RUNS,
      detail: `${result.runs} 次`,
    },
    {
      name: "每次都打死了怪，玩家没有倒下",
      ok: result.kills === result.runs && result.playerDeaths === 0,
      detail: `击杀 ${result.kills}/${result.runs}，玩家倒下 ${result.playerDeaths} 次（单次上限 ${params.maxTicksPerRun} tick）`,
    },
    {
      name: `平均击杀时间在 ${KILL_SECONDS_MIN}–${KILL_SECONDS_MAX} 秒`,
      ok: meanSeconds >= KILL_SECONDS_MIN && meanSeconds <= KILL_SECONDS_MAX,
      detail: `${meanSeconds.toFixed(2)} 秒（${result.killTicks.mean.toFixed(1)} tick）`,
    },
  ];
}

export function formatReport(
  result: ScenarioResult,
  params: SimParams,
  assertions: Assertion[],
): string {
  const sec = (ticks: number): string => (ticks / TICKS_PER_SECOND).toFixed(2);
  const lines = [
    "数值模拟（tools/sim）",
    `参数：${JSON.stringify(params)}`,
    "",
    `场景：${result.classId} ${result.level} 级 打 同级 ${result.monsterId}，${result.runs} 次`,
    `击杀时间（秒）：平均 ${sec(result.killTicks.mean)}，P10 ${sec(result.killTicks.p10)}，P90 ${sec(result.killTicks.p90)}，最短 ${sec(result.killTicks.min)}，最长 ${sec(result.killTicks.max)}`,
    `打完后玩家平均剩余血量：${result.hpLeftPercentMean.toFixed(1)}%`,
    "",
    "断言：",
    ...assertions.map((a) => `  ${a.ok ? "通过" : "失败"}  ${a.name}：${a.detail}`),
  ];
  return lines.join("\n");
}

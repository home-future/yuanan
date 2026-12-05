import type { ContentDb } from "../../src/content";
import { createNewGame, createRng, distance, nextFloat, step, type Command } from "../../src/sim";
import type { Bot } from "./bots/types";

export interface SimParams {
  /** 每个场景跑多少次，至少 200（ADR 0006）。 */
  runsPerScenario: number;
  firstSeed: number;
  /** 机器人每次空闲后，随机多等 0 到这么多 tick 再出手，模拟人的反应时间。 */
  reactionJitterTicks: number;
  /** 玩家起点在出生点附近随机偏移的最大距离（格）。 */
  startOffsetTiles: number;
  maxTicksPerRun: number;
}

export interface RunResult {
  seed: number;
  /** 从第一次出手到怪物死亡的 tick 数；没打死则为 null。 */
  killTicks: number | null;
  playerDied: boolean;
  hpLeftPercent: number;
}

export interface ScenarioResult {
  classId: string;
  level: number;
  monsterId: string;
  runs: number;
  kills: number;
  playerDeaths: number;
  killTicks: { mean: number; p10: number; p90: number; min: number; max: number };
  hpLeftPercentMean: number;
}

const GOLDEN = 0x9e3779b9;
/** 起点离怪的最大距离（格）：比技能射程 8 留一点余量。 */
const START_MAX_DISTANCE = 7.6;

/** 一次模拟：机器人打地图上的第一只怪。 */
export function runOne(
  content: ContentDb,
  bot: Bot,
  params: SimParams,
  scenario: { mapId: string; level: number },
  seed: number,
): RunResult {
  const state = createNewGame(content, {
    mapId: scenario.mapId,
    classId: bot.classId,
    name: "sim",
    seed,
    level: scenario.level,
  });
  const map = content.getMap(scenario.mapId);
  // 机器人的反应时间和起点偏移用独立的随机数，不动 state.rng
  const jitter = createRng(seed ^ GOLDEN);
  const monsterPos = state.monsters[0]?.pos;
  // 起点在出生点附近随机偏移，但要留在技能射程以内（雾术师不会为了够到怪而走位）
  for (let attempt = 0; attempt < 20; attempt++) {
    const ox = (nextFloat(jitter) * 2 - 1) * params.startOffsetTiles;
    const oy = (nextFloat(jitter) * 2 - 1) * params.startOffsetTiles;
    const start = { x: state.player.pos.x + ox, y: state.player.pos.y + oy };
    const walkable = map.tiles[Math.floor(start.y)]?.[Math.floor(start.x)] === ".";
    const inRange = monsterPos ? distance(start, monsterPos) <= START_MAX_DISTANCE : true;
    if (walkable && inRange) {
      state.player.pos = start;
      break;
    }
  }

  const monster = state.monsters[0];
  if (!monster) throw new Error(`地图 ${scenario.mapId} 没有刷新点`);

  let waitLeft: number | null = null;
  let firstCastTick: number | null = null;
  let killTicks: number | null = null;

  for (let i = 0; i < params.maxTicksPerRun; i++) {
    const commands: Command[] = [];
    const player = state.player;
    if (!player.cast && state.tick >= player.gcdUntil && !player.dead) {
      if (waitLeft === null) {
        waitLeft = Math.floor(nextFloat(jitter) * (params.reactionJitterTicks + 1));
      }
      if (waitLeft > 0) {
        waitLeft -= 1;
      } else {
        const decided = bot.decide(state, content);
        if (decided.some((c) => c.type === "useSkill")) {
          firstCastTick ??= state.tick;
          waitLeft = null;
        }
        commands.push(...decided);
      }
    }
    step(state, commands, content);
    if (monster.dead) {
      killTicks = state.tick - (firstCastTick ?? state.tick);
      break;
    }
    if (state.player.dead) break;
  }

  return {
    seed,
    killTicks,
    playerDied: state.player.dead,
    hpLeftPercent: (state.player.hp / state.player.maxHp) * 100,
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[index] as number;
}

export function runScenario(
  content: ContentDb,
  bot: Bot,
  params: SimParams,
  scenario: { mapId: string; level: number },
): ScenarioResult {
  const results: RunResult[] = [];
  for (let i = 0; i < params.runsPerScenario; i++) {
    results.push(runOne(content, bot, params, scenario, params.firstSeed + i));
  }
  const times = results
    .map((r) => r.killTicks)
    .filter((t): t is number => t !== null)
    .sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / (times.length || 1);
  const monsterId = content.getMap(scenario.mapId).monsterSpawns[0]?.monsterId ?? "";
  return {
    classId: bot.classId,
    level: scenario.level,
    monsterId,
    runs: results.length,
    kills: times.length,
    playerDeaths: results.filter((r) => r.playerDied).length,
    killTicks: {
      mean: times.length > 0 ? mean : Number.NaN,
      p10: percentile(times, 0.1),
      p90: percentile(times, 0.9),
      min: times[0] ?? Number.NaN,
      max: times[times.length - 1] ?? Number.NaN,
    },
    hpLeftPercentMean:
      results.reduce((sum, r) => sum + r.hpLeftPercent, 0) / (results.length || 1),
  };
}

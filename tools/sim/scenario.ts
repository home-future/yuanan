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
  /** 一次模拟（含连打的全部怪）最多跑这么多 tick。 */
  maxTicksPerRun: number;
  /** 连打时两只怪之间的平均移动 tick（程序设计 §7.1）：下一只怪在这么多 tick 后出现。 */
  travelTicksBetweenMobs?: number;
}

export interface Scenario {
  mapId: string;
  level: number;
  /** 把地图上第一只怪换成这个怪物定义；不填就用地图上原来的怪。 */
  monsterId?: string;
  /** 满血开始连打几只，中间不休息，默认 1。 */
  fights?: number;
}

export interface RunResult {
  seed: number;
  /** 第一只怪：从第一次出手到怪物死亡的 tick 数；没打死则为 null。 */
  killTicks: number | null;
  /** 第一只怪打完前玩家倒下。 */
  playerDied: boolean;
  /** 第一只怪打完时的剩余血量百分比。 */
  hpLeftPercent: number;
  /** 连打时每只怪的击杀 tick（只含打死的）。 */
  killTicksEach: number[];
  /** 连打时打完第 1..N 只后的剩余血量百分比（只含打完的；中途倒下时比 N 短）。 */
  hpLeftPercentEach: number[];
  /** 连打的 N 只全部打完，玩家没有倒下。 */
  chainCompleted: boolean;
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
  /** 连打 N 只没打完就倒下的次数。 */
  chainDeaths: number;
  /**
   * 连续击杀 1..N 只后的平均剩余血量百分比（程序设计 §7.1 的 hpLeftAfterNKills）。
   * 只统计 N 只全部打完的运行：中途倒下不算"打完要休息"，单独记在 chainDeaths。
   */
  hpLeftAfterNKills: number[];
  /** 同上，打完第 1..N 只后剩余血量的 P10 / P90。 */
  hpLeftAfterNKillsP10: number[];
  hpLeftAfterNKillsP90: number[];
}

const GOLDEN = 0x9e3779b9;
/** 起点离怪的最大距离（格）：比技能射程 8 留一点余量。 */
const START_MAX_DISTANCE = 7.6;
/** 起点四角离墙至少这么远（格），比玩家碰撞盒的半边长大一点。 */
const START_CLEARANCE = 0.5;

/** 碰撞盒（半边长 START_CLEARANCE）在 pos 处四角都不压墙。 */
function boxClear(tiles: readonly string[], pos: { x: number; y: number }): boolean {
  return [-START_CLEARANCE, START_CLEARANCE].every((dy) =>
    [-START_CLEARANCE, START_CLEARANCE].every(
      (dx) => tiles[Math.floor(pos.y + dy)]?.[Math.floor(pos.x + dx)] === ".",
    ),
  );
}

/** 从 from 直线走到 to，每 0.1 格检查一次碰撞盒不压墙（终点也查）。 */
function pathClear(
  tiles: readonly string[],
  from: { x: number; y: number },
  to: { x: number; y: number },
): boolean {
  const steps = Math.max(1, Math.ceil(distance(from, to) / 0.1));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (!boxClear(tiles, { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })) {
      return false;
    }
  }
  return true;
}

/** 一次模拟：机器人打地图上的第一只怪；fights > 1 时怪死后过 travelTicksBetweenMobs 再出现一只，接着打。 */
export function runOne(
  content: ContentDb,
  bot: Bot,
  params: SimParams,
  scenario: Scenario,
  seed: number,
): RunResult {
  const fights = scenario.fights ?? 1;
  const state = createNewGame(content, {
    mapId: scenario.mapId,
    classId: bot.classId,
    name: "sim",
    seed,
    level: scenario.level,
  });
  const map = content.getMap(scenario.mapId);
  const monster = state.monsters[0];
  if (!monster) throw new Error(`地图 ${scenario.mapId} 没有刷新点`);
  if (scenario.monsterId) {
    const def = content.getMonster(scenario.monsterId);
    monster.defId = def.id;
    monster.hp = def.stats.maxHp;
    monster.maxHp = def.stats.maxHp;
  }
  // 机器人的反应时间和起点偏移用独立的随机数，不动 state.rng
  const jitter = createRng(seed ^ GOLDEN);
  // 起点在出生点附近随机偏移，但要留在技能射程以内（远程职业不会为了够到怪而走位）
  for (let attempt = 0; attempt < 20; attempt++) {
    const ox = (nextFloat(jitter) * 2 - 1) * params.startOffsetTiles;
    const oy = (nextFloat(jitter) * 2 - 1) * params.startOffsetTiles;
    let start = { x: state.player.pos.x + ox, y: state.player.pos.y + oy };
    if (bot.openingRangeTiles !== undefined) {
      const d = distance(start, monster.pos);
      if (d === 0) continue;
      const k = bot.openingRangeTiles / d;
      start = {
        x: monster.pos.x + (start.x - monster.pos.x) * k,
        y: monster.pos.y + (start.y - monster.pos.y) * k,
      };
    }
    // 玩家的碰撞盒不能压到墙，否则一步也走不动（近战职业要走到怪身边）；
    // 怪走直线过来，路上也不能被墙挡住，否则远程职业站在墙后白打（怪没有寻路）
    const walkable = pathClear(map.tiles, monster.pos, start);
    const inRange = distance(start, monster.pos) <= START_MAX_DISTANCE;
    if (walkable && inRange) {
      state.player.pos = start;
      break;
    }
  }

  let waitLeft: number | null = null;
  let firstCastTick: number | null = null;
  const killTicksEach: number[] = [];
  const hpLeftPercentEach: number[] = [];
  const hpPercent = (): number => (state.player.hp / state.player.maxHp) * 100;

  for (let i = 0; i < params.maxTicksPerRun; i++) {
    const commands: Command[] = [];
    const player = state.player;
    if (!monster.dead && !player.cast && state.tick >= player.gcdUntil && !player.dead) {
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
    const wasDead = monster.dead;
    step(state, commands, content);
    if (monster.dead && !wasDead) {
      killTicksEach.push(state.tick - (firstCastTick ?? state.tick));
      hpLeftPercentEach.push(hpPercent());
      if (killTicksEach.length >= fights) break;
      // 下一只怪：走过去要 travelTicksBetweenMobs，期间玩家不回血（资源照常恢复）
      monster.respawnAt = state.tick + (params.travelTicksBetweenMobs ?? 0);
      if (state.player.moveDir) state.player.moveDir = null;
      firstCastTick = null;
      waitLeft = null;
    }
    if (state.player.dead) break;
  }
  const firstKilled = killTicksEach.length > 0;
  return {
    seed,
    killTicks: firstKilled ? (killTicksEach[0] as number) : null,
    playerDied: !firstKilled && state.player.dead,
    hpLeftPercent: firstKilled ? (hpLeftPercentEach[0] as number) : hpPercent(),
    killTicksEach,
    hpLeftPercentEach,
    chainCompleted: killTicksEach.length >= fights,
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
  scenario: Scenario,
): ScenarioResult {
  const fights = scenario.fights ?? 1;
  const results: RunResult[] = [];
  for (let i = 0; i < params.runsPerScenario; i++) {
    results.push(runOne(content, bot, params, scenario, params.firstSeed + i));
  }
  const times = results
    .map((r) => r.killTicks)
    .filter((t): t is number => t !== null)
    .sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / (times.length || 1);
  const monsterId =
    scenario.monsterId ?? content.getMap(scenario.mapId).monsterSpawns[0]?.monsterId ?? "";
  const completed = results.filter((r) => r.chainCompleted);
  const hpLeftAfterNKills: number[] = [];
  const hpLeftAfterNKillsP10: number[] = [];
  const hpLeftAfterNKillsP90: number[] = [];
  for (let k = 0; k < fights; k++) {
    const values = completed.map((r) => r.hpLeftPercentEach[k] as number).sort((a, b) => a - b);
    hpLeftAfterNKills.push(
      values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : Number.NaN,
    );
    hpLeftAfterNKillsP10.push(percentile(values, 0.1));
    hpLeftAfterNKillsP90.push(percentile(values, 0.9));
  }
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
    hpLeftPercentMean: results.reduce((sum, r) => sum + r.hpLeftPercent, 0) / (results.length || 1),
    chainDeaths: results.length - completed.length,
    hpLeftAfterNKills,
    hpLeftAfterNKillsP10,
    hpLeftAfterNKillsP90,
  };
}

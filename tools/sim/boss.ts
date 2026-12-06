/**
 * 首领战模拟（M1-09，程序设计 §7.3）：一个潮卫（玩家，走 Command）加一个输出职业（盟友，state.allies）打「锈锚」，
 * 统计首领的攻击有多少落在潮卫身上、首领有多少时间以潮卫为目标。
 * 盟友不受指令控制，所以这里在每个 tick 的 step 之前替它走与玩家相同的 checkUseSkill / beginSkill 校验路径。
 */
import { bossDefeatedFlag, type ContentDb } from "../../src/content";
import {
  createNewGame,
  createRng,
  currentTargetId,
  emptyInventory,
  distance,
  nextFloat,
  playerStats,
  step,
  type Command,
  type GameState,
  type MonsterState,
  type PlayerState,
  type SimEvent,
  type Vec2,
} from "../../src/sim";
import { lineClear } from "../../src/sim/geometry";
import { beginSkill, checkUseSkill } from "../../src/sim/systems/casting";
import type { Assertion } from "./report";

export interface BossSimParams {
  runsPerScenario: number;
  firstSeed: number;
  maxTicksPerRun: number;
  /** 输出职业等潮卫先打这么多 tick 再出手（开怪）。 */
  dpsOpenerTicks: number;
  /** 每次能出手时随机多等 0 到这么多 tick，模拟人的反应时间。 */
  reactionJitterTicks: number;
  /** 首领的攻击落在潮卫身上的比例至少这么多，算"多数时间在打潮卫"。 */
  minTankShare: number;
}

export interface BossScenario {
  mapId: string;
  bossId: string;
  level: number;
  dpsClassId: string;
}

export interface BossRunResult {
  seed: number;
  killed: boolean;
  killTicks: number | null;
  tankDied: boolean;
  dpsDied: boolean;
  /** 首领技能命中潮卫 / 命中输出的次数。 */
  hitsOnTank: number;
  hitsOnDps: number;
  /** 首领在战斗中、以潮卫为目标的 tick 数 / 在战斗中的 tick 数。 */
  ticksOnTank: number;
  ticksInFight: number;
  defeatedFlag: boolean;
}

export interface BossScenarioResult {
  scenario: BossScenario;
  runs: number;
  kills: number;
  deaths: number;
  flags: number;
  tankHitShare: number;
  tankTimeShare: number;
  minRunTankHitShare: number;
  killSecondsMean: number;
}

const GOLDEN = 0x9e3779b9;

function makeAlly(state: GameState, content: ContentDb, classId: string, level: number, pos: Vec2) {
  const cls = content.getClass(classId);
  const stats = playerStats(content, classId, level);
  const ally: PlayerState = {
    id: state.nextEntityId++,
    pos: { x: pos.x, y: pos.y },
    facing: { x: 1, y: 0 },
    hp: stats.maxHp,
    maxHp: stats.maxHp,
    resource: { kind: cls.resource.kind, value: cls.resource.startValue, max: cls.resource.max },
    cast: null,
    gcdUntil: 0,
    cooldowns: {},
    statuses: [],
    mitigations: [],
    dead: false,
    respawnAt: null,
    classId,
    name: "输出",
    level,
    xp: 0,
    equipment: {},
    inventory: emptyInventory(),
    gold: 0,
    targetId: null,
    moveDir: null,
  };
  state.allies = [...(state.allies ?? []), ally];
  return ally;
}

/** 在首领周围找一个可走、视线通畅、离首领 dist 格的位置。 */
function spotNear(content: ContentDb, mapId: string, center: Vec2, dist: number, phase: number) {
  const map = content.getMap(mapId);
  for (let i = 0; i < 32; i++) {
    const a = phase + (i / 32) * Math.PI * 2;
    const pos = { x: center.x + dist * Math.cos(a), y: center.y + dist * Math.sin(a) };
    if (map.tiles[Math.floor(pos.y)]?.[Math.floor(pos.x)] !== ".") continue;
    if (!lineClear(map, pos, center)) continue;
    return pos;
  }
  throw new Error(`首领附近 ${dist} 格找不到站位`);
}

function canUse(state: GameState, content: ContentDb, c: PlayerState, skillId: string): boolean {
  const entry = content.getClass(c.classId).skills.find((s) => s.skillId === skillId);
  if (!entry || entry.unlockLevel > c.level) return false;
  if (state.tick < (c.cooldowns[skillId] ?? 0)) return false;
  const cost = content.getSkill(skillId).cost;
  return !cost || (c.resource?.value ?? 0) >= cost.amount;
}

/**
 * 潮卫打法（优先级列表）：贴近首领；首领读条时盾击打断；首领目标不是自己时嘲讽；
 * 血量低于一半时坚守；怒意够时碎浪；否则潮击。
 */
export function wardenBossDecide(
  state: GameState,
  content: ContentDb,
  boss: MonsterState,
): Command[] {
  const p = state.player;
  if (p.dead || boss.dead) return [];
  const commands: Command[] = [];
  const dist = distance(p.pos, boss.pos);
  if (dist > 1.7) {
    const len = dist || 1;
    commands.push({
      type: "move",
      dir: { x: (boss.pos.x - p.pos.x) / len, y: (boss.pos.y - p.pos.y) / len },
    });
    return commands;
  }
  if (p.moveDir) commands.push({ type: "move", dir: null });
  if (p.cast || state.tick < p.gcdUntil) {
    if (!p.cast && canUse(state, content, p, "hold-fast") && p.hp < p.maxHp * 0.5) {
      commands.push({ type: "useSkill", skillId: "hold-fast" });
    }
    return commands;
  }
  const use = (skillId: string): Command[] => [
    ...commands,
    { type: "useSkill", skillId, targetId: boss.id },
  ];
  if (boss.cast && canUse(state, content, p, "shield-bash")) return use("shield-bash");
  if (currentTargetId(state, boss) !== p.id && canUse(state, content, p, "taunt"))
    return use("taunt");
  if (p.hp < p.maxHp * 0.5 && canUse(state, content, p, "hold-fast")) return use("hold-fast");
  if ((p.resource?.value ?? 0) >= 45 && canUse(state, content, p, "breaking-wave"))
    return use("breaking-wave");
  return use("tide-strike");
}

/** 输出职业打法：站桩，按职业的技能优先级出手（雾术师：火种 > 霜矢 > 雾弹；潮猎：多重射击 > 稳射 > 快射）。 */
const DPS_PRIORITY: Record<string, string[]> = {
  "mist-mage": ["kindle", "frost-bolt", "mist-bolt"],
  "tide-hunter": ["multi-shot", "steady-shot", "quick-shot"],
};

function dpsAct(
  state: GameState,
  content: ContentDb,
  ally: PlayerState,
  boss: MonsterState,
  events: SimEvent[],
): boolean {
  if (ally.dead || ally.cast || boss.dead || state.tick < ally.gcdUntil) return false;
  const priority = DPS_PRIORITY[ally.classId];
  if (!priority) throw new Error(`没有 ${ally.classId} 的输出打法`);
  for (const skillId of priority) {
    if (
      skillId === "kindle" &&
      boss.statuses.some((s) => s.defId === "kindled" && s.sourceId === ally.id)
    )
      continue;
    if (!canUse(state, content, ally, skillId)) continue;
    if (checkUseSkill(state, content, ally, skillId, boss.id) !== null) continue;
    ally.targetId = boss.id;
    beginSkill(state, content, ally, skillId, boss.id, events);
    return true;
  }
  return false;
}

export function runBossOne(
  content: ContentDb,
  params: BossSimParams,
  scenario: BossScenario,
  seed: number,
): BossRunResult {
  const state = createNewGame(content, {
    mapId: scenario.mapId,
    classId: "tide-warden",
    name: "潮卫",
    seed,
    level: scenario.level,
  });
  const boss = state.monsters.find((m) => m.defId === scenario.bossId);
  if (!boss) throw new Error(`地图 ${scenario.mapId} 上没有 ${scenario.bossId}`);
  // 只留首领，其余怪标成已死、不重生
  for (const m of state.monsters) {
    if (m === boss) continue;
    m.dead = true;
    m.respawnAt = 1e9;
  }
  const jitter = createRng(seed ^ GOLDEN);
  state.player.pos = spotNear(content, scenario.mapId, boss.pos, 1.3, nextFloat(jitter) * 6.28);
  const ally = makeAlly(
    state,
    content,
    scenario.dpsClassId,
    scenario.level,
    spotNear(content, scenario.mapId, boss.pos, 6, nextFloat(jitter) * 6.28),
  );
  const bossSkills = new Set(content.getMonster(boss.defId).skills.map((s) => s.skillId));

  let tankWait = 0;
  let dpsWait = 0;
  const result: BossRunResult = {
    seed,
    killed: false,
    killTicks: null,
    tankDied: false,
    dpsDied: false,
    hitsOnTank: 0,
    hitsOnDps: 0,
    ticksOnTank: 0,
    ticksInFight: 0,
    defeatedFlag: false,
  };

  for (let i = 0; i < params.maxTicksPerRun; i++) {
    const events: SimEvent[] = [];
    let commands: Command[] = [];
    if (tankWait > 0) tankWait -= 1;
    else {
      commands = wardenBossDecide(state, content, boss);
      if (commands.some((c) => c.type === "useSkill"))
        tankWait = Math.floor(nextFloat(jitter) * (params.reactionJitterTicks + 1));
    }
    if (state.tick >= params.dpsOpenerTicks) {
      if (dpsWait > 0) dpsWait -= 1;
      else if (dpsAct(state, content, ally, boss, events))
        dpsWait = Math.floor(nextFloat(jitter) * (params.reactionJitterTicks + 1));
    }
    events.push(...step(state, commands, content));

    for (const e of events) {
      if (e.type !== "damage" || e.sourceId !== boss.id || !e.skillId || !bossSkills.has(e.skillId))
        continue;
      if (e.targetId === state.player.id) result.hitsOnTank += 1;
      else if (e.targetId === ally.id) result.hitsOnDps += 1;
    }
    if (!boss.dead && (boss.ai === "fight" || boss.ai === "chase")) {
      result.ticksInFight += 1;
      if (currentTargetId(state, boss) === state.player.id) result.ticksOnTank += 1;
    }
    if (boss.dead) {
      result.killed = true;
      result.killTicks = state.tick;
      break;
    }
    if (state.player.dead || ally.dead) break;
  }
  result.tankDied = state.player.dead;
  result.dpsDied = ally.dead;
  result.defeatedFlag = state.world.flags.includes(bossDefeatedFlag(boss.defId));
  return result;
}

export function runBossScenario(
  content: ContentDb,
  params: BossSimParams,
  scenario: BossScenario,
): BossScenarioResult {
  const runs: BossRunResult[] = [];
  for (let i = 0; i < params.runsPerScenario; i++) {
    runs.push(runBossOne(content, params, scenario, params.firstSeed + i));
  }
  const sum = (f: (r: BossRunResult) => number) => runs.reduce((a, r) => a + f(r), 0);
  const hits = sum((r) => r.hitsOnTank + r.hitsOnDps);
  const killed = runs.filter((r) => r.killTicks !== null);
  return {
    scenario,
    runs: runs.length,
    kills: killed.length,
    deaths: runs.filter((r) => r.tankDied || r.dpsDied).length,
    flags: runs.filter((r) => r.defeatedFlag).length,
    tankHitShare: hits === 0 ? 0 : sum((r) => r.hitsOnTank) / hits,
    tankTimeShare: sum((r) => r.ticksOnTank) / (sum((r) => r.ticksInFight) || 1),
    minRunTankHitShare: Math.min(
      ...runs.map((r) => r.hitsOnTank / (r.hitsOnTank + r.hitsOnDps || 1)),
    ),
    killSecondsMean: sum((r) => r.killTicks ?? 0) / (killed.length || 1) / 20,
  };
}

export function evaluateBoss(result: BossScenarioResult, params: BossSimParams): Assertion[] {
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const min = params.minTankShare;
  return [
    {
      name: "首领战运行次数 >= 200",
      ok: result.runs >= 200,
      detail: `${result.runs} 次`,
    },
    {
      name: "潮卫 + 输出每次都打死首领，没有人倒下，并写入首领标记",
      ok: result.kills === result.runs && result.deaths === 0 && result.flags === result.runs,
      detail: `击杀 ${result.kills}/${result.runs}，有人倒下 ${result.deaths} 次，写入标记 ${result.flags} 次，平均 ${result.killSecondsMean.toFixed(1)} 秒`,
    },
    {
      name: `首领的攻击至少 ${pct(min)} 落在潮卫身上`,
      ok: result.tankHitShare >= min,
      detail: `${pct(result.tankHitShare)}（单次最低 ${pct(result.minRunTankHitShare)}）`,
    },
    {
      name: `首领在战斗中至少 ${pct(min)} 的时间以潮卫为目标`,
      ok: result.tankTimeShare >= min,
      detail: pct(result.tankTimeShare),
    },
  ];
}

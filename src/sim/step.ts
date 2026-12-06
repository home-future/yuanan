import { bossDefeatedFlag, inSafeZone, type ContentDb } from "../content";
import { PLAYER_ID } from "./constants";
import { playerStats } from "./stats";
import { createRng } from "./rng";
import { aiSystem } from "./systems/ai";
import { castingSystem } from "./systems/casting";
import { commandsSystem } from "./systems/commands";
import { deathSystem } from "./systems/deaths";
import { emptyInventory, spawnGatherPoints } from "./systems/loot";
import { moveSystem } from "./systems/movement";
import { dialogueSystem, spawnNpcs } from "./systems/npcs";
import { questSystem } from "./systems/quests";
import { resourceSystem } from "./systems/resources";
import { spawnSystem } from "./systems/spawn";
import { statusSystem } from "./systems/status";
import { trapSystem } from "./systems/traps";
import type { Command, GameState, MonsterState, SimEvent } from "./types";

export interface NewGameParams {
  mapId: string;
  classId: string;
  name: string;
  seed: number;
  /** 默认 1。垂直切片固定从 4 级开始。 */
  level?: number;
  /** 当前等级内已有的经验，默认 0。 */
  xp?: number;
  /** 世界标记（读档时传入）。已击杀的首领（boss.<id>.defeated）不再生成。 */
  worldFlags?: readonly string[];
}

export function createNewGame(content: ContentDb, params: NewGameParams): GameState {
  const map = content.getMap(params.mapId);
  const cls = content.getClass(params.classId);
  const level = params.level ?? 1;
  if (!Number.isInteger(level) || level < 1 || level > content.balance.maxLevel) {
    throw new Error(`等级超出范围：${level}`);
  }
  const stats = playerStats(content, cls.id, level);
  let nextEntityId = PLAYER_ID + 1;
  const flags = [...new Set(params.worldFlags ?? [])];

  const spawns = map.monsterSpawns.filter(
    (spawn) => !flags.includes(bossDefeatedFlag(spawn.monsterId)),
  );
  const monsters: MonsterState[] = spawns.map((spawn) => {
    const def = content.getMonster(spawn.monsterId);
    return {
      id: nextEntityId++,
      defId: def.id,
      spawnId: spawn.spawnId,
      pos: { x: spawn.pos.x, y: spawn.pos.y },
      home: { x: spawn.pos.x, y: spawn.pos.y },
      facing: { x: 0, y: 1 },
      hp: def.stats.maxHp,
      maxHp: def.stats.maxHp,
      resource: null,
      cast: null,
      gcdUntil: 0,
      cooldowns: {},
      statuses: [],
      mitigations: [],
      dead: false,
      respawnAt: null,
      ai: "idle",
      threat: [],
      forcedTargetId: null,
      forcedTargetUntil: 0,
    };
  });

  // NPC 的 EntityId 跟在怪物之后（M1-14），怪物的 id 和以前一样从 2 开始
  const npcs = spawnNpcs(content, map.id, nextEntityId);
  nextEntityId += npcs.length;
  // 采集点跟在 NPC 之后（M1-15）
  const gatherPoints = spawnGatherPoints(content, map.id, nextEntityId);
  nextEntityId += gatherPoints.length;

  return {
    tick: 0,
    rng: createRng(params.seed),
    nextEntityId,
    mapId: map.id,
    player: {
      id: PLAYER_ID,
      pos: { x: map.playerSpawn.x, y: map.playerSpawn.y },
      facing: { x: 0, y: 1 },
      hp: stats.maxHp,
      maxHp: stats.maxHp,
      resource: {
        kind: cls.resource.kind,
        value: cls.resource.startValue,
        max: cls.resource.max,
      },
      cast: null,
      gcdUntil: 0,
      cooldowns: {},
      statuses: [],
      mitigations: [],
      dead: false,
      respawnAt: null,
      classId: cls.id,
      name: params.name,
      level,
      xp: params.xp ?? 0,
      equipment: {},
      inventory: emptyInventory(),
      gold: 0,
      targetId: null,
      moveDir: null,
    },
    monsters,
    npcs,
    groundObjects: [],
    gatherPoints,
    escorts: [],
    quests: { active: [], completed: [] },
    world: { flags },
  };
}

/** 不在战斗中且玩家存活（程序设计 §2.4）。战斗中指有怪物正在追击或攻击玩家。 */
export function canSave(state: GameState): boolean {
  if (state.player.dead) return false;
  return !state.monsters.some((m) => !m.dead && (m.ai === "chase" || m.ai === "fight"));
}

/** 玩家这个 tick 从安全区外走进安全区：请求存档（ADR 0003 的"进入安全区"，M1-23）。 */
function enteredSafeZone(
  state: GameState,
  content: ContentDb,
  wasSafe: boolean,
  events: SimEvent[],
): void {
  if (wasSafe || state.player.dead) return;
  if (inSafeZone(content.getMap(state.mapId), state.player.pos)) {
    events.push({ type: "saveRequested", reason: "safeZone" });
  }
}

/**
 * 主循环入口：每次推进一个 tick（50 ms）。就地修改 state 并返回事件（程序设计 §2.4、§3.3）。
 * 时间推进由调用方控制，接口里没有 dt，也不读系统时钟。
 * 顺序固定（§3.2）：指令、移动（走进安全区时请求存档）、陷阱触发、施法、AI、状态、资源、死亡（经验、掉落）、任务进度、对话、刷新。
 * 陷阱触发紧跟移动：怪物这个 tick 走进触发范围，这个 tick 就生效。
 * 任务进度紧跟死亡：读本 tick 的击杀、拾取、采集、对话选项事件（M1-15、M1-16），然后处理护送对象的到达、死亡与生成。
 * 对话检查放在死亡之后：玩家这个 tick 走远或倒下，这个 tick 就结束对话。
 */
export function step(
  state: GameState,
  commands: readonly Command[],
  content: ContentDb,
): SimEvent[] {
  const events: SimEvent[] = [];

  commandsSystem(state, content, commands, events); // 1. 指令
  const wasSafe = inSafeZone(content.getMap(state.mapId), state.player.pos);
  const moved = moveSystem(state, content); // 2. 移动与碰撞
  enteredSafeZone(state, content, wasSafe, events); // 2a. 走进安全区时请求存档
  trapSystem(state, content, events); // 2b. 陷阱触发
  castingSystem(state, content, moved, events); // 3. 施法
  aiSystem(state, content, events); // 4. 怪物 AI
  statusSystem(state, content, events); // 5. 状态
  resourceSystem(state, content); // 6. 资源
  deathSystem(state, content, events); // 7. 死亡、经验、掉落
  questSystem(state, content, events); // 7a. 任务进度（订阅本 tick 的事件）
  dialogueSystem(state, content, events); // 7b. 走远或倒下时结束对话
  spawnSystem(state, content, events); // 8. 重生

  state.tick += 1;
  return events;
}

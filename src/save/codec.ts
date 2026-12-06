import { inSafeZone, respawnPosition, type ContentDb } from "../content";
import {
  createNewGame,
  firstFreeSlot,
  playerStats,
  type GameState,
  type ItemInstance,
  type Quality,
  type Slot,
  type Vec2,
} from "../sim";
import { SaveError } from "./errors";
import { LATEST_SCHEMA_VERSION, type SaveFile } from "./schema";

const SLOTS: readonly Slot[] = ["weapon", "head", "chest", "legs", "trinket"];
const QUALITY_ORDER: readonly Quality[] = ["common", "fine", "rare"];

function copyItem(item: ItemInstance): ItemInstance {
  return { defId: item.defId, quality: item.quality };
}

/**
 * 只取存档字段（程序设计 §5.1）：角色、装备、背包与金币、任务进度、世界标记、位置、随机数状态。
 * 战斗状态（施法、冷却、状态效果、仇恨、怪物位置和血量）不存。
 */
export function toSaveFile(state: GameState, now: Date): SaveFile {
  const p = state.player;
  const equipment: SaveFile["character"]["equipment"] = {};
  for (const slot of SLOTS) {
    const item = p.equipment[slot];
    if (item) equipment[slot] = copyItem(item);
  }
  return {
    schemaVersion: LATEST_SCHEMA_VERSION,
    savedAt: now.toISOString(),
    character: { classId: p.classId, name: p.name, level: p.level, xp: p.xp, equipment },
    inventory: {
      gold: p.gold,
      slots: p.inventory.map((item) => (item ? copyItem(item) : null)),
    },
    quests: {
      active: state.quests.active.map((q) => ({
        questId: q.questId,
        progress: { objectiveIndex: q.progress.objectiveIndex, count: q.progress.count },
      })),
      completed: [...state.quests.completed],
    },
    world: {
      mapId: state.mapId,
      pos: { x: p.pos.x, y: p.pos.y },
      flags: [...state.world.flags],
      rngState: state.rng.state,
    },
  };
}

export interface LoadParams {
  /** 要进入的地图（客户端只有灯塔湾）。存档记的是别的地图时，位置作废，玩家放在出生点。 */
  mapId: string;
  /** 存档里没有随机数状态时（v1 迁移来的、新角色）用这个种子。 */
  seed: number;
  /** 内容 id 缺失等容错处理的日志，默认 console.warn。 */
  warn?: (message: string) => void;
}

/**
 * 读档后用内容重建世界（程序设计 §5.1）：怪物回到刷新点满血，已击杀的首领不再出现，
 * 玩家满血满资源，出现在上次存档时所在的安全区（不在安全区时放到最近的安全区）。
 *
 * 存档引用的内容在当前内容里已不存在时（§5.4），不崩溃，按下面的规则处理并记日志：
 * - 职业不存在：没有可替换的职业，抛 SaveError("corrupt")，由界面提示。
 * - 物品（装备或背包）定义不存在：丢弃。
 * - 物品定义还在、但已没有存档里的品质：换成这件物品最接近的品质（先往低找，再往高找）。
 * - 已装备的物品部位改了：放回背包第一个空格；背包满时丢弃。
 * - 任务不存在：从进行中和已完成里去掉；重复的去掉；已完成的任务不再算进行中。
 * - 任务进度超出当前内容的目标数或次数：压回合法范围（最多停在"差一次完成"或"可交付"）。
 * 等级高于满级压到满级，经验超过本级所需压到差 1 点升级，满级经验为 0。
 */
export function fromSaveFile(file: SaveFile, content: ContentDb, params: LoadParams): GameState {
  const warn = params.warn ?? ((message: string) => console.warn(`[存档] ${message}`));
  if (!(file.character.classId in content.classes)) {
    throw new SaveError("corrupt", `存档里的职业 "${file.character.classId}" 在当前内容里不存在`);
  }
  const { maxLevel, xpToNext } = content.balance;
  const level = Math.min(file.character.level, maxLevel);
  if (level !== file.character.level)
    warn(`等级 ${file.character.level} 超过满级，按 ${level} 级读入`);
  // 经验不超过本级所需（手改过大的值会被压回去），满级经验恒为 0
  const need = xpToNext[level - 1];
  const xp = level >= maxLevel || need === undefined ? 0 : Math.min(file.character.xp, need - 1);

  const flags = [...new Set(file.world.flags)];
  const state = createNewGame(content, {
    mapId: params.mapId,
    classId: file.character.classId,
    name: file.character.name,
    seed: file.world.rngState ?? params.seed,
    level,
    xp,
    worldFlags: flags,
  });
  const player = state.player;

  // ---- 装备与背包 ----
  const displaced: ItemInstance[] = [];
  for (const slot of SLOTS) {
    const saved = file.character.equipment[slot];
    if (!saved) continue;
    const item = resolveItem(content, saved, `装备栏 ${slot}`, warn);
    if (!item) continue;
    if (content.getItem(item.defId).slot !== slot) {
      warn(`装备 ${item.defId} 的部位已不是 ${slot}，放回背包`);
      displaced.push(item);
      continue;
    }
    player.equipment[slot] = item;
  }
  player.inventory = file.inventory.slots.map((saved, i) =>
    saved ? resolveItem(content, saved, `背包第 ${i + 1} 格`, warn) : null,
  );
  for (const item of displaced) {
    const index = firstFreeSlot(player.inventory);
    if (index < 0) {
      warn(`背包已满，丢弃从装备栏退下的 ${item.defId}`);
      continue;
    }
    player.inventory[index] = item;
  }
  player.gold = file.inventory.gold;
  player.maxHp = playerStats(content, player.classId, level, player.equipment).maxHp;
  player.hp = player.maxHp;

  // ---- 任务 ----
  const completed: string[] = [];
  for (const id of file.quests.completed) {
    if (!(id in content.quests)) {
      warn(`已完成的任务 ${id} 在当前内容里不存在，丢弃`);
    } else if (!completed.includes(id)) {
      completed.push(id);
    }
  }
  state.quests.completed = completed;
  for (const saved of file.quests.active) {
    const quest = content.quests[saved.questId];
    if (!quest) {
      warn(`进行中的任务 ${saved.questId} 在当前内容里不存在，丢弃`);
      continue;
    }
    if (completed.includes(quest.id) || state.quests.active.some((q) => q.questId === quest.id)) {
      warn(`任务 ${quest.id} 重复或已完成，不再算进行中`);
      continue;
    }
    let { objectiveIndex, count } = saved.progress;
    const total = quest.objectives.length;
    if (objectiveIndex >= total) {
      if (objectiveIndex > total || count > 0)
        warn(`任务 ${quest.id} 的进度超出目标数，记为可交付`);
      objectiveIndex = total;
      count = 0;
    } else {
      const objective = quest.objectives[objectiveIndex]!;
      const needed =
        objective.kind === "kill" || objective.kind === "collect" ? objective.count : 1;
      if (count >= needed) {
        warn(`任务 ${quest.id} 第 ${objectiveIndex + 1} 个目标的进度超出次数，压到 ${needed - 1}`);
        count = needed - 1;
      }
    }
    state.quests.active.push({ questId: quest.id, progress: { objectiveIndex, count } });
  }

  // ---- 位置 ----
  player.pos = loadPosition(content, file, params.mapId, warn);
  return state;
}

/** 物品定义不存在时丢弃（返回 null）；品质不存在时换最接近的品质。都记日志。 */
function resolveItem(
  content: ContentDb,
  saved: ItemInstance,
  where: string,
  warn: (message: string) => void,
): ItemInstance | null {
  const def = content.items[saved.defId];
  if (!def) {
    warn(`${where}的物品 ${saved.defId} 在当前内容里不存在，丢弃`);
    return null;
  }
  if (def.qualities[saved.quality]) return copyItem(saved);
  const at = QUALITY_ORDER.indexOf(saved.quality);
  const candidates = [...QUALITY_ORDER.slice(0, at).reverse(), ...QUALITY_ORDER.slice(at + 1)];
  const quality = candidates.find((q) => def.qualities[q] !== undefined)!;
  warn(`${where}的物品 ${def.id} 已没有 ${saved.quality} 品质，换成 ${quality}`);
  return { defId: def.id, quality };
}

/**
 * 读档位置：在安全区里（且站在可走格上）就留在原处；否则放到最近的安全区。
 * 地图没有安全区（测试用的小地图）时，可走就留在原处，否则回出生点。
 * 没记录位置或记的是别的地图：出生点。
 */
function loadPosition(
  content: ContentDb,
  file: SaveFile,
  mapId: string,
  warn: (message: string) => void,
): Vec2 {
  const map = content.getMap(mapId);
  const spawn = { x: map.playerSpawn.x, y: map.playerSpawn.y };
  const pos = file.world.pos;
  if (pos === null) return spawn;
  if (file.world.mapId !== map.id) {
    warn(`存档在地图 ${file.world.mapId}，当前进入 ${map.id}，放在出生点`);
    return spawn;
  }
  const walkable = map.tiles[Math.floor(pos.y)]?.[Math.floor(pos.x)] === ".";
  if (map.safeZones.length === 0) return walkable ? { x: pos.x, y: pos.y } : spawn;
  if (walkable && inSafeZone(map, pos)) return { x: pos.x, y: pos.y };
  return respawnPosition(map, pos);
}

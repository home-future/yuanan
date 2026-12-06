import type { ContentDb, QuestDef } from "../../content";
import { distance } from "../geometry";
import type {
  ActiveQuest,
  ContentId,
  EntityId,
  GameState,
  ItemInstance,
  PlayerState,
  QuestStatus,
  RejectReason,
  SimEvent,
} from "../types";
import { baseItem } from "./loot";
import { addXp } from "./progression";

/**
 * 任务状态机与事件订阅（程序设计 §1 的 quests.ts，M1-15）。
 * - 状态：locked → available → active → ready → turnedIn（见 QuestStatus）。只有 active 和 turnedIn 存在
 *   state.quests 里，其余由等级和前置任务算出来。
 * - 接取（acceptQuest）：在发布人 interactRange 格内；等级 ≥ requiresLevel；前置任务都已交付；没接过也没交过。
 * - 推进：questSystem 在 step 第 7 步之后读本 tick 的事件——怪物 death 推进击杀目标，loot（拾取）和
 *   gathered（采集）推进收集目标。目标按顺序做，只推进当前目标；接取之前得到的不算。
 * - 交付（turnInQuest）：在交付人 interactRange 格内；目标全部完成；收集目标要求的物品还在背包里（交付时收走）；
 *   收走之后背包空格放得下全部物品奖励。任何一条不满足就拒绝，任务和背包都不变。
 *   通过后发经验、金币、物品，记入 completed，请求存档（saveRequested turnIn）。
 */

function activeOf(state: GameState, questId: ContentId): ActiveQuest | undefined {
  return state.quests.active.find((q) => q.questId === questId);
}

function isReady(quest: QuestDef, active: ActiveQuest): boolean {
  return active.progress.objectiveIndex >= quest.objectives.length;
}

/** 任务对玩家的当前状态。未知任务 id 抛错（内容库查不到）。 */
export function questStatus(state: GameState, content: ContentDb, questId: ContentId): QuestStatus {
  const quest = content.getQuest(questId);
  if (state.quests.completed.includes(questId)) return "turnedIn";
  const active = activeOf(state, questId);
  if (active) return isReady(quest, active) ? "ready" : "active";
  return acceptBlocker(state, quest) === null ? "available" : "locked";
}

/** 等级与前置任务：不满足时返回拒绝原因。 */
function acceptBlocker(state: GameState, quest: QuestDef): RejectReason | null {
  if (state.player.level < quest.requiresLevel) return "levelTooLow";
  if (!quest.requiresQuestIds.every((id) => state.quests.completed.includes(id))) {
    return "questLocked";
  }
  return null;
}

/** 对象是 npcDefId 的 NPC 并且在交互距离内。 */
function npcCheck(
  state: GameState,
  content: ContentDb,
  player: PlayerState,
  npcId: EntityId,
  npcDefId: ContentId,
): RejectReason | null {
  const npc = state.npcs.find((n) => n.id === npcId);
  if (!npc) return "invalid";
  if (npc.defId !== npcDefId) return "wrongNpc";
  if (distance(player.pos, npc.pos) > content.balance.interactRange) return "outOfRange";
  return null;
}

/** 接取任务。被拒时不改状态，返回拒绝原因。 */
export function acceptQuest(
  state: GameState,
  content: ContentDb,
  player: PlayerState,
  questId: ContentId,
  npcId: EntityId,
  events: SimEvent[],
): RejectReason | null {
  if (player.dead) return "dead";
  const quest = content.quests[questId];
  if (!quest) return "invalid";
  const npcReason = npcCheck(state, content, player, npcId, quest.giverNpcId);
  if (npcReason) return npcReason;
  if (state.quests.completed.includes(questId) || activeOf(state, questId)) return "questTaken";
  const blocker = acceptBlocker(state, quest);
  if (blocker) return blocker;
  state.quests.active.push({ questId, progress: { objectiveIndex: 0, count: 0 } });
  events.push({ type: "questUpdated", questId, status: "active" });
  return null;
}

/**
 * 交付时要收走的背包格：每个收集目标从前往后取 count 件 itemId（任意品质）。
 * 不够时返回 null。
 */
function collectSlots(
  quest: QuestDef,
  inventory: readonly (ItemInstance | null)[],
): number[] | null {
  const taken = new Set<number>();
  for (const objective of quest.objectives) {
    if (objective.kind !== "collect") continue;
    let need = objective.count;
    for (let i = 0; i < inventory.length && need > 0; i++) {
      if (taken.has(i) || inventory[i]?.defId !== objective.itemId) continue;
      taken.add(i);
      need -= 1;
    }
    if (need > 0) return null;
  }
  return [...taken].sort((a, b) => a - b);
}

/** 交付任务。被拒时不改状态（任务、背包、金币、经验都不动），返回拒绝原因。 */
export function turnInQuest(
  state: GameState,
  content: ContentDb,
  player: PlayerState,
  questId: ContentId,
  npcId: EntityId,
  events: SimEvent[],
): RejectReason | null {
  if (player.dead) return "dead";
  const quest = content.quests[questId];
  if (!quest) return "invalid";
  const npcReason = npcCheck(state, content, player, npcId, quest.turnInNpcId);
  if (npcReason) return npcReason;
  const active = activeOf(state, questId);
  if (!active || !isReady(quest, active)) return "questNotReady";
  const consumed = collectSlots(quest, player.inventory);
  if (!consumed) return "missingItems";

  // 先在副本上算：收走任务物品后，物品奖励能不能全部放进空格
  const bag = player.inventory.map((slot, i) => (consumed.includes(i) ? null : slot));
  const rewards = quest.rewards.itemIds.map((id) => baseItem(content, id));
  const placed: number[] = [];
  for (const item of rewards) {
    const free = bag.findIndex((slot, i) => slot === null && !placed.includes(i));
    if (free < 0) return "inventoryFull";
    placed.push(free);
    bag[free] = item;
  }

  // 全部检查通过，才改状态
  player.inventory = bag;
  player.gold += quest.rewards.gold;
  state.quests.active = state.quests.active.filter((q) => q.questId !== questId);
  state.quests.completed.push(questId);
  // 奖励物品不发 loot 事件：loot 表示拾取，会被 questSystem 当成收集进度
  events.push({ type: "questUpdated", questId, status: "turnedIn" });
  if (quest.rewards.xp > 0) addXp(state, content, quest.rewards.xp, events, false);
  events.push({ type: "saveRequested", reason: "turnIn" });
  return null;
}

/** 给当前目标符合 matches 的进行中任务各加一次进度；目标完成就转到下一个目标。 */
function advance(
  state: GameState,
  content: ContentDb,
  matches: (objective: QuestDef["objectives"][number]) => boolean,
  events: SimEvent[],
): void {
  for (const active of state.quests.active) {
    const quest = content.getQuest(active.questId);
    const objective = quest.objectives[active.progress.objectiveIndex];
    if (!objective || !matches(objective)) continue;
    active.progress.count += 1;
    if (active.progress.count >= objective.count) {
      active.progress = { objectiveIndex: active.progress.objectiveIndex + 1, count: 0 };
    }
    events.push({
      type: "questUpdated",
      questId: quest.id,
      status: isReady(quest, active) ? "ready" : "active",
    });
  }
}

/**
 * 事件订阅：读本 tick 已产生的事件推进任务（放在 step 第 7 步死亡处理之后）。
 * 怪物死亡时玩家已倒下的不算（与经验一致）；拾取和采集都算收集。
 */
export function questSystem(state: GameState, content: ContentDb, events: SimEvent[]): void {
  if (state.quests.active.length === 0) return;
  const produced = events.slice();
  for (const event of produced) {
    if (event.type === "death") {
      if (state.player.dead) continue;
      const monster = state.monsters.find((m) => m.id === event.entityId);
      if (!monster) continue;
      advance(state, content, (o) => o.kind === "kill" && o.monsterId === monster.defId, events);
    } else if (event.type === "loot" || event.type === "gathered") {
      const itemId = event.item.defId;
      advance(state, content, (o) => o.kind === "collect" && o.itemId === itemId, events);
    }
  }
}

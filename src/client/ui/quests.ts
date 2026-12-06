import { UI_FRAMES, type ContentDb, type Objective, type QuestDef } from "../../content";
import { baseItem, questStatus, type ActiveQuest, type GameState } from "../../sim";
import { itemView, type ItemView } from "./inventory";

/**
 * 任务界面的数据（M1-20）：右侧任务追踪、任务日志、NPC 头顶的任务标记、交付时的奖励展示。
 * 纯函数，不碰 Phaser 和 DOM，可单测。追踪栏由 UiScene 画，任务日志和奖励窗口是 HTML
 * （questLogWindow.ts、dialogueWindow.ts），标记由 WorldScene 画在 NPC 头顶。
 */

/** NPC 头顶的任务标记：可接取"!"、可交付"?"（暖黄），进行中"?"（灰）。 */
export type QuestMarker = "available" | "ready" | "active";

/** 标记在 fx 图集里的帧（tools/assets/procgen/generate.ts 生成；帧名见 UI_FRAMES，content:check 检查）。 */
export const QUEST_MARKER_FRAME: Record<QuestMarker, string> = {
  available: UI_FRAMES.questAvailable,
  ready: UI_FRAMES.questReady,
  active: UI_FRAMES.questActive,
};

/** 追踪栏最多显示几个任务（M1 一次能接的任务不多，超出的在任务日志里看）。 */
export const TRACKER_MAX_QUESTS = 5;

export interface ObjectiveLine {
  /** 例如"击杀潮裔爬行者：1/2"。 */
  text: string;
  done: boolean;
}

/** 追踪栏里的一个任务。 */
export interface TrackedQuest {
  questId: string;
  name: string;
  /** 目标全部完成，等着交付。 */
  ready: boolean;
  objectives: ObjectiveLine[];
  /** ready 时的提示"回去找卫岚交付"，否则为 null。 */
  turnInHint: string | null;
}

/** 任务奖励（交付窗口与任务日志）。物品按最低品质发放，和规则层 turnInQuest 一致。 */
export interface RewardView {
  xp: number;
  gold: number;
  xpText: string;
  goldText: string;
  items: ItemView[];
}

/** 任务日志里的一个任务。 */
export interface QuestLogEntry extends TrackedQuest {
  /** 接取时 NPC 说的任务内容。 */
  description: string;
  /** "交付人：卫岚"。 */
  turnInText: string;
  rewards: RewardView;
}

function objectiveTarget(content: ContentDb, objective: Objective): string {
  switch (objective.kind) {
    case "kill":
      return content.text(content.getMonster(objective.monsterId).nameKey);
    case "collect":
      return content.text(content.getItem(objective.itemId).nameKey);
    case "escort":
    case "talk":
      return content.text(content.getNpc(objective.npcId).nameKey);
  }
}

function objectiveNeed(objective: Objective): number {
  return objective.kind === "kill" || objective.kind === "collect" ? objective.count : 1;
}

/** 每个目标一行：做完的满格，当前的显示进度，后面的从 0 开始。 */
export function objectiveLines(
  content: ContentDb,
  quest: QuestDef,
  active: ActiveQuest,
): ObjectiveLine[] {
  const { objectiveIndex, count } = active.progress;
  return quest.objectives.map((objective, i) => {
    const need = objectiveNeed(objective);
    const done = i < objectiveIndex;
    const n = done ? need : i === objectiveIndex ? count : 0;
    return {
      text: content
        .text(`ui.quest.objective.${objective.kind}`)
        .replace("{target}", objectiveTarget(content, objective))
        .replace("{count}", String(n))
        .replace("{need}", String(need)),
      done,
    };
  });
}

function tracked(content: ContentDb, active: ActiveQuest): TrackedQuest {
  const quest = content.getQuest(active.questId);
  const ready = active.progress.objectiveIndex >= quest.objectives.length;
  return {
    questId: quest.id,
    name: content.text(quest.nameKey),
    ready,
    objectives: objectiveLines(content, quest, active),
    turnInHint: ready
      ? content
          .text("ui.quest.tracker.turnIn")
          .replace("{npc}", content.text(content.getNpc(quest.turnInNpcId).nameKey))
      : null,
  };
}

/** 进行中的任务，按接取顺序。内容里已不存在的任务跳过（读档时已清理，这里只是防御）。 */
function activeQuests(content: ContentDb, state: GameState): ActiveQuest[] {
  return state.quests.active.filter((q) => content.quests[q.questId] !== undefined);
}

/** 右侧任务追踪：进行中的任务和每个目标的进度，最多 TRACKER_MAX_QUESTS 个。 */
export function questTracker(content: ContentDb, state: GameState): TrackedQuest[] {
  return activeQuests(content, state)
    .slice(0, TRACKER_MAX_QUESTS)
    .map((q) => tracked(content, q));
}

/** 任务的奖励。 */
export function questRewards(content: ContentDb, questId: string): RewardView {
  const { rewards } = content.getQuest(questId);
  return {
    xp: rewards.xp,
    gold: rewards.gold,
    xpText: content.text("ui.quest.reward.xp").replace("{xp}", String(rewards.xp)),
    goldText: content.text("ui.quest.reward.gold").replace("{gold}", String(rewards.gold)),
    items: rewards.itemIds.flatMap((id) => {
      const view = itemView(content, baseItem(content, id));
      return view ? [view] : [];
    }),
  };
}

/** 任务日志：全部进行中的任务，带任务内容、交付人和奖励。 */
export function questLog(content: ContentDb, state: GameState): QuestLogEntry[] {
  return activeQuests(content, state).map((active) => {
    const quest = content.getQuest(active.questId);
    return {
      ...tracked(content, active),
      description: content.text(quest.dialogueKeys.offer),
      turnInText: content
        .text("ui.quest.log.turnInNpc")
        .replace("{npc}", content.text(content.getNpc(quest.turnInNpcId).nameKey)),
      rewards: questRewards(content, quest.id),
    };
  });
}

/**
 * NPC 头顶的标记，优先级：可交付 > 可接取 > 进行中。
 * - ready：有目标已完成、由这个 NPC 交付的任务；
 * - available：有这个 NPC 发布、现在可以接取的任务；
 * - active：有进行中、将来交给这个 NPC 的任务（提示玩家做完回哪里）。
 */
export function npcQuestMarker(
  content: ContentDb,
  state: GameState,
  npcDefId: string,
): QuestMarker | null {
  let best: QuestMarker | null = null;
  const rank: Record<QuestMarker, number> = { ready: 3, available: 2, active: 1 };
  for (const quest of Object.values(content.quests)) {
    const status = questStatus(state, content, quest.id);
    let marker: QuestMarker | null = null;
    if (status === "ready" && quest.turnInNpcId === npcDefId) marker = "ready";
    else if (status === "available" && quest.giverNpcId === npcDefId) marker = "available";
    else if (status === "active" && quest.turnInNpcId === npcDefId) marker = "active";
    if (marker && (best === null || rank[marker] > rank[best])) best = marker;
  }
  return best;
}

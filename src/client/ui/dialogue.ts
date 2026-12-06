import type { ContentDb } from "../../content";
import {
  distance,
  escortOfNpc,
  questStatus,
  talkingNpc,
  type GameState,
  type NpcState,
} from "../../sim";

/**
 * NPC 与对话的界面数据（M1-14）。纯函数，不碰 Phaser 和 DOM，可单测。
 * 对话窗口和出售界面的标题栏由 dialogueWindow.ts 画成叠在画布上的 HTML；出售时点选的背包在 inventoryWindow.ts。
 */

/** 对话窗口要显示的内容。 */
export interface DialogueModel {
  npcId: number;
  name: string;
  title: string;
  text: string;
  choices: { id: string; text: string; opensShop: boolean }[];
  /**
   * 这个 NPC 的任务（M1-16）：可接取的（accept，给发布人）、
   * 可交付的（turnIn，给交付人）和进行中的（progress，给发布人，只显示文字）。
   * text 是任务的 offer / complete / progress 文字，button 是按钮上的字（progress 没有按钮）。
   * 点交付按钮先显示奖励，确认后才交付（M1-20，dialogueWindow.ts）。
   */
  quests: DialogueQuest[];
}

export interface DialogueQuest {
  questId: string;
  action: "accept" | "turnIn" | "progress";
  text: string;
  button: string | null;
}

/** 商人出售界面的标题栏（点选出售在背包界面里，M1-13）。 */
export interface ShopModel {
  npcId: number;
  /** 商人名字，例如"祁铁"。 */
  name: string;
  title: string;
  note: string;
}

/** NPC 头顶的名字："祁铁 <铁匠>"。 */
export function npcLabel(content: ContentDb, npc: NpcState): string {
  const def = content.getNpc(npc.defId);
  return `${content.text(def.nameKey)}\n<${content.text(def.titleKey)}>`;
}

/** 玩家当前的对话；没有对话时为 null。 */
export function dialogueModel(content: ContentDb, state: GameState): DialogueModel | null {
  const npc = talkingNpc(state, state.player);
  if (!npc?.dialogue) return null;
  const def = content.getNpc(npc.defId);
  const node = def.dialogue.find((n) => n.id === npc.dialogue?.nodeId);
  if (!node) return null;
  return {
    npcId: npc.id,
    name: content.text(def.nameKey),
    title: content.text(def.titleKey),
    text: content.text(node.textKey),
    choices: node.choices.map((c) => ({
      id: c.id,
      text: content.text(c.textKey),
      opensShop: c.opensShop === true,
    })),
    quests: npcQuests(content, state, def.id),
  };
}

/** NPC 的任务项，按任务 id 排序：可交付在前，然后可接取，最后进行中。 */
export function npcQuests(content: ContentDb, state: GameState, npcDefId: string): DialogueQuest[] {
  const out: DialogueQuest[] = [];
  const ids = Object.keys(content.quests).sort();
  for (const order of ["turnIn", "accept", "progress"] as const) {
    for (const id of ids) {
      const quest = content.getQuest(id);
      const status = questStatus(state, content, id);
      const name = content.text(quest.nameKey);
      if (order === "turnIn" && status === "ready" && quest.turnInNpcId === npcDefId) {
        out.push({
          questId: id,
          action: "turnIn",
          text: content.text(quest.dialogueKeys.complete),
          button: content.text("ui.quest.turnIn").replace("{name}", name),
        });
      } else if (order === "accept" && status === "available" && quest.giverNpcId === npcDefId) {
        out.push({
          questId: id,
          action: "accept",
          text: content.text(quest.dialogueKeys.offer),
          button: content.text("ui.quest.accept").replace("{name}", name),
        });
      } else if (order === "progress" && status === "active" && quest.giverNpcId === npcDefId) {
        out.push({
          questId: id,
          action: "progress",
          text: content.text(quest.dialogueKeys.progress),
          button: null,
        });
      }
    }
  }
  return out;
}

/**
 * 任务事件的提示文字（接取、目标完成、交付、失败）；其余事件返回 null。
 * 进度推进（status 仍是 active）不提示，显示在右侧任务追踪里（M1-20，quests.ts）。
 */
export function questEventText(
  content: ContentDb,
  event:
    | { type: "questUpdated"; questId: string; status: string }
    | { type: "questFailed"; questId: string; reason: string },
): string | null {
  const quest = content.quests[event.questId];
  if (!quest) return null;
  const name = content.text(quest.nameKey);
  if (event.type === "questFailed") {
    return content.text(`ui.quest.failed.${event.reason}`).replace("{name}", name);
  }
  const key =
    event.status === "ready"
      ? "ui.quest.ready"
      : event.status === "turnedIn"
        ? "ui.quest.turnedIn"
        : null;
  return key === null ? null : content.text(key).replace("{name}", name);
}

/**
 * 出售界面：shopNpcId 是最近一次 shopOpened 的 NPC。玩家走出交互距离或倒下时为 null（界面关闭）。
 */
export function shopModel(
  content: ContentDb,
  state: GameState,
  shopNpcId: number | null,
): ShopModel | null {
  if (shopNpcId === null || state.player.dead) return null;
  const npc = state.npcs.find((n) => n.id === shopNpcId);
  if (!npc) return null;
  const def = content.getNpc(npc.defId);
  if (!def.vendor) return null;
  if (distance(state.player.pos, npc.pos) > content.balance.interactRange) return null;
  const name = content.text(def.nameKey);
  return {
    npcId: npc.id,
    name,
    title: content.text("ui.shop.title").replace("{name}", name),
    note: content.text("ui.shop.note").replace("{name}", name),
  };
}

/** F 键交互时离玩家最近的 NPC（距离相同取 id 小的），跳过正在被护送的。没有 NPC 时为 null；距离由规则层判断。 */
export function nearestNpc(state: GameState): { npc: NpcState; dist: number } | null {
  let best: { npc: NpcState; dist: number } | null = null;
  for (const npc of state.npcs) {
    // 正在被护送的 NPC 离开了原位（M1-16）
    if (escortOfNpc(state, npc.id)) continue;
    const d = distance(state.player.pos, npc.pos);
    if (!best || d < best.dist) best = { npc, dist: d };
  }
  return best;
}

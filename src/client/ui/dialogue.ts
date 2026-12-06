import type { ContentDb } from "../../content";
import { distance, talkingNpc, type GameState, type NpcState } from "../../sim";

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
  };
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

/** F 键交互时离玩家最近的 NPC（距离相同取 id 小的）。没有 NPC 时为 null；距离由规则层判断。 */
export function nearestNpc(state: GameState): { npc: NpcState; dist: number } | null {
  let best: { npc: NpcState; dist: number } | null = null;
  for (const npc of state.npcs) {
    const d = distance(state.player.pos, npc.pos);
    if (!best || d < best.dist) best = { npc, dist: d };
  }
  return best;
}

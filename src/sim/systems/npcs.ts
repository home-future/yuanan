import type { ContentDb } from "../../content";
import { distance } from "../geometry";
import type {
  ContentId,
  DialogueCloseReason,
  EntityId,
  GameState,
  NpcState,
  PlayerState,
  RejectReason,
  SimEvent,
} from "../types";

/**
 * NPC 与对话（M1-14）。
 * - 生成：createNewGame 按地图的 NPC 位置（MapData.npcPlacements）放 NPC，EntityId 跟在怪物之后。
 * - 交互：玩家在 interactRange 格内对 NPC interact，开始对话，停在第一个节点（开场白），NPC 转身面向玩家。
 *   同一时间只和一个 NPC 对话：和别的 NPC 开始对话时，之前那段对话结束（replaced）。
 * - 选择：dialogueChoice 只接受当前节点上的选项。有 next 的转到 next 节点；opensShop 的结束对话并打开
 *   出售界面（shopOpened）；其余结束对话。每次选择都产生 dialogueChoice 事件，给对话类任务（M1-16）用。
 * - 结束：closeDialogue 指令、玩家走出 interactRange、玩家倒下时，对话结束（dialogueClosed）。
 */

export function getNpc(state: GameState, id: EntityId): NpcState | undefined {
  return state.npcs.find((n) => n.id === id);
}

/** 正在和这个玩家对话的 NPC。 */
export function talkingNpc(state: GameState, player: PlayerState): NpcState | undefined {
  return state.npcs.find((n) => n.dialogue?.withId === player.id);
}

/** 按地图的 NPC 位置生成 NPC，从 firstId 开始分配 EntityId。 */
export function spawnNpcs(content: ContentDb, mapId: ContentId, firstId: EntityId): NpcState[] {
  return content.getMap(mapId).npcPlacements.map((placement, i) => ({
    id: firstId + i,
    defId: content.getNpc(placement.npcId).id,
    pos: { x: placement.pos.x, y: placement.pos.y },
    facing: { x: 0, y: 1 },
    dialogue: null,
  }));
}

function close(npc: NpcState, reason: DialogueCloseReason, events: SimEvent[]): void {
  npc.dialogue = null;
  events.push({ type: "dialogueClosed", npcId: npc.id, reason });
}

/** 对 NPC 交互：开始对话。被拒时不改状态，返回拒绝原因。 */
export function talkTo(
  state: GameState,
  content: ContentDb,
  player: PlayerState,
  npc: NpcState,
  events: SimEvent[],
): RejectReason | null {
  if (player.dead) return "dead";
  // 正在被护送的 NPC 离开了原位（M1-16），不能对话
  if (state.escorts.some((e) => e.npcEntityId === npc.id)) return "invalid";
  if (distance(player.pos, npc.pos) > content.balance.interactRange) return "outOfRange";
  const current = talkingNpc(state, player);
  if (current && current.id !== npc.id) close(current, "replaced", events);
  const start = content.getNpc(npc.defId).dialogue[0];
  if (!start) return "invalid";
  npc.dialogue = { withId: player.id, nodeId: start.id };
  const dx = player.pos.x - npc.pos.x;
  const dy = player.pos.y - npc.pos.y;
  const length = Math.hypot(dx, dy);
  if (length > 1e-6) npc.facing = { x: dx / length, y: dy / length };
  events.push({ type: "dialogue", npcId: npc.id, nodeId: start.id });
  return null;
}

/** 在当前对话节点上选一个选项。被拒时不改状态，返回拒绝原因。 */
export function chooseDialogue(
  state: GameState,
  content: ContentDb,
  player: PlayerState,
  npcId: EntityId,
  choiceId: string,
  events: SimEvent[],
): RejectReason | null {
  if (player.dead) return "dead";
  const npc = getNpc(state, npcId);
  if (!npc || npc.dialogue?.withId !== player.id) return "invalid";
  const def = content.getNpc(npc.defId);
  const node = def.dialogue.find((n) => n.id === npc.dialogue?.nodeId);
  const choice = node?.choices.find((c) => c.id === choiceId);
  if (!choice) return "invalid";
  events.push({ type: "dialogueChoice", npcId: npc.id, npcDefId: def.id, choiceId: choice.id });
  if (choice.next !== undefined) {
    npc.dialogue = { withId: player.id, nodeId: choice.next };
    events.push({ type: "dialogue", npcId: npc.id, nodeId: choice.next });
  } else if (choice.opensShop) {
    close(npc, "shop", events);
    events.push({ type: "shopOpened", npcId: npc.id });
  } else {
    close(npc, "choice", events);
  }
  return null;
}

/** 关掉玩家当前的对话。没有对话时什么也不做。 */
export function closeDialogue(state: GameState, player: PlayerState, events: SimEvent[]): void {
  const npc = talkingNpc(state, player);
  if (npc) close(npc, "closed", events);
}

/** 每个 tick 在移动之后：玩家走远或倒下时结束对话。 */
export function dialogueSystem(state: GameState, content: ContentDb, events: SimEvent[]): void {
  const player = state.player;
  for (const npc of state.npcs) {
    if (npc.dialogue?.withId !== player.id) continue;
    if (player.dead) close(npc, "dead", events);
    else if (distance(player.pos, npc.pos) > content.balance.interactRange) {
      close(npc, "outOfRange", events);
    }
  }
}

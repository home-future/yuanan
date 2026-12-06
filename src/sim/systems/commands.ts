import type { ContentDb } from "../../content";
import { distance } from "../geometry";
import { getMonster } from "../combatants";
import type { Command, GameState, SimEvent } from "../types";
import { beginSkill, cancelCast, checkUseSkill } from "./casting";
import { equipFromBag, gather, getGatherPoint, pickUp, sellItem, unequipToBag } from "./loot";
import { chooseDialogue, closeDialogue, getNpc, talkTo } from "./npcs";
import { acceptQuest, turnInQuest } from "./quests";

function isFiniteNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/**
 * 校验并应用玩家指令，按到达顺序处理。校验失败产生 commandRejected，不改状态。
 * 玩家倒下到复活之前，所有指令都被拒绝（reason: dead，M1-22）。
 */
export function commandsSystem(
  state: GameState,
  content: ContentDb,
  commands: readonly Command[],
  events: SimEvent[],
): void {
  const player = state.player;
  for (const command of commands) {
    if (player.dead) {
      events.push({
        type: "commandRejected",
        reason: "dead",
        ...(command.type === "useSkill" ? { skillId: command.skillId } : {}),
      });
      continue;
    }
    switch (command.type) {
      case "move": {
        const dir = command.dir;
        if (dir === null) {
          player.moveDir = null;
          break;
        }
        if (!isFiniteNumber(dir.x) || !isFiniteNumber(dir.y)) {
          events.push({ type: "commandRejected", reason: "invalid" });
          break;
        }
        const length = Math.hypot(dir.x, dir.y);
        if (length === 0) {
          player.moveDir = null;
        } else {
          // 方向统一成单位向量，防止斜向走得更快。
          player.moveDir = { x: dir.x / length, y: dir.y / length };
        }
        break;
      }

      case "useSkill": {
        const targetId = command.targetId ?? player.targetId;
        const reason = checkUseSkill(state, content, player, command.skillId, targetId);
        if (reason !== null) {
          events.push({ type: "commandRejected", reason, skillId: command.skillId });
          break;
        }
        beginSkill(state, content, player, command.skillId, targetId, events);
        break;
      }

      case "selectTarget": {
        if (command.targetId === null) {
          player.targetId = null;
          break;
        }
        const monster = getMonster(state, command.targetId);
        if (!monster || monster.dead) {
          events.push({ type: "commandRejected", reason: "noTarget" });
          break;
        }
        player.targetId = monster.id;
        break;
      }

      case "cycleTarget": {
        // Tab：从近到远依次切换活着的敌人；距离相同按 id
        const candidates = state.monsters
          .filter((m) => !m.dead)
          .sort((a, b) => distance(player.pos, a.pos) - distance(player.pos, b.pos) || a.id - b.id);
        if (candidates.length === 0) break;
        const index = candidates.findIndex((m) => m.id === player.targetId);
        player.targetId =
          (candidates[(index + 1) % candidates.length] ?? candidates[0])?.id ?? null;
        break;
      }

      case "cancelCast":
        cancelCast(player, events);
        break;

      case "interact": {
        const npc = getNpc(state, command.targetId);
        const point = npc ? undefined : getGatherPoint(state, command.targetId);
        const reason = npc
          ? talkTo(state, content, player, npc, events)
          : point
            ? gather(state, content, player, point, events)
            : pickUp(state, content, player, command.targetId, events);
        if (reason) events.push({ type: "commandRejected", reason });
        break;
      }

      case "dialogueChoice": {
        const reason = chooseDialogue(
          state,
          content,
          player,
          command.npcId,
          command.choiceId,
          events,
        );
        if (reason) events.push({ type: "commandRejected", reason });
        break;
      }

      case "acceptQuest":
      case "turnInQuest": {
        const apply = command.type === "acceptQuest" ? acceptQuest : turnInQuest;
        const reason = apply(state, content, player, command.questId, command.npcId, events);
        if (reason) events.push({ type: "commandRejected", reason, questId: command.questId });
        break;
      }

      case "closeDialogue":
        closeDialogue(state, player, events);
        break;

      case "sell": {
        const reason = sellItem(
          state,
          content,
          player,
          command.inventoryIndex,
          command.npcId,
          events,
        );
        if (reason) events.push({ type: "commandRejected", reason });
        break;
      }

      case "equip": {
        const reason = equipFromBag(content, player, command.inventoryIndex);
        if (reason) events.push({ type: "commandRejected", reason });
        break;
      }

      case "unequip": {
        const reason = unequipToBag(content, player, command.slot);
        if (reason) events.push({ type: "commandRejected", reason });
        break;
      }
    }
  }
}

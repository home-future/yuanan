import type { ContentDb } from "../../../src/content";
import type { Command, GameState } from "../../../src/sim";
import { canUseSkill } from "./canUse";
import type { Bot } from "./types";

/**
 * 潮猎单刷打法：站桩射击，不走位、不放陷阱、不后跃。优先级：
 * 1. 专注够 -> 多重射击
 * 2. 专注够 -> 稳射
 * 3. 否则 -> 快射（不耗专注）
 */
export const tideHunterBot: Bot = {
  classId: "tide-hunter",
  openingRangeTiles: 7.4,
  decide(state: Readonly<GameState>, content: ContentDb): Command[] {
    const player = state.player;
    const target = state.monsters.find((m) => !m.dead);
    if (!target || player.dead || player.cast) return [];
    if (state.tick < player.gcdUntil) return [];

    const skillId = ["multi-shot", "steady-shot", "quick-shot"].find((id) =>
      canUseSkill(state, content, id),
    );
    if (!skillId) return [];

    const commands: Command[] = [];
    if (player.targetId !== target.id) commands.push({ type: "selectTarget", targetId: target.id });
    commands.push({ type: "useSkill", skillId, targetId: target.id });
    return commands;
  },
};

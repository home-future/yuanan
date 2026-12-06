import type { ContentDb } from "../../../src/content";
import type { Command, GameState } from "../../../src/sim";
import type { Bot } from "./types";

/**
 * 雾术师打法：站桩施法，不走位。优先级：
 * 1. 目标身上没有自己的引燃，且法力够 -> 火种
 * 2. 法力够 -> 霜矢
 * 3. 否则 -> 雾弹（不耗法力）
 * 只在技能已解锁时考虑。机器人自己先判断冷却、公共冷却和法力，避免提交必被拒绝的指令。
 */
export const mistMageBot: Bot = {
  classId: "mist-mage",
  openingRangeTiles: 7.4,
  decide(state: Readonly<GameState>, content: ContentDb): Command[] {
    const player = state.player;
    const target = state.monsters.find((m) => !m.dead);
    if (!target || player.dead || player.cast) return [];
    if (state.tick < player.gcdUntil) return [];

    const unlocked = new Set(
      content
        .getClass(player.classId)
        .skills.filter((s) => s.unlockLevel <= player.level)
        .map((s) => s.skillId),
    );
    const mana = player.resource?.value ?? 0;
    const canUse = (skillId: string): boolean => {
      if (!unlocked.has(skillId)) return false;
      if (state.tick < (player.cooldowns[skillId] ?? 0)) return false;
      return mana >= (content.getSkill(skillId).cost?.amount ?? 0);
    };

    const burning = target.statuses.some((s) => s.defId === "kindled" && s.sourceId === player.id);
    let skillId: string | null = null;
    if (!burning && canUse("kindle")) skillId = "kindle";
    else if (canUse("frost-bolt")) skillId = "frost-bolt";
    else if (canUse("mist-bolt")) skillId = "mist-bolt";
    if (!skillId) return [];

    const commands: Command[] = [];
    if (player.targetId !== target.id) commands.push({ type: "selectTarget", targetId: target.id });
    commands.push({ type: "useSkill", skillId, targetId: target.id });
    return commands;
  },
};

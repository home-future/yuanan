import type { ContentDb } from "../../../src/content";
import type { GameState } from "../../../src/sim";

/** 玩家能否现在用这个技能：已解锁、不在技能冷却、资源够。不看公共冷却（由调用方判断）。 */
export function canUseSkill(
  state: Readonly<GameState>,
  content: ContentDb,
  skillId: string,
): boolean {
  const player = state.player;
  const entry = content.getClass(player.classId).skills.find((s) => s.skillId === skillId);
  if (!entry || entry.unlockLevel > player.level) return false;
  if (state.tick < (player.cooldowns[skillId] ?? 0)) return false;
  const cost = content.getSkill(skillId).cost;
  return !cost || (player.resource?.value ?? 0) >= cost.amount;
}

import type { ContentDb } from "../../content";
import { playerStats } from "../stats";
import type { GameState, SimEvent } from "../types";

/** 经验缩放：怪物每比玩家高一级，倍率加 xpLevelDiffStep（低则减），夹在 [0, xpScaleMax]。 */
export function xpForKill(
  content: ContentDb,
  playerLevel: number,
  monsterLevel: number,
  reward: number,
): number {
  const { xpLevelDiffStep, xpScaleMax } = content.balance;
  const scale = Math.min(
    xpScaleMax,
    Math.max(0, 1 + (monsterLevel - playerLevel) * xpLevelDiffStep),
  );
  return Math.round(reward * scale);
}

/** 按当前等级重算派生属性。最大生命增加多少，当前生命就增加多少。 */
export function applyLevelStats(state: GameState, content: ContentDb): void {
  const player = state.player;
  const stats = playerStats(content, player.classId, player.level, player.equipment);
  const gained = stats.maxHp - player.maxHp;
  player.maxHp = stats.maxHp;
  player.hp = Math.min(player.maxHp, Math.max(1, player.hp + Math.max(0, gained)));
}

/**
 * 加经验并处理升级（可连升多级）。满级后不再涨经验。
 * 升级产生 levelUp 事件，列出本级新解锁的技能，并请求存档。
 * requestSave 为 false 时不发 saveRequested（交任务时由调用方发 turnIn）。
 */
export function addXp(
  state: GameState,
  content: ContentDb,
  amount: number,
  events: SimEvent[],
  requestSave = true,
): void {
  const player = state.player;
  const { maxLevel, xpToNext } = content.balance;
  if (player.level >= maxLevel) {
    player.xp = 0;
    return;
  }

  player.xp += amount;
  let leveled = false;
  while (player.level < maxLevel) {
    const need = xpToNext[player.level - 1];
    if (need === undefined || player.xp < need) break;
    player.xp -= need;
    player.level += 1;
    leveled = true;
    const unlockedSkills = content
      .getClass(player.classId)
      .skills.filter((s) => s.unlockLevel === player.level)
      .map((s) => s.skillId);
    events.push({ type: "levelUp", level: player.level, unlockedSkills });
  }
  if (player.level >= maxLevel) player.xp = 0;

  if (leveled) applyLevelStats(state, content);
  if (requestSave) events.push({ type: "saveRequested", reason: leveled ? "levelUp" : "kill" });
}

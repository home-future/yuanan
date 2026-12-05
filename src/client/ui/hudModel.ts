import type { ContentDb } from "../../content";
import {
  distance,
  getMonster,
  TICKS_PER_SECOND,
  type GameState,
  type ResourceKind,
} from "../../sim";

/**
 * 技能栏上的一格。只放已解锁的技能，按职业技能表的顺序排；1–6 号键依次对应
 * （程序设计 §6.5：技能栏对应当前已解锁技能的栏位顺序，M1 不做自定义）。升级解锁新技能时它出现在栏上。
 */
export interface SlotModel {
  index: number;
  keyLabel: string;
  skillId: string;
  name: string;
  iconId: string;
  /** 冷却转圈：还剩多少比例（0 = 可用，1 = 刚开始）。取公共冷却和自身冷却里更长的那个。 */
  sweep: number;
  /** 自身冷却还剩几秒；只有公共冷却或没有冷却时为 null。 */
  cooldownSeconds: number | null;
  onGcd: boolean;
  /** 资源不足或目标超出射程时为 false，动作条上变暗（程序设计 §6.6）。 */
  usable: boolean;
}

export interface HudModel {
  player: {
    name: string;
    level: number;
    hp: number;
    maxHp: number;
    /** 资源条：雾术师是法力，潮卫是怒意（字段名沿用 M1-01）。没有资源时为 null。 */
    resourceKind: ResourceKind | null;
    mana: number;
    maxMana: number;
    xp: number;
    xpToNext: number | null;
  };
  target: {
    id: number;
    defId: string;
    name: string;
    level: number;
    hp: number;
    maxHp: number;
    /** 目标的施法条。 */
    cast: { name: string; fraction: number } | null;
  } | null;
  /** 玩家的施法条；没在施法时为 null。 */
  cast: { name: string; fraction: number } | null;
  slots: SlotModel[];
  /** 公共冷却的剩余比例，0 到 1。 */
  gcdFraction: number;
}

/** 动作条格数，对应 1–6 号键（GDD 的技能栏）。 */
export const ACTION_BAR_SLOTS = 6;

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/**
 * 由 GameState 算出界面要画的数据。纯函数，不碰 Phaser，可单测。
 * alpha 是当前帧在两个 tick 之间的位置，用来让转圈和施法条平滑推进。
 */
export function buildHudModel(state: GameState, content: ContentDb, alpha: number): HudModel {
  const player = state.player;
  const now = Math.max(0, state.tick - 1 + alpha);
  const gcdTicks = content.balance.gcdTicks;
  const gcdRemaining = Math.max(0, player.gcdUntil - now);
  const cls = content.getClass(player.classId);

  const targetMob = player.targetId === null ? undefined : getMonster(state, player.targetId);
  const targetInRange =
    targetMob && !targetMob.dead
      ? (range: number): boolean => distance(player.pos, targetMob.pos) <= range
      : null;
  const unlocked = cls.skills.filter((entry) => player.level >= entry.unlockLevel);
  const slots: SlotModel[] = unlocked.slice(0, ACTION_BAR_SLOTS).map((entry, index) => {
    const skill = content.getSkill(entry.skillId);
    const cdRemaining = Math.max(0, (player.cooldowns[entry.skillId] ?? 0) - now);
    const gcdApplies = skill.triggersGcd && gcdRemaining > 0;
    const useCooldown = cdRemaining > 0 && (!gcdApplies || cdRemaining > gcdRemaining);
    let sweep = 0;
    if (useCooldown) {
      sweep = clamp01(cdRemaining / Math.max(skill.cooldownTicks, skill.interruptLockoutTicks, 1));
    } else if (gcdApplies) {
      sweep = clamp01(gcdRemaining / gcdTicks);
    }
    return {
      index,
      keyLabel: String(index + 1),
      skillId: entry.skillId,
      name: content.text(skill.nameKey),
      iconId: skill.iconId,
      sweep,
      cooldownSeconds: cdRemaining > 0 ? cdRemaining / TICKS_PER_SECOND : null,
      onGcd: gcdApplies,
      usable:
        (skill.cost === null || (player.resource?.value ?? 0) >= skill.cost.amount) &&
        (skill.target === "self" || targetInRange === null || targetInRange(skill.range)),
    };
  });

  let cast: HudModel["cast"] = null;
  if (player.cast) {
    const { startedAt, endsAt, skillId } = player.cast;
    cast = {
      name: content.text(content.getSkill(skillId).nameKey),
      fraction: clamp01((now - startedAt) / Math.max(1, endsAt - startedAt)),
    };
  }

  const targetMonster = player.targetId === null ? undefined : getMonster(state, player.targetId);
  const target =
    targetMonster && !targetMonster.dead
      ? {
          id: targetMonster.id,
          defId: targetMonster.defId,
          cast: targetMonster.cast
            ? {
                name: content.text(content.getSkill(targetMonster.cast.skillId).nameKey),
                fraction: clamp01(
                  (now - targetMonster.cast.startedAt) /
                    Math.max(1, targetMonster.cast.endsAt - targetMonster.cast.startedAt),
                ),
              }
            : null,
          name: content.text(content.getMonster(targetMonster.defId).nameKey),
          level: content.getMonster(targetMonster.defId).level,
          hp: targetMonster.hp,
          maxHp: targetMonster.maxHp,
        }
      : null;

  const need = content.balance.xpToNext[player.level - 1];
  return {
    player: {
      name: player.name,
      level: player.level,
      hp: player.hp,
      maxHp: player.maxHp,
      resourceKind: player.resource?.kind ?? null,
      mana: player.resource?.value ?? 0,
      maxMana: player.resource?.max ?? 0,
      xp: player.xp,
      xpToNext: player.level >= content.balance.maxLevel ? null : (need ?? null),
    },
    target,
    cast,
    slots,
    gcdFraction: clamp01(gcdRemaining / gcdTicks),
  };
}

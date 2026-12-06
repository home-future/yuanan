import type { ContentDb, StatBlock } from "../content";
import type { ItemInstance, PlayerState, RejectReason, Slot } from "./types";

/**
 * 属性与装备聚合（程序设计 §1 的 stats.ts）。
 * 玩家属性 = 职业基础值 + 每级成长 × (等级 - 1) + 已穿戴装备按品质的加成。
 * 伤害与减伤公式仍在 systems/effects.ts，本项（M1-11）没有挪动它们。
 */

const SLOT_ORDER: readonly Slot[] = ["weapon", "head", "chest", "legs", "trinket"];
const ZERO: StatBlock = { maxHp: 0, power: 0, armor: 0, resist: 0 };

/** 一件物品实例的属性加成。定义里没有该品质时抛错（应先用 canEquip 检查）。 */
export function itemStats(content: ContentDb, item: ItemInstance): StatBlock {
  const def = content.getItem(item.defId);
  const bonus = def.qualities[item.quality];
  if (!bonus) throw new Error(`装备 ${def.id} 没有 ${item.quality} 品质`);
  return {
    maxHp: bonus.maxHp ?? 0,
    power: bonus.power ?? 0,
    armor: bonus.armor ?? 0,
    resist: bonus.resist ?? 0,
  };
}

/** 全部已穿戴装备的属性合计。 */
export function equipmentStats(
  content: ContentDb,
  equipment: Partial<Record<Slot, ItemInstance>>,
): StatBlock {
  const total = { ...ZERO };
  // 按固定顺序累加，保证浮点结果与遍历顺序无关
  for (const slot of SLOT_ORDER) {
    const item = equipment[slot];
    if (!item) continue;
    const s = itemStats(content, item);
    total.maxHp += s.maxHp;
    total.power += s.power;
    total.armor += s.armor;
    total.resist += s.resist;
  }
  return total;
}

/** 玩家阵营的属性：职业基础值 + 每级成长 + 装备。 */
export function playerStats(
  content: ContentDb,
  classId: string,
  level: number,
  equipment: Partial<Record<Slot, ItemInstance>> = {},
): StatBlock {
  const cls = content.getClass(classId);
  const n = level - 1;
  const gear = equipmentStats(content, equipment);
  return {
    maxHp: cls.baseStats.maxHp + cls.perLevel.maxHp * n + gear.maxHp,
    power: cls.baseStats.power + cls.perLevel.power * n + gear.power,
    armor: cls.baseStats.armor + cls.perLevel.armor * n + gear.armor,
    resist: cls.baseStats.resist + cls.perLevel.resist * n + gear.resist,
  };
}

/**
 * 穿脱装备后重算 maxHp。当前生命按比例缩放（取整，活着时至少 1），
 * 这样反复穿脱不会回血，也不会把满血的人变成残血。
 */
export function recomputeMaxHp(player: PlayerState, content: ContentDb): void {
  const next = playerStats(content, player.classId, player.level, player.equipment).maxHp;
  if (next === player.maxHp) return;
  const ratio = player.maxHp > 0 ? player.hp / player.maxHp : 1;
  player.maxHp = next;
  if (player.dead) return;
  player.hp = Math.min(next, Math.max(1, Math.round(next * ratio)));
}

export type EquipResult =
  { ok: true; replaced: ItemInstance | null } | { ok: false; reason: RejectReason };

/** 能否把 item 放进 slot：定义存在、有该品质、部位一致、人活着。 */
export function canEquip(
  player: PlayerState,
  content: ContentDb,
  slot: Slot,
  item: ItemInstance,
): RejectReason | null {
  if (player.dead) return "dead";
  const def = content.items[item.defId];
  if (!def || !def.qualities[item.quality]) return "invalid";
  if (def.slot !== slot) return "wrongSlot";
  return null;
}

/**
 * 把 item 穿到 slot 上，原来该槽的装备作为 replaced 返回（放回背包由调用方处理，M1-12）。
 * 被拒绝时不改任何状态。
 */
export function equipItem(
  player: PlayerState,
  content: ContentDb,
  slot: Slot,
  item: ItemInstance,
): EquipResult {
  const reason = canEquip(player, content, slot, item);
  if (reason) return { ok: false, reason };
  const replaced = player.equipment[slot] ?? null;
  player.equipment[slot] = { defId: item.defId, quality: item.quality };
  recomputeMaxHp(player, content);
  return { ok: true, replaced };
}

/** 卸下 slot 上的装备并返回它；槽是空的返回 null，不改状态。 */
export function unequipItem(
  player: PlayerState,
  content: ContentDb,
  slot: Slot,
): ItemInstance | null {
  const item = player.equipment[slot];
  if (!item) return null;
  delete player.equipment[slot];
  recomputeMaxHp(player, content);
  return item;
}

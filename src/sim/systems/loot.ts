import type { ContentDb } from "../../content";
import { INVENTORY_SIZE } from "../constants";
import { distance } from "../geometry";
import { nextFloat } from "../rng";
import { equipItem, unequipItem } from "../stats";
import type {
  EntityId,
  GameState,
  ItemInstance,
  LootObject,
  MonsterState,
  PlayerState,
  RejectReason,
  SimEvent,
  Slot,
} from "../types";

/**
 * 掉落与背包（程序设计 §1 的 loot.ts，M1-12）。
 * - 掉落：怪物死亡时用 state.rng 掷掉落表：先按 dropChance 判定掉不掉，再按 weight 抽一项。
 *   掉落物放在怪物倒下的位置（GameState.groundObjects），等玩家拾取。
 * - 拾取：玩家在 interactRange 格内对掉落物 interact，物品放进背包第一个空格。
 *   背包满时拒绝（commandRejected inventoryFull），掉落物留在地上，背包不变。
 * - 出售：把背包某一格卖给商人（vendor 为 true 的 NPC），按品质得金币（balance.sellPrice），那一格变空。
 * - 穿脱（M1-13）：穿上背包里的装备，换下来的装备放回同一格；卸下装备放进第一个空格，背包满时拒绝。
 *   属性重算在 stats.ts。
 */

/** 一个空背包。 */
export function emptyInventory(): (ItemInstance | null)[] {
  return Array.from({ length: INVENTORY_SIZE }, () => null);
}

/** 背包第一个空格的下标；满了返回 -1。 */
export function firstFreeSlot(inventory: readonly (ItemInstance | null)[]): number {
  return inventory.findIndex((slot) => slot === null);
}

/**
 * 掷一次掉落表。dropChance 为 0 或没有条目时不掷骰（不消耗随机数）。
 * 掉的话最多消耗两个随机数：一个判定掉不掉，一个按权重抽条目。
 */
export function rollLoot(
  state: GameState,
  content: ContentDb,
  tableId: string,
): ItemInstance | null {
  const table = content.getLootTable(tableId);
  if (table.dropChance <= 0 || table.entries.length === 0) return null;
  if (nextFloat(state.rng) >= table.dropChance) return null;
  const total = table.entries.reduce((sum, e) => sum + e.weight, 0);
  let roll = nextFloat(state.rng) * total;
  for (const entry of table.entries) {
    roll -= entry.weight;
    if (roll < 0) return { defId: entry.itemId, quality: entry.quality };
  }
  const last = table.entries[table.entries.length - 1];
  return last ? { defId: last.itemId, quality: last.quality } : null;
}

/** 怪物死亡时调用（step 第 7 步）：掷掉落表，掉了就放到怪物倒下的位置。 */
export function dropLoot(
  state: GameState,
  content: ContentDb,
  monster: MonsterState,
  events: SimEvent[],
): void {
  const def = content.getMonster(monster.defId);
  const item = rollLoot(state, content, def.lootTableId);
  if (!item) return;
  const obj: LootObject = {
    kind: "loot",
    id: state.nextEntityId++,
    item,
    pos: { x: monster.pos.x, y: monster.pos.y },
    sourceId: monster.id,
    droppedAt: state.tick,
  };
  state.groundObjects.push(obj);
  events.push({ type: "lootDropped", objectId: obj.id, sourceId: monster.id, item });
}

/** 能否拾取：活着、对象是掉落物、在范围内、背包有空格。返回拒绝原因或 null。 */
export function checkPickUp(
  state: GameState,
  content: ContentDb,
  player: PlayerState,
  objectId: EntityId,
): RejectReason | null {
  if (player.dead) return "dead";
  const obj = state.groundObjects.find((o) => o.id === objectId);
  if (!obj || obj.kind !== "loot") return "noTarget";
  if (distance(player.pos, obj.pos) > content.balance.interactRange) return "outOfRange";
  if (firstFreeSlot(player.inventory) < 0) return "inventoryFull";
  return null;
}

/** 拾取掉落物。被拒时不改任何状态（物品留在地上，背包不动），返回拒绝原因。 */
export function pickUp(
  state: GameState,
  content: ContentDb,
  player: PlayerState,
  objectId: EntityId,
  events: SimEvent[],
): RejectReason | null {
  const reason = checkPickUp(state, content, player, objectId);
  if (reason) return reason;
  const index = state.groundObjects.findIndex((o) => o.id === objectId);
  const obj = state.groundObjects[index];
  const slot = firstFreeSlot(player.inventory);
  if (!obj || obj.kind !== "loot" || slot < 0) return "invalid";
  const item = { defId: obj.item.defId, quality: obj.item.quality };
  player.inventory[slot] = item;
  state.groundObjects.splice(index, 1);
  events.push({ type: "loot", item, inventoryIndex: slot });
  return null;
}

/** 一件物品卖给商人能得多少金币。 */
export function sellPrice(content: ContentDb, item: ItemInstance): number {
  return content.balance.sellPrice[item.quality];
}

/**
 * 把背包第 index 格卖给 npcId（NPC 的 EntityId）。对象必须是商人（NpcDef.vendor），
 * 距离不超过 interactRange。被拒时不改状态。
 */
export function sellItem(
  state: GameState,
  content: ContentDb,
  player: PlayerState,
  index: number,
  npcId: EntityId,
  events: SimEvent[],
): RejectReason | null {
  if (player.dead) return "dead";
  if (!Number.isInteger(index) || index < 0 || index >= player.inventory.length) return "invalid";
  const item = player.inventory[index];
  if (!item) return "invalid";
  const npc = state.npcs.find((n) => n.id === npcId);
  if (!npc || !content.getNpc(npc.defId).vendor) return "notMerchant";
  if (distance(player.pos, npc.pos) > content.balance.interactRange) return "outOfRange";
  const gold = sellPrice(content, item);
  player.inventory[index] = null;
  player.gold += gold;
  events.push({ type: "itemSold", item, inventoryIndex: index, gold });
  return null;
}

/**
 * 穿上背包第 index 格的装备，部位取物品定义的 slot。那个部位原来有装备时，换下来的放回这一格
 * （所以穿装备不需要空格）。被拒时不改状态，返回拒绝原因。
 */
export function equipFromBag(
  content: ContentDb,
  player: PlayerState,
  index: number,
): RejectReason | null {
  if (player.dead) return "dead";
  if (!Number.isInteger(index) || index < 0 || index >= player.inventory.length) return "invalid";
  const item = player.inventory[index];
  if (!item) return "invalid";
  const def = content.items[item.defId];
  if (!def) return "invalid";
  const result = equipItem(player, content, def.slot, item);
  if (!result.ok) return result.reason;
  player.inventory[index] = result.replaced;
  return null;
}

/** 卸下 slot 上的装备，放进背包第一个空格。槽是空的（或不是部位）为 invalid，背包满为 inventoryFull。 */
export function unequipToBag(
  content: ContentDb,
  player: PlayerState,
  slot: Slot,
): RejectReason | null {
  if (player.dead) return "dead";
  if (!Object.hasOwn(player.equipment, slot) || !player.equipment[slot]) return "invalid";
  const free = firstFreeSlot(player.inventory);
  if (free < 0) return "inventoryFull";
  const item = unequipItem(player, content, slot);
  if (!item) return "invalid";
  player.inventory[free] = item;
  return null;
}

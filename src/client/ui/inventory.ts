import { SLOTS, type ContentDb, type StatBlock } from "../../content";
import {
  firstFreeSlot,
  itemStats,
  playerStats,
  sellPrice,
  type GameState,
  type ItemInstance,
  type Quality,
  type Slot,
} from "../../sim";
import { itemName, LOOT_GLOW_COLOR, qualityName } from "./loot";

/**
 * 背包与装备界面的数据（M1-13）。纯函数，不碰 Phaser 和 DOM，可单测。
 * 界面本身由 inventoryWindow.ts 画成叠在画布上的 HTML。
 */

/** 物品名称的文字颜色，按品质。和地上掉落物的微光同色；品质另有文字标注，不只靠颜色。 */
export const QUALITY_TEXT_COLOR: Record<Quality, string> = {
  common: toCss(LOOT_GLOW_COLOR.common),
  fine: toCss(LOOT_GLOW_COLOR.fine),
  rare: toCss(LOOT_GLOW_COLOR.rare),
};

const STAT_KEYS: readonly (keyof StatBlock)[] = ["maxHp", "power", "armor", "resist"];

export interface StatLine {
  key: keyof StatBlock;
  label: string;
  value: number;
}

/** 一件物品在界面上要显示的内容（格子、提示框）。 */
export interface ItemView {
  defId: string;
  quality: Quality;
  /** 例如"礁刃"。 */
  name: string;
  /** 品质的文字标注：普通、精良、稀有。 */
  qualityLabel: string;
  /** 名称颜色（CSS）。 */
  color: string;
  iconId: string;
  slot: Slot;
  slotLabel: string;
  /** 物品给的属性，只列非零项，例如 +3 强度。 */
  stats: StatLine[];
  /** 卖给商人能得的金币。 */
  sellPrice: number;
}

export interface EquipSlotView {
  slot: Slot;
  label: string;
  item: ItemView | null;
}

export interface InventoryModel {
  /** equip：点背包里的物品穿上；sell：在商人处，点背包里的物品出售。 */
  mode: "equip" | "sell";
  /** 出售模式下的商人（NPC 的 EntityId）。 */
  shopNpcId: number | null;
  hint: string;
  /** 长度恒为背包格数（20）；null 是空格。 */
  slots: (ItemView | null)[];
  /** 按部位顺序：武器、头部、胸甲、腿部、饰品。 */
  equipment: EquipSlotView[];
  /** 角色当前属性（职业、等级与已穿戴装备合计）。 */
  stats: StatLine[];
  gold: number;
  goldText: string;
  /** "3/20"。 */
  usedText: string;
  /** 背包没有空格：装备栏不能卸下。 */
  bagFull: boolean;
}

function toCss(color: number): string {
  return `#${color.toString(16).padStart(6, "0")}`;
}

function statLines(content: ContentDb, stats: StatBlock, onlyNonZero: boolean): StatLine[] {
  return STAT_KEYS.filter((key) => !onlyNonZero || stats[key] !== 0).map((key) => ({
    key,
    label: content.text(`ui.stat.${key}`),
    value: stats[key],
  }));
}

/** 物品的显示内容。定义已不存在时为 null（存档清理之后不会出现，界面上当空格画）。 */
export function itemView(content: ContentDb, item: ItemInstance): ItemView | null {
  const def = content.items[item.defId];
  if (!def || !def.qualities[item.quality]) return null;
  return {
    defId: item.defId,
    quality: item.quality,
    name: itemName(content, item),
    qualityLabel: qualityName(content, item),
    color: QUALITY_TEXT_COLOR[item.quality],
    iconId: def.iconId,
    slot: def.slot,
    slotLabel: content.text(`ui.slot.${def.slot}`),
    stats: statLines(content, itemStats(content, item), true),
    sellPrice: sellPrice(content, item),
  };
}

/** 带品质标注的名称："礁刃（精良）"。 */
export function itemLabel(content: ContentDb, view: ItemView): string {
  return content
    .text("ui.item.label")
    .replace("{item}", view.name)
    .replace("{quality}", view.qualityLabel);
}

/** 属性的显示："+3 强度"；角色属性不带加号。 */
export function statText(line: StatLine, signed: boolean): string {
  const value = signed && line.value > 0 ? `+${line.value}` : String(line.value);
  return `${value} ${line.label}`;
}

/**
 * 背包与装备界面的数据。shop 不为 null（在商人处打开了出售界面）时是出售模式，
 * shop.name 是商人名字，用在提示里。
 */
export function inventoryModel(
  content: ContentDb,
  state: GameState,
  shop: { npcId: number; name: string } | null,
): InventoryModel {
  const player = state.player;
  const slots = player.inventory.map((item) => (item ? itemView(content, item) : null));
  const used = player.inventory.filter((item) => item !== null).length;
  const hint = shop
    ? content.text("ui.bag.hint.sell").replace("{name}", shop.name)
    : content.text("ui.bag.hint.equip");
  return {
    mode: shop ? "sell" : "equip",
    shopNpcId: shop?.npcId ?? null,
    hint,
    slots,
    equipment: SLOTS.map((slot) => {
      const item = player.equipment[slot];
      return {
        slot,
        label: content.text(`ui.slot.${slot}`),
        item: item ? itemView(content, item) : null,
      };
    }),
    stats: statLines(
      content,
      playerStats(content, player.classId, player.level, player.equipment),
      false,
    ),
    gold: player.gold,
    goldText: content.text("ui.bag.gold").replace("{gold}", String(player.gold)),
    usedText: `${used}/${player.inventory.length}`,
    bagFull: firstFreeSlot(player.inventory) < 0,
  };
}

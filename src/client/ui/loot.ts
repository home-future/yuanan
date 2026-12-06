import type { ContentDb } from "../../content";
import {
  distance,
  type GameState,
  type ItemInstance,
  type LootObject,
  type Quality,
} from "../../sim";

/**
 * 掉落与背包的界面数据（M1-12）。背包界面本身是 M1-13；这里只给拾取提示、背包占用与金币的一行摘要，
 * 以及 F 键拾取时选哪一个掉落物。纯函数，不碰 Phaser，可单测。
 */

/** 掉落物脚下微光的颜色，按品质：普通灰白、精良绿、稀有蓝（品质的文字标注在提示里，不只靠颜色）。 */
export const LOOT_GLOW_COLOR: Record<Quality, number> = {
  common: 0xe8e4d8,
  fine: 0x4fd06a,
  rare: 0x4f8cff,
};

/** 物品的显示名，例如"礁刃"。 */
export function itemName(content: ContentDb, item: ItemInstance): string {
  const def = content.items[item.defId];
  return def ? content.text(def.nameKey) : item.defId;
}

/** 品质的文字标注（普通、精良、稀有）。 */
export function qualityName(content: ContentDb, item: ItemInstance): string {
  return content.text(`ui.quality.${item.quality}`);
}

/** 拾取提示："拾取：礁刃（精良）"。 */
export function pickedText(content: ContentDb, item: ItemInstance): string {
  return content
    .text("ui.loot.picked")
    .replace("{item}", itemName(content, item))
    .replace("{quality}", qualityName(content, item));
}

/** 出售提示："出售礁刃（精良），获得 15 金币"。 */
export function soldText(content: ContentDb, item: ItemInstance, gold: number): string {
  return content
    .text("ui.loot.sold")
    .replace("{item}", itemName(content, item))
    .replace("{quality}", qualityName(content, item))
    .replace("{gold}", String(gold));
}

/** 背包摘要："背包 3/20 金币 15"。 */
export function bagSummary(content: ContentDb, state: GameState): string {
  const inventory = state.player.inventory;
  const used = inventory.filter((slot) => slot !== null).length;
  return content
    .text("ui.bag.summary")
    .replace("{used}", String(used))
    .replace("{size}", String(inventory.length))
    .replace("{gold}", String(state.player.gold));
}

/** 地上的掉落物，按 id 升序（掉落先后）。 */
export function lootObjects(state: GameState): LootObject[] {
  return state.groundObjects.filter((o): o is LootObject => o.kind === "loot");
}

/**
 * F 键拾取的对象：离玩家最近的掉落物（距离相同取先掉的）。没有掉落物时为 null。
 * 不在这里判断距离和背包是否已满，交给规则层拒绝并给出提示（太远、背包已满）。
 */
export function nearestLoot(state: GameState): LootObject | null {
  let best: LootObject | null = null;
  let bestDist = Infinity;
  for (const obj of lootObjects(state)) {
    const d = distance(state.player.pos, obj.pos);
    if (d < bestDist) {
      best = obj;
      bestDist = d;
    }
  }
  return best;
}

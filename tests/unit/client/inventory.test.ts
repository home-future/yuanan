import { describe, expect, it } from "vitest";
import { buildContentDb, QUALITIES } from "../../../src/content";
import {
  inventoryModel,
  itemLabel,
  itemView,
  QUALITY_TEXT_COLOR,
  statText,
} from "../../../src/client/ui/inventory";
import { createNewGame, equipItem, itemStats, playerStats, sellPrice } from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";

const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));

function game() {
  return createNewGame(content, {
    mapId: "lighthouse-bay",
    classId: "tide-warden",
    name: "界面",
    seed: 1,
    level: 4,
  });
}

describe("背包与装备界面的数据（M1-13）", () => {
  it("三个品质的名称颜色互不相同，并有文字标注品质", () => {
    const colors = new Set(QUALITIES.map((q) => QUALITY_TEXT_COLOR[q]));
    expect(colors.size).toBe(3);
    const labels = QUALITIES.map((quality) => {
      const view = itemView(content, { defId: "reef-blade", quality });
      if (!view) throw new Error("没有礁刃");
      expect(view.color).toBe(QUALITY_TEXT_COLOR[quality]);
      return itemLabel(content, view);
    });
    expect(labels).toEqual(["礁刃（普通）", "礁刃（精良）", "礁刃（稀有）"]);
  });

  it("物品提示：部位、非零属性、出售价", () => {
    const item = { defId: "kelp-vest", quality: "rare" } as const;
    const view = itemView(content, item);
    expect(view?.slotLabel).toBe("胸甲");
    expect(view?.qualityLabel).toBe("稀有");
    const s = itemStats(content, item);
    expect(view?.stats.map((l) => statText(l, true))).toEqual([
      `+${s.maxHp} 生命`,
      `+${s.armor} 护甲`,
      `+${s.resist} 抗性`,
    ]);
    expect(view?.sellPrice).toBe(sellPrice(content, item));
    expect(itemView(content, { defId: "no-such-item", quality: "common" })).toBeNull();
  });

  it("20 格背包、5 个装备栏、角色属性随装备变化", () => {
    const state = game();
    const p = state.player;
    p.inventory[2] = { defId: "shell-helm", quality: "fine" };
    p.gold = 12;
    let model = inventoryModel(content, state, null);
    expect(model.mode).toBe("equip");
    expect(model.slots).toHaveLength(20);
    expect(model.slots[2]?.name).toBe("贝壳盔");
    expect(model.equipment.map((e) => e.label)).toEqual(["武器", "头部", "胸甲", "腿部", "饰品"]);
    expect(model.equipment.every((e) => e.item === null)).toBe(true);
    expect(model.usedText).toBe("1/20");
    expect(model.goldText).toBe("金币 12");
    const base = playerStats(content, p.classId, p.level);
    expect(model.stats.find((s) => s.key === "power")?.value).toBe(base.power);

    const blade = { defId: "reef-blade", quality: "rare" } as const;
    equipItem(p, content, "weapon", blade);
    model = inventoryModel(content, state, null);
    expect(model.equipment[0]?.item?.name).toBe("礁刃");
    expect(model.stats.find((s) => s.key === "power")?.value).toBe(
      base.power + itemStats(content, blade).power,
    );
  });

  it("在商人处是出售模式，提示写商人名字；背包满时标出", () => {
    const state = game();
    const model = inventoryModel(content, state, { npcId: 40, name: "祁铁" });
    expect(model.mode).toBe("sell");
    expect(model.shopNpcId).toBe(40);
    expect(model.hint).toBe("点选物品卖给祁铁");
    expect(model.bagFull).toBe(false);
    state.player.inventory.fill({ defId: "shell-helm", quality: "common" });
    expect(inventoryModel(content, state, null).bagFull).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { buildContentDb } from "../../../src/content";
import { bagSummary, nearestLoot, pickedText, soldText } from "../../../src/client/ui/loot";
import { createNewGame, type GameState, type LootObject } from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";

const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));

function game(): GameState {
  return createNewGame(content, {
    mapId: "lighthouse-bay",
    classId: "mist-mage",
    name: "界面",
    seed: 1,
    level: 4,
  });
}

function loot(id: number, x: number, y: number): LootObject {
  return {
    kind: "loot",
    id,
    item: { defId: "reef-blade", quality: "fine" },
    pos: { x, y },
    sourceId: 2,
    droppedAt: 0,
  };
}

describe("掉落与背包的界面数据", () => {
  it("拾取和出售提示写出物品名和品质文字", () => {
    expect(pickedText(content, { defId: "reef-blade", quality: "fine" })).toBe(
      "拾取：礁刃（精良）",
    );
    expect(soldText(content, { defId: "shell-helm", quality: "rare" }, 40)).toBe(
      "出售贝壳盔（稀有），获得 40 金币",
    );
  });

  it("背包摘要显示占用格数和金币", () => {
    const state = game();
    expect(bagSummary(content, state)).toBe("背包 0/20　金币 0");
    state.player.inventory[0] = { defId: "reef-blade", quality: "common" };
    state.player.inventory[5] = { defId: "kelp-vest", quality: "rare" };
    state.player.gold = 25;
    expect(bagSummary(content, state)).toBe("背包 2/20　金币 25");
  });

  it("F 键拾取选最近的掉落物，忽略陷阱；没有掉落物时为 null", () => {
    const state = game();
    expect(nearestLoot(state)).toBeNull();
    const { x, y } = state.player.pos;
    state.groundObjects.push(
      {
        kind: "trap",
        id: 50,
        trapId: "tripwire",
        skillId: "tripwire-trap",
        ownerId: 1,
        pos: { x, y },
        placedAt: 0,
        expiresAt: 1000,
      },
      loot(51, x + 3, y),
      loot(52, x + 1, y),
    );
    expect(nearestLoot(state)?.id).toBe(52);
  });
});

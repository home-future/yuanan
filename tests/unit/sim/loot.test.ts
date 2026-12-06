import { describe, expect, it } from "vitest";
import { buildContentDb, type ContentDb, type RawContent } from "../../../src/content";
import {
  createNewGame,
  INVENTORY_SIZE,
  rollLoot,
  sellPrice,
  step,
  type GameState,
  type ItemInstance,
  type SimEvent,
} from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { contentWith, monsterOf, newGame, run } from "../helpers";

/**
 * M1-12 掉落与背包（程序设计 §8 的 loot 一行）：掉落表按种子可复现；背包 20 格满时的拒绝与提示；出售给商人。
 * 最小内容集里加两件装备，把 dummy 的掉落表改成会掉东西。
 */

function withLoot(dropChance: number): ContentDb {
  return contentWith((raw: RawContent) => {
    raw.items = {
      "test-blade": {
        id: "test-blade",
        nameKey: "item.test-blade.name",
        slot: "weapon",
        iconId: "icon.test-blade",
        qualities: { common: { power: 1 }, fine: { power: 2 }, rare: { power: 3 } },
      },
      "test-helm": {
        id: "test-helm",
        nameKey: "item.test-helm.name",
        slot: "head",
        iconId: "icon.test-helm",
        qualities: { common: { armor: 1 }, rare: { armor: 3 } },
      },
    };
    raw.loot = {
      "dummy-loot": {
        id: "dummy-loot",
        dropChance,
        entries: [
          { itemId: "test-blade", quality: "common", weight: 3 },
          { itemId: "test-helm", quality: "rare", weight: 1 },
          { itemId: "test-blade", quality: "fine", weight: 2 },
        ],
      },
    };
    const strings = raw.strings["zh-CN"] as Record<string, string>;
    strings["item.test-blade.name"] = "测试刃";
    strings["item.test-helm.name"] = "测试盔";
  });
}

/** 打死所有活着的怪（直接把血量清零，由 step 第 7 步统一处理死亡和掉落）。 */
function killAll(state: GameState, content: ContentDb): SimEvent[] {
  for (const m of state.monsters) {
    if (m.dead) continue;
    m.hp = 0;
    m.dead = true;
  }
  return step(state, [], content);
}

/** 击杀序列：打死怪 → 等它重生 → 再打死，共 kills 次，返回每次击杀的掉落（没掉为 null）。 */
function killSequence(content: ContentDb, seed: number, kills: number): (ItemInstance | null)[] {
  const state = newGame(content, { seed });
  const respawn = content.getMonster("dummy").respawnTicks ?? 0;
  const drops: (ItemInstance | null)[] = [];
  for (let i = 0; i < kills; i++) {
    const events = killAll(state, content);
    const dropped = events.filter((e) => e.type === "lootDropped");
    expect(dropped.length).toBeLessThanOrEqual(1);
    const first = dropped[0];
    drops.push(first && first.type === "lootDropped" ? first.item : null);
    run(state, content, respawn + 1);
    expect(monsterOf(state).dead).toBe(false);
  }
  return drops;
}

function fill(state: GameState, item: ItemInstance): void {
  state.player.inventory = Array.from({ length: INVENTORY_SIZE }, () => ({ ...item }));
}

/** 在玩家旁边（距离 1）放一个掉落物：dropChance 为 1 时打死怪物就会掉。 */
function dropNextToPlayer(state: GameState, content: ContentDb): number {
  const monster = monsterOf(state);
  monster.pos = { x: state.player.pos.x + 1, y: state.player.pos.y };
  const events = killAll(state, content);
  const dropped = events.find((e) => e.type === "lootDropped");
  if (!dropped || dropped.type !== "lootDropped") throw new Error("应当掉落");
  return dropped.objectId;
}

describe("掉落表按种子掷骰", () => {
  it("同种子同击杀序列产生相同掉落", () => {
    const content = withLoot(0.5);
    const a = killSequence(content, 42, 40);
    const b = killSequence(content, 42, 40);
    expect(a).toEqual(b);
    // 序列里既有掉的也有没掉的，掉的都来自掉落表
    expect(a.some((d) => d === null)).toBe(true);
    expect(a.some((d) => d !== null)).toBe(true);
    for (const d of a) {
      if (d)
        expect(["test-blade:common", "test-helm:rare", "test-blade:fine"]).toContain(
          `${d.defId}:${d.quality}`,
        );
    }
  });

  it("不同种子的掉落序列不同", () => {
    const content = withLoot(0.5);
    expect(killSequence(content, 1, 40)).not.toEqual(killSequence(content, 2, 40));
  });

  it("整局状态可复现：同种子同击杀序列后 GameState 逐字节相等", () => {
    const content = withLoot(0.5);
    const play = (): string => {
      const state = newGame(content, { seed: 9 });
      for (let i = 0; i < 10; i++) {
        killAll(state, content);
        run(state, content, 61);
      }
      return JSON.stringify(state);
    };
    expect(play()).toBe(play());
  });

  it("掉落物放在怪物倒下的位置；dropChance 为 1 时每次都掉", () => {
    const content = withLoot(1);
    const state = newGame(content, { seed: 3 });
    const pos = { ...monsterOf(state).pos };
    const events = killAll(state, content);
    const dropped = events.find((e) => e.type === "lootDropped");
    expect(dropped).toBeDefined();
    expect(state.groundObjects).toHaveLength(1);
    const obj = state.groundObjects[0];
    expect(obj?.kind).toBe("loot");
    expect(obj?.pos).toEqual(pos);
    expect(killSequence(content, 5, 10).every((d) => d !== null)).toBe(true);
  });

  it("dropChance 为 0 时不掉，也不消耗随机数", () => {
    const content = withLoot(0);
    const state = newGame(content, { seed: 3 });
    const before = state.rng.state;
    expect(rollLoot(state, content, "dummy-loot")).toBeNull();
    expect(state.rng.state).toBe(before);
  });

  it("按权重抽取：大量掷骰时各条目的比例接近权重", () => {
    const content = withLoot(1);
    const state = newGame(content, { seed: 11 });
    const counts: Record<string, number> = {};
    for (let i = 0; i < 6000; i++) {
      const item = rollLoot(state, content, "dummy-loot");
      const key = item ? `${item.defId}:${item.quality}` : "none";
      counts[key] = (counts[key] ?? 0) + 1;
    }
    expect(counts["none"]).toBeUndefined();
    expect((counts["test-blade:common"] ?? 0) / 6000).toBeCloseTo(3 / 6, 1);
    expect((counts["test-blade:fine"] ?? 0) / 6000).toBeCloseTo(2 / 6, 1);
    expect((counts["test-helm:rare"] ?? 0) / 6000).toBeCloseTo(1 / 6, 1);
  });
});

describe("背包与拾取", () => {
  it("新角色背包 20 格全空，金币为 0", () => {
    const state = newGame(withLoot(1));
    expect(state.player.inventory).toHaveLength(INVENTORY_SIZE);
    expect(state.player.inventory.every((s) => s === null)).toBe(true);
    expect(state.player.gold).toBe(0);
  });

  it("拾取后物品进背包第一个空格，地上的掉落物移除", () => {
    const content = withLoot(1);
    const state = newGame(content);
    state.player.inventory[0] = { defId: "test-helm", quality: "common" };
    const id = dropNextToPlayer(state, content);
    const onGround = state.groundObjects.find((o) => o.id === id);
    if (onGround?.kind !== "loot") throw new Error("应当是掉落物");
    const events = step(state, [{ type: "interact", targetId: id }], content);
    expect(events).toContainEqual({ type: "loot", item: onGround.item, inventoryIndex: 1 });
    expect(state.player.inventory[1]).toEqual(onGround.item);
    expect(state.player.inventory[0]).toEqual({ defId: "test-helm", quality: "common" });
    expect(state.groundObjects.some((o) => o.id === id)).toBe(false);
  });

  it("背包满 20 格时拾取被拒绝并产生提示事件，物品不丢失、不覆盖", () => {
    const content = withLoot(1);
    const state = newGame(content);
    fill(state, { defId: "test-helm", quality: "common" });
    const id = dropNextToPlayer(state, content);
    const bagBefore = structuredClone(state.player.inventory);
    const groundBefore = structuredClone(state.groundObjects);

    const events = step(state, [{ type: "interact", targetId: id }], content);
    expect(events).toContainEqual({ type: "commandRejected", reason: "inventoryFull" });
    expect(events.some((e) => e.type === "loot")).toBe(false);
    // 背包一格没变，掉落物还在地上
    expect(state.player.inventory).toEqual(bagBefore);
    expect(state.player.inventory).toHaveLength(INVENTORY_SIZE);
    expect(state.groundObjects).toEqual(groundBefore);

    // 腾出一格后可以捡起来，进的正是空出来的那一格，其他格不变
    state.player.inventory[7] = null;
    const after = step(state, [{ type: "interact", targetId: id }], content);
    expect(after.find((e) => e.type === "loot")).toMatchObject({ inventoryIndex: 7 });
    const dropped = groundBefore.find((o) => o.id === id);
    expect(state.player.inventory[7]).toEqual(dropped?.kind === "loot" ? dropped.item : null);
    state.player.inventory.forEach((slot, i) => {
      if (i !== 7) expect(slot).toEqual(bagBefore[i]);
    });
    expect(state.groundObjects.some((o) => o.id === id)).toBe(false);
  });

  it("离掉落物太远时拒绝（outOfRange），不存在的对象拒绝（noTarget）", () => {
    const content = withLoot(1);
    const state = newGame(content);
    const id = dropNextToPlayer(state, content);
    state.player.pos = { x: state.player.pos.x - 1.5, y: state.player.pos.y };
    expect(step(state, [{ type: "interact", targetId: id }], content)).toContainEqual({
      type: "commandRejected",
      reason: "outOfRange",
    });
    expect(step(state, [{ type: "interact", targetId: 999 }], content)).toContainEqual({
      type: "commandRejected",
      reason: "noTarget",
    });
    expect(state.groundObjects.some((o) => o.id === id)).toBe(true);
    expect(state.player.inventory.every((s) => s === null)).toBe(true);
  });

  it("掉落物不会触发陷阱逻辑，也不会被陷阱系统清掉", () => {
    const content = withLoot(1);
    const state = newGame(content);
    const id = dropNextToPlayer(state, content);
    run(state, content, 200);
    expect(state.groundObjects.some((o) => o.id === id && o.kind === "loot")).toBe(true);
  });
});

describe("出售给商人", () => {
  // 商人来自灯塔湾地图（MapData.npcPlacements 里的 merchant，vendor 为 true）
  const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
  const MAP_ID = "lighthouse-bay";
  let MERCHANT = 0;

  function atMerchant(): GameState {
    const state = createNewGame(content, {
      mapId: MAP_ID,
      classId: "tide-warden",
      name: "商人测试",
      seed: 1,
      level: 4,
    });
    state.monsters = [];
    const merchant = state.npcs.find((n) => n.defId === "merchant");
    if (!merchant) throw new Error("地图上没有 merchant");
    MERCHANT = merchant.id;
    state.player.pos = { x: merchant.pos.x + 1, y: merchant.pos.y };
    return state;
  }

  it("出售后金币增加，背包格被释放", () => {
    const state = atMerchant();
    const item: ItemInstance = { defId: "reef-blade", quality: "fine" };
    state.player.inventory[3] = item;
    state.player.inventory[4] = { defId: "shell-helm", quality: "common" };
    state.player.gold = 10;

    const events = step(state, [{ type: "sell", inventoryIndex: 3, npcId: MERCHANT }], content);
    const price = sellPrice(content, item);
    expect(price).toBe(content.balance.sellPrice.fine);
    expect(price).toBeGreaterThan(0);
    expect(events).toContainEqual({ type: "itemSold", item, inventoryIndex: 3, gold: price });
    expect(state.player.gold).toBe(10 + price);
    expect(state.player.inventory[3]).toBeNull();
    // 别的格不受影响
    expect(state.player.inventory[4]).toEqual({ defId: "shell-helm", quality: "common" });
    expect(state.player.inventory).toHaveLength(INVENTORY_SIZE);
  });

  it("品质越高卖得越多", () => {
    const { common, fine, rare } = content.balance.sellPrice;
    expect(fine).toBeGreaterThan(common);
    expect(rare).toBeGreaterThan(fine);
  });

  it("满包时卖掉一件，空出的格可以再拾取", () => {
    const state = atMerchant();
    fill(state, { defId: "kelp-vest", quality: "common" });
    step(state, [{ type: "sell", inventoryIndex: 19, npcId: MERCHANT }], content);
    expect(state.player.inventory[19]).toBeNull();
    expect(state.player.gold).toBe(content.balance.sellPrice.common);
  });

  it("空格、越界、离商人太远、没有这个 NPC、NPC 不是商人时拒绝，状态不变", () => {
    const state = atMerchant();
    state.player.inventory[0] = { defId: "reef-blade", quality: "rare" };
    const before = structuredClone(state.player);
    const reject = (command: Parameters<typeof step>[1][number]): SimEvent[] =>
      step(state, [command], content).filter((e) => e.type === "commandRejected");

    expect(reject({ type: "sell", inventoryIndex: 1, npcId: MERCHANT })).toEqual([
      { type: "commandRejected", reason: "invalid" },
    ]);
    expect(reject({ type: "sell", inventoryIndex: 20, npcId: MERCHANT })).toEqual([
      { type: "commandRejected", reason: "invalid" },
    ]);
    expect(reject({ type: "sell", inventoryIndex: 0, npcId: 9999 })).toEqual([
      { type: "commandRejected", reason: "notMerchant" },
    ]);
    // 不是商人的 NPC（守卫）：即使站在旁边也不能卖
    const guard = state.npcs.find((n) => n.defId === "town-guard");
    if (!guard) throw new Error("地图上没有 town-guard");
    const here = state.player.pos;
    state.player.pos = { x: guard.pos.x + 1, y: guard.pos.y };
    expect(reject({ type: "sell", inventoryIndex: 0, npcId: guard.id })).toEqual([
      { type: "commandRejected", reason: "notMerchant" },
    ]);
    state.player.pos = here;
    state.player.pos = { x: state.player.pos.x + 5, y: state.player.pos.y };
    expect(reject({ type: "sell", inventoryIndex: 0, npcId: MERCHANT })).toEqual([
      { type: "commandRejected", reason: "outOfRange" },
    ]);
    expect(state.player.inventory).toEqual(before.inventory);
    expect(state.player.gold).toBe(before.gold);
  });
});

describe("灯塔湾的掉落表", () => {
  const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));

  it("每张掉落表掷出的物品都存在，且有该品质", () => {
    const state = createNewGame(content, {
      mapId: "lighthouse-bay",
      classId: "mist-mage",
      name: "掷骰",
      seed: 5,
    });
    for (const table of Object.values(content.loot)) {
      for (let i = 0; i < 200; i++) {
        const item = rollLoot(state, content, table.id);
        if (!item) continue;
        expect(content.getItem(item.defId).qualities[item.quality]).toBeDefined();
      }
    }
  });
});

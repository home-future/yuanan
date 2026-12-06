import { describe, expect, it } from "vitest";
import { validateContent, type ContentDb, type RawContent } from "../../../src/content";
import {
  questStatus,
  step,
  type Command,
  type GameState,
  type ItemInstance,
  type SimEvent,
} from "../../../src/sim";
import { contentWith, fixtureRaw, newGame } from "../helpers";

/**
 * M1-15 任务状态机（程序设计 §8 的 quests 一行）：接取、进行、完成、交付；前置任务与等级；
 * 击杀与收集目标；奖励；采集点交互；背包满时的奖励处理。
 * 最小内容集上加一个任务发布人、两件物品、一个采集点和三个任务；dummy 必掉一个贝壳。
 */

const TILE = 32;

function questRaw(raw: RawContent): void {
  raw.items = {
    "test-blade": {
      id: "test-blade",
      nameKey: "item.test-blade.name",
      slot: "weapon",
      iconId: "icon.test-blade",
      qualities: { common: { power: 1 }, fine: { power: 2 } },
    },
    "test-shell": {
      id: "test-shell",
      nameKey: "item.test-shell.name",
      slot: "trinket",
      iconId: "icon.test-shell",
      qualities: { common: { resist: 1 } },
    },
  };
  raw.loot = {
    "dummy-loot": {
      id: "dummy-loot",
      dropChance: 1,
      entries: [{ itemId: "test-shell", quality: "common", weight: 1 }],
    },
  };
  raw.npcs = {
    giver: {
      id: "giver",
      nameKey: "npc.giver.name",
      titleKey: "npc.giver.title",
      spriteId: "npc-giver",
      vendor: false,
      dialogue: [
        {
          id: "hello",
          textKey: "npc.giver.hello",
          choices: [{ id: "bye", textKey: "npc.giver.bye" }],
        },
      ],
    },
    other: {
      id: "other",
      nameKey: "npc.other.name",
      titleKey: "npc.other.title",
      spriteId: "npc-other",
      vendor: false,
      dialogue: [
        {
          id: "hello",
          textKey: "npc.giver.hello",
          choices: [{ id: "bye", textKey: "npc.giver.bye" }],
        },
      ],
    },
  };
  const quest = (id: string, extra: Record<string, unknown>) => ({
    id,
    nameKey: `quest.${id}.name`,
    line: "test",
    giverNpcId: "giver",
    turnInNpcId: "giver",
    requiresLevel: 1,
    requiresQuestIds: [],
    rewards: { xp: 0, gold: 0, itemIds: [] },
    dialogueKeys: {
      offer: `quest.${id}.offer`,
      progress: `quest.${id}.progress`,
      complete: `quest.${id}.complete`,
    },
    ...extra,
  });
  raw.quests = {
    "q-kill": quest("q-kill", {
      type: "kill",
      objectives: [{ kind: "kill", monsterId: "dummy", count: 2 }],
      rewards: { xp: 20, gold: 7, itemIds: ["test-blade"] },
    }),
    "q-collect": quest("q-collect", {
      type: "collect",
      requiresQuestIds: ["q-kill"],
      objectives: [{ kind: "collect", itemId: "test-shell", count: 2 }],
      rewards: { xp: 10, gold: 3, itemIds: ["test-blade"] },
    }),
    "q-high": quest("q-high", {
      type: "kill",
      requiresLevel: 5,
      objectives: [{ kind: "kill", monsterId: "dummy", count: 1 }],
    }),
  };
  const strings = raw.strings["zh-CN"] as Record<string, string>;
  for (const key of [
    "item.test-blade.name",
    "item.test-shell.name",
    "npc.giver.name",
    "npc.giver.title",
    "npc.giver.hello",
    "npc.giver.bye",
    "npc.other.name",
    "npc.other.title",
  ]) {
    strings[key] = key;
  }
  for (const id of Object.keys(raw.quests)) {
    for (const part of ["name", "offer", "progress", "complete"])
      strings[`quest.${id}.${part}`] = id;
  }
  // 地图：发布人在玩家左边 1 格，另一个 NPC 在右下，采集点在玩家上方 1 格（玩家在 (2.5, 4.5)）
  const map = raw.maps["arena"] as { layers: Record<string, unknown>[] };
  map.layers.push(
    {
      id: 10,
      name: "npcs",
      type: "objectgroup",
      objects: [npcObject(11, "giver", 1.5, 4.5), npcObject(12, "other", 3.5, 5.5)],
    },
    {
      id: 11,
      name: "gather",
      type: "objectgroup",
      objects: [
        {
          id: 13,
          name: "shell-1",
          type: "gather",
          point: true,
          x: 2.5 * TILE,
          y: 3.5 * TILE,
          properties: [{ name: "itemId", type: "string", value: "test-shell" }],
        },
      ],
    },
  );
}

function npcObject(id: number, npcId: string, x: number, y: number): Record<string, unknown> {
  return {
    id,
    name: npcId,
    type: "npc",
    point: true,
    x: x * TILE,
    y: y * TILE,
    properties: [{ name: "npcId", type: "string", value: npcId }],
  };
}

const content: ContentDb = contentWith(questRaw);

function game(level = 3): GameState {
  return newGame(content, { level });
}

function npcId(state: GameState, defId: string): number {
  const npc = state.npcs.find((n) => n.defId === defId);
  if (!npc) throw new Error(`没有 ${defId}`);
  return npc.id;
}

function tick(state: GameState, commands: Command[] = []): SimEvent[] {
  return step(state, commands, content);
}

function accept(state: GameState, questId: string, npc = "giver"): SimEvent[] {
  return tick(state, [{ type: "acceptQuest", questId, npcId: npcId(state, npc) }]);
}

function turnIn(state: GameState, questId: string, npc = "giver"): SimEvent[] {
  return tick(state, [{ type: "turnInQuest", questId, npcId: npcId(state, npc) }]);
}

function rejected(events: SimEvent[]): string[] {
  return events.flatMap((e) => (e.type === "commandRejected" ? [e.reason] : []));
}

/** 把唯一的 dummy 打死（直接清零血量，由 step 第 7 步处理死亡），然后让它立刻重生。 */
function killDummy(state: GameState): SimEvent[] {
  const monster = state.monsters[0];
  if (!monster) throw new Error("没有怪物");
  monster.hp = 0;
  monster.dead = true;
  const events = tick(state);
  // 下一次击杀不必等重生
  monster.dead = false;
  monster.respawnAt = null;
  monster.hp = monster.maxHp;
  monster.ai = "idle";
  return events;
}

function fillBag(state: GameState): void {
  state.player.inventory = state.player.inventory.map(
    (slot): ItemInstance => slot ?? { defId: "test-blade", quality: "fine" },
  );
}

function countOf(state: GameState, defId: string): number {
  return state.player.inventory.filter((s) => s?.defId === defId).length;
}

describe("任务内容", () => {
  it("引用完整性：怪物、物品、NPC、前置任务与文字键都要存在", () => {
    const raw = structuredClone(fixtureRaw());
    questRaw(raw);
    const q = raw.quests["q-kill"] as Record<string, unknown>;
    q["objectives"] = [{ kind: "kill", monsterId: "ghost", count: 1 }];
    q["turnInNpcId"] = "nobody";
    q["requiresQuestIds"] = ["q-missing"];
    q["rewards"] = { xp: 0, gold: 0, itemIds: ["no-item"] };
    q["nameKey"] = "quest.no.key";
    const result = validateContent(raw);
    expect(result.ok).toBe(false);
    const text = result.errors.join("\n");
    for (const part of ["ghost", "nobody", "q-missing", "no-item", "quest.no.key"]) {
      expect(text).toContain(part);
    }
  });

  it("目标类型必须和任务类型一致", () => {
    const raw = structuredClone(fixtureRaw());
    questRaw(raw);
    (raw.quests["q-kill"] as Record<string, unknown>)["objectives"] = [
      { kind: "collect", itemId: "test-shell", count: 1 },
    ];
    const result = validateContent(raw);
    expect(result.errors.join("\n")).toContain("kill 类任务的目标不能是 collect");
  });

  it("新游戏的任务日志是空的，采集点按地图生成", () => {
    const state = game();
    expect(state.quests).toEqual({ active: [], completed: [] });
    expect(state.gatherPoints).toHaveLength(1);
    expect(state.gatherPoints[0]).toMatchObject({ pointId: "shell-1", itemId: "test-shell" });
    expect(questStatus(state, content, "q-kill")).toBe("available");
  });
});

describe("击杀任务", () => {
  it("随击杀事件推进，完成后才能交付", () => {
    const state = game();
    const accepted = accept(state, "q-kill");
    expect(accepted).toContainEqual({ type: "questUpdated", questId: "q-kill", status: "active" });
    expect(questStatus(state, content, "q-kill")).toBe("active");

    // 没完成时交付被拒
    expect(rejected(turnIn(state, "q-kill"))).toEqual(["questNotReady"]);

    const first = killDummy(state);
    expect(first).toContainEqual({ type: "questUpdated", questId: "q-kill", status: "active" });
    expect(state.quests.active[0]?.progress).toEqual({ objectiveIndex: 0, count: 1 });
    expect(rejected(turnIn(state, "q-kill"))).toEqual(["questNotReady"]);

    const second = killDummy(state);
    expect(second).toContainEqual({ type: "questUpdated", questId: "q-kill", status: "ready" });
    expect(questStatus(state, content, "q-kill")).toBe("ready");

    const goldBefore = state.player.gold;
    const xpBefore = state.player.xp;
    const events = turnIn(state, "q-kill");
    expect(rejected(events)).toEqual([]);
    expect(events).toContainEqual({ type: "questUpdated", questId: "q-kill", status: "turnedIn" });
    expect(events).toContainEqual({ type: "saveRequested", reason: "turnIn" });
    expect(questStatus(state, content, "q-kill")).toBe("turnedIn");
    expect(state.quests).toEqual({ active: [], completed: ["q-kill"] });
    // 奖励：经验、金币、物品（最低品质）
    expect(state.player.gold).toBe(goldBefore + 7);
    expect(state.player.xp).toBe(xpBefore + 20);
    expect(state.player.inventory).toContainEqual({ defId: "test-blade", quality: "common" });
  });

  it("接取之前的击杀不算", () => {
    const state = game();
    killDummy(state);
    accept(state, "q-kill");
    expect(state.quests.active[0]?.progress).toEqual({ objectiveIndex: 0, count: 0 });
  });

  it("只在发布人身边、对发布人才能接取", () => {
    const state = game();
    expect(rejected(accept(state, "q-kill", "other"))).toEqual(["wrongNpc"]);
    state.player.pos = { x: 5.5, y: 4.5 };
    expect(rejected(accept(state, "q-kill"))).toEqual(["outOfRange"]);
    expect(state.quests.active).toEqual([]);
  });
});

describe("收集任务", () => {
  function readyForCollect(): GameState {
    const state = game();
    accept(state, "q-kill");
    killDummy(state);
    killDummy(state);
    turnIn(state, "q-kill");
    // 击杀时掉在地上的贝壳清掉，背包清空，只看收集任务自己的进度
    state.groundObjects = [];
    state.player.inventory = state.player.inventory.map(() => null);
    accept(state, "q-collect");
    expect(questStatus(state, content, "q-collect")).toBe("active");
    return state;
  }

  it("随拾取推进", () => {
    const state = readyForCollect();
    killDummy(state);
    const drop = state.groundObjects.find((o) => o.kind === "loot");
    expect(drop).toBeDefined();
    const events = tick(state, [{ type: "interact", targetId: drop?.id ?? -1 }]);
    expect(events.some((e) => e.type === "loot")).toBe(true);
    expect(events).toContainEqual({ type: "questUpdated", questId: "q-collect", status: "active" });
    expect(state.quests.active[0]?.progress).toEqual({ objectiveIndex: 0, count: 1 });
  });

  it("随采集推进；采过的点要等 gatherRespawnTicks 才能再采", () => {
    const state = readyForCollect();
    const point = state.gatherPoints[0];
    if (!point) throw new Error("没有采集点");
    const events = tick(state, [{ type: "interact", targetId: point.id }]);
    expect(events.some((e) => e.type === "gathered")).toBe(true);
    expect(countOf(state, "test-shell")).toBe(1);
    expect(state.quests.active[0]?.progress).toEqual({ objectiveIndex: 0, count: 1 });

    expect(rejected(tick(state, [{ type: "interact", targetId: point.id }]))).toEqual(["notReady"]);
    expect(countOf(state, "test-shell")).toBe(1);

    state.tick = point.readyAt;
    const again = tick(state, [{ type: "interact", targetId: point.id }]);
    expect(again).toContainEqual({ type: "questUpdated", questId: "q-collect", status: "ready" });
    expect(countOf(state, "test-shell")).toBe(2);
  });

  it("背包满时采集被拒，采集点不变", () => {
    const state = readyForCollect();
    fillBag(state);
    const point = state.gatherPoints[0];
    if (!point) throw new Error("没有采集点");
    expect(rejected(tick(state, [{ type: "interact", targetId: point.id }]))).toEqual([
      "inventoryFull",
    ]);
    expect(point.readyAt).toBe(0);
    expect(state.quests.active[0]?.progress).toEqual({ objectiveIndex: 0, count: 0 });
  });

  it("交付时收走任务物品；收走后腾出的格子可以放奖励", () => {
    const state = readyForCollect();
    const point = state.gatherPoints[0];
    if (!point) throw new Error("没有采集点");
    tick(state, [{ type: "interact", targetId: point.id }]);
    state.tick = point.readyAt;
    tick(state, [{ type: "interact", targetId: point.id }]);
    fillBag(state); // 两格贝壳 + 18 格别的东西
    const events = turnIn(state, "q-collect");
    expect(rejected(events)).toEqual([]);
    expect(countOf(state, "test-shell")).toBe(0);
    expect(state.player.inventory).toContainEqual({ defId: "test-blade", quality: "common" });
    expect(questStatus(state, content, "q-collect")).toBe("turnedIn");
  });

  it("任务物品不在背包里时交付被拒，任务不变", () => {
    const state = readyForCollect();
    const point = state.gatherPoints[0];
    if (!point) throw new Error("没有采集点");
    tick(state, [{ type: "interact", targetId: point.id }]);
    state.tick = point.readyAt;
    tick(state, [{ type: "interact", targetId: point.id }]);
    expect(questStatus(state, content, "q-collect")).toBe("ready");
    state.player.inventory = state.player.inventory.map(() => null); // 例如卖掉了
    expect(rejected(turnIn(state, "q-collect"))).toEqual(["missingItems"]);
    expect(questStatus(state, content, "q-collect")).toBe("ready");
  });
});

describe("前置任务、等级与重复交付", () => {
  it("前置任务没交付时不能接取", () => {
    const state = game();
    expect(questStatus(state, content, "q-collect")).toBe("locked");
    expect(rejected(accept(state, "q-collect"))).toEqual(["questLocked"]);
    // 前置任务只接了、没交付，也不行
    accept(state, "q-kill");
    killDummy(state);
    killDummy(state);
    expect(rejected(accept(state, "q-collect"))).toEqual(["questLocked"]);
    turnIn(state, "q-kill");
    expect(questStatus(state, content, "q-collect")).toBe("available");
    expect(rejected(accept(state, "q-collect"))).toEqual([]);
  });

  it("等级不够时不能接取", () => {
    const low = game(4);
    expect(questStatus(low, content, "q-high")).toBe("locked");
    expect(rejected(accept(low, "q-high"))).toEqual(["levelTooLow"]);
    expect(low.quests.active).toEqual([]);
    const high = game(5);
    expect(rejected(accept(high, "q-high"))).toEqual([]);
  });

  it("已交付的任务不能重复交付，也不能再接", () => {
    const state = game();
    accept(state, "q-kill");
    expect(rejected(accept(state, "q-kill"))).toEqual(["questTaken"]);
    killDummy(state);
    killDummy(state);
    turnIn(state, "q-kill");
    const gold = state.player.gold;
    const bag = structuredClone(state.player.inventory);
    expect(rejected(turnIn(state, "q-kill"))).toEqual(["questNotReady"]);
    expect(rejected(accept(state, "q-kill"))).toEqual(["questTaken"]);
    expect(state.player.gold).toBe(gold);
    expect(state.player.inventory).toEqual(bag);
    expect(state.quests.completed).toEqual(["q-kill"]);
  });
});

describe("背包满时的物品奖励", () => {
  it("交付带物品奖励的任务被拒绝，任务状态不变", () => {
    const state = game();
    accept(state, "q-kill");
    killDummy(state);
    killDummy(state);
    fillBag(state);
    const before = {
      quests: structuredClone(state.quests),
      inventory: structuredClone(state.player.inventory),
      gold: state.player.gold,
      xp: state.player.xp,
      level: state.player.level,
    };
    const events = turnIn(state, "q-kill");
    expect(rejected(events)).toEqual(["inventoryFull"]);
    expect(events.some((e) => e.type === "questUpdated" || e.type === "saveRequested")).toBe(false);
    expect({
      quests: state.quests,
      inventory: state.player.inventory,
      gold: state.player.gold,
      xp: state.player.xp,
      level: state.player.level,
    }).toEqual(before);
    expect(questStatus(state, content, "q-kill")).toBe("ready");

    // 腾出一格后可以交付
    state.player.inventory[0] = null;
    expect(rejected(turnIn(state, "q-kill"))).toEqual([]);
    expect(questStatus(state, content, "q-kill")).toBe("turnedIn");
  });
});

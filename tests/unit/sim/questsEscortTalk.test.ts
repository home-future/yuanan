import { describe, expect, it } from "vitest";
import { validateContent, type ContentDb, type RawContent } from "../../../src/content";
import {
  escortOfNpc,
  questStatus,
  step,
  type Command,
  type EscortState,
  type GameState,
  type SimEvent,
  type Vec2,
} from "../../../src/sim";
import { contentWith, fixtureRaw, newGame } from "../helpers";

/**
 * M1-16 任务类型：护送与对话（程序设计 §8 的 quests 一行）。
 * 最小内容集（arena 12×9，x = 6 的第 3–5 行是墙；玩家 (2.5, 4.5)，dummy (4.5, 4.5)）上加 5 个 NPC 和 2 个任务：
 * - q-escort：在 giver 处接取，护送 traveler 到右下角 (9.5, 6.5) 的 2 格内，到 guide 处交付；
 * - q-talk：在 giver 处接取，和 elder 对话选"转达口信"（deliver）即完成，回 giver 交付。
 *   other 的对话里也有一个 id 为 deliver 的选项，用来验证只认指定 NPC。
 */

const TILE = 32;
const DESTINATION: Vec2 = { x: 9.5, y: 6.5 };

function npcDef(id: string, dialogue: unknown[]): Record<string, unknown> {
  return {
    id,
    nameKey: `npc.${id}.name`,
    titleKey: `npc.${id}.title`,
    spriteId: `npc-${id}`,
    vendor: false,
    dialogue,
  };
}

function node(id: string, choices: { id: string; next?: string }[]): Record<string, unknown> {
  return {
    id,
    textKey: `npc.text.${id}`,
    choices: choices.map((c) => ({ ...c, textKey: `npc.choice.${c.id}` })),
  };
}

function npcObject(id: number, npcId: string, pos: Vec2): Record<string, unknown> {
  return {
    id,
    name: npcId,
    type: "npc",
    point: true,
    x: pos.x * TILE,
    y: pos.y * TILE,
    properties: [{ name: "npcId", type: "string", value: npcId }],
  };
}

function escortTalkRaw(raw: RawContent): void {
  const simple = [node("hello", [{ id: "bye" }])];
  raw.npcs = {
    giver: npcDef("giver", simple),
    traveler: npcDef("traveler", simple),
    guide: npcDef("guide", simple),
    elder: npcDef("elder", [
      node("greeting", [{ id: "ask", next: "news" }, { id: "bye" }]),
      node("news", [{ id: "deliver" }, { id: "bye-news" }]),
    ]),
    other: npcDef("other", [node("hello", [{ id: "deliver" }])]),
  };
  const quest = (id: string, extra: Record<string, unknown>) => ({
    id,
    nameKey: `quest.${id}.name`,
    line: "test",
    giverNpcId: "giver",
    turnInNpcId: "giver",
    requiresLevel: 1,
    requiresQuestIds: [],
    rewards: { xp: 10, gold: 5, itemIds: [] },
    dialogueKeys: {
      offer: `quest.${id}.offer`,
      progress: `quest.${id}.progress`,
      complete: `quest.${id}.complete`,
    },
    ...extra,
  });
  raw.quests = {
    "q-escort": quest("q-escort", {
      type: "escort",
      turnInNpcId: "guide",
      objectives: [
        { kind: "escort", npcId: "traveler", destination: DESTINATION, radius: 2, maxHp: 40 },
      ],
    }),
    "q-talk": quest("q-talk", {
      type: "talk",
      objectives: [{ kind: "talk", npcId: "elder", choiceId: "deliver" }],
    }),
  };
  const strings = raw.strings["zh-CN"] as Record<string, string>;
  for (const id of Object.keys(raw.npcs)) {
    strings[`npc.${id}.name`] = id;
    strings[`npc.${id}.title`] = id;
  }
  for (const id of ["hello", "greeting", "news"]) strings[`npc.text.${id}`] = id;
  for (const id of ["bye", "ask", "deliver", "bye-news"]) strings[`npc.choice.${id}`] = id;
  for (const id of Object.keys(raw.quests)) {
    for (const part of ["name", "offer", "progress", "complete"]) {
      strings[`quest.${id}.${part}`] = id;
    }
  }
  const map = raw.maps["arena"] as { layers: Record<string, unknown>[] };
  map.layers.push({
    id: 10,
    name: "npcs",
    type: "objectgroup",
    objects: [
      npcObject(11, "giver", { x: 1.5, y: 4.5 }),
      npcObject(12, "traveler", { x: 1.5, y: 2.5 }),
      npcObject(13, "guide", { x: 10.5, y: 7.5 }),
      npcObject(14, "elder", { x: 3.5, y: 5.5 }),
      npcObject(15, "other", { x: 2.5, y: 6.5 }),
    ],
  });
}

const content: ContentDb = contentWith(escortTalkRaw);

function npcId(state: GameState, defId: string): number {
  const npc = state.npcs.find((n) => n.defId === defId);
  if (!npc) throw new Error(`没有 ${defId}`);
  return npc.id;
}

function tick(state: GameState, commands: Command[] = []): SimEvent[] {
  return step(state, commands, content);
}

function rejected(events: SimEvent[]): string[] {
  return events.flatMap((e) => (e.type === "commandRejected" ? [e.reason] : []));
}

function accept(state: GameState, questId: string): SimEvent[] {
  return tick(state, [{ type: "acceptQuest", questId, npcId: npcId(state, "giver") }]);
}

function escortOf(state: GameState): EscortState {
  const escort = state.escorts[0];
  if (!escort) throw new Error("没有护送对象");
  return escort;
}

/** 让怪物不参与：倒下且很久以后才重生。 */
function removeMonster(state: GameState): void {
  for (const m of state.monsters) {
    m.dead = true;
    m.hp = 0;
    m.respawnAt = 1_000_000;
  }
}

/** 玩家依次朝每个路点走（每个 tick 一条 move 指令），走到 0.1 格内换下一个。返回全部事件。 */
function walkVia(state: GameState, points: Vec2[], maxTicks = 600): SimEvent[] {
  const events: SimEvent[] = [];
  let i = 0;
  for (let t = 0; t < maxTicks && i < points.length; t++) {
    const target = points[i] as Vec2;
    const dx = target.x - state.player.pos.x;
    const dy = target.y - state.player.pos.y;
    if (Math.hypot(dx, dy) <= 0.1) {
      i += 1;
      continue;
    }
    events.push(...tick(state, [{ type: "move", dir: { x: dx, y: dy } }]));
  }
  events.push(...tick(state, [{ type: "move", dir: null }]));
  return events;
}

describe("护送与对话任务的内容校验", () => {
  it("护送 NPC、目的地与对话选项都要存在", () => {
    const raw = structuredClone(fixtureRaw());
    escortTalkRaw(raw);
    (raw.quests["q-escort"] as Record<string, unknown>)["objectives"] = [
      { kind: "escort", npcId: "traveler", destination: { x: 6.5, y: 4.5 }, radius: 1, maxHp: 10 },
    ];
    (raw.quests["q-talk"] as Record<string, unknown>)["objectives"] = [
      { kind: "talk", npcId: "elder", choiceId: "no-such-choice" },
    ];
    const result = validateContent(raw);
    expect(result.ok).toBe(false);
    const text = result.errors.join("\n");
    expect(text).toContain("护送目的地 (6.5, 4.5) 在地图 arena 上不可走");
    expect(text).toContain('对话目标的选项 "no-such-choice" 不在 NPC "elder" 的对话里');
  });

  it("护送目标不能放进对话类任务", () => {
    const raw = structuredClone(fixtureRaw());
    escortTalkRaw(raw);
    (raw.quests["q-talk"] as Record<string, unknown>)["objectives"] = [
      { kind: "escort", npcId: "traveler", destination: DESTINATION, radius: 1, maxHp: 10 },
    ];
    expect(validateContent(raw).errors.join("\n")).toContain("talk 类任务的目标不能是 escort");
  });
});

describe("护送任务", () => {
  it("接取后 NPC 变成护送对象跟着玩家；到达目的地时护送目标完成，NPC 回到原位，交付后任务完成", () => {
    const state = newGame(content);
    removeMonster(state);
    const travelerId = npcId(state, "traveler");
    const events = accept(state, "q-escort");
    expect(rejected(events)).toEqual([]);
    expect(questStatus(state, content, "q-escort")).toBe("active");
    const escort = escortOf(state);
    expect(escort).toMatchObject({
      defId: "traveler",
      npcEntityId: travelerId,
      questId: "q-escort",
      hp: 40,
      maxHp: 40,
      pos: { x: 1.5, y: 2.5 },
    });
    expect(escortOfNpc(state, travelerId)).toBe(escort);

    // 护送中不能和这个 NPC 对话
    state.player.pos = { x: 1.5, y: 3.5 };
    expect(rejected(tick(state, [{ type: "interact", targetId: travelerId }]))).toEqual([
      "invalid",
    ]);

    // 没到目的地时不能交付
    const walked = walkVia(state, [
      { x: 2.5, y: 1.5 },
      { x: 8.5, y: 1.5 },
    ]);
    expect(walked.some((e) => e.type === "questUpdated")).toBe(false);
    // 护送对象跟上来了：离玩家不超过约 1.5 格
    expect(Math.hypot(escort.pos.x - 8.5, escort.pos.y - 1.5)).toBeLessThanOrEqual(1.6);
    expect(questStatus(state, content, "q-escort")).toBe("active");

    const arrived = walkVia(state, [{ x: 9.5, y: 7.5 }]);
    expect(arrived).toContainEqual({ type: "questUpdated", questId: "q-escort", status: "ready" });
    expect(questStatus(state, content, "q-escort")).toBe("ready");
    expect(state.escorts).toEqual([]);
    // NPC 回到原位，可以再对话
    expect(escortOfNpc(state, travelerId)).toBeUndefined();

    const gold = state.player.gold;
    const turnIn = tick(state, [
      { type: "turnInQuest", questId: "q-escort", npcId: npcId(state, "guide") },
    ]);
    expect(rejected(turnIn)).toEqual([]);
    expect(questStatus(state, content, "q-escort")).toBe("turnedIn");
    expect(state.player.gold).toBe(gold + 5);
  });

  it("途中怪物会攻击护送对象；护送对象死亡时任务失败，可以重新接取", () => {
    const state = newGame(content);
    accept(state, "q-escort");
    const escort = escortOf(state);
    // 玩家站到怪物警戒范围外（dummy 警戒 5 格），护送对象在 (1.5, 2.5) 离 dummy 约 2.8 格
    state.player.pos = { x: 10.5, y: 1.5 };
    const monster = state.monsters[0];
    if (!monster) throw new Error("没有怪物");
    // 接取那个 tick 玩家在 dummy 警戒范围内：清掉它对玩家的仇恨，让它重新从待机开始找目标
    monster.ai = "idle";
    monster.threat = [];

    const events: SimEvent[] = [];
    for (let t = 0; t < 2000 && state.escorts.length > 0; t++) events.push(...tick(state));
    expect(events.some((e) => e.type === "damage" && e.targetId === escort.id)).toBe(true);
    expect(events).toContainEqual({ type: "death", entityId: escort.id });
    expect(events).toContainEqual({
      type: "questFailed",
      questId: "q-escort",
      reason: "escortDied",
    });
    expect(events).toContainEqual({
      type: "questUpdated",
      questId: "q-escort",
      status: "available",
    });
    expect(state.escorts).toEqual([]);
    expect(state.quests.active).toEqual([]);
    expect(state.quests.completed).toEqual([]);
    expect(questStatus(state, content, "q-escort")).toBe("available");
    // 怪物的仇恨表里不再有护送对象
    expect(monster.threat.some((t) => t.sourceId === escort.id)).toBe(false);

    // 重新接取：新的护送对象在 NPC 原位、满血
    state.player.pos = { x: 2.5, y: 4.5 };
    expect(rejected(accept(state, "q-escort"))).toEqual([]);
    expect(questStatus(state, content, "q-escort")).toBe("active");
    const again = escortOf(state);
    expect(again.id).not.toBe(escort.id);
    expect(again).toMatchObject({ hp: 40, dead: false, pos: { x: 1.5, y: 2.5 } });
  });

  it("护送对象被打死的那个 tick 不会同时算作到达", () => {
    const state = newGame(content);
    removeMonster(state);
    accept(state, "q-escort");
    const escort = escortOf(state);
    escort.pos = { x: DESTINATION.x, y: DESTINATION.y };
    escort.hp = 0;
    escort.dead = true;
    const events = tick(state);
    expect(events.some((e) => e.type === "questFailed")).toBe(true);
    expect(questStatus(state, content, "q-escort")).toBe("available");
  });

  it("读档后（没有护送对象的进行中护送任务）在 NPC 原位重新生成护送对象", () => {
    const state = newGame(content);
    removeMonster(state);
    state.quests.active.push({ questId: "q-escort", progress: { objectiveIndex: 0, count: 0 } });
    tick(state);
    expect(escortOf(state)).toMatchObject({ defId: "traveler", pos: { x: 1.5, y: 2.5 } });
  });
});

describe("对话任务", () => {
  function talkTo(state: GameState, defId: string): SimEvent[] {
    return tick(state, [{ type: "interact", targetId: npcId(state, defId) }]);
  }

  function choose(state: GameState, defId: string, choiceId: string): SimEvent[] {
    return tick(state, [{ type: "dialogueChoice", npcId: npcId(state, defId), choiceId }]);
  }

  it("选择指定对话项后完成，选择其他项不完成", () => {
    const state = newGame(content);
    removeMonster(state);
    accept(state, "q-talk");
    expect(questStatus(state, content, "q-talk")).toBe("active");

    // 别的选项：转到下一段话、结束对话，都不算
    expect(rejected(talkTo(state, "elder"))).toEqual([]);
    expect(rejected(choose(state, "elder", "ask"))).toEqual([]);
    expect(rejected(choose(state, "elder", "bye-news"))).toEqual([]);
    expect(questStatus(state, content, "q-talk")).toBe("active");
    expect(state.quests.active[0]?.progress).toEqual({ objectiveIndex: 0, count: 0 });

    // 别的 NPC 的同名选项也不算
    talkTo(state, "other");
    expect(rejected(choose(state, "other", "deliver"))).toEqual([]);
    expect(questStatus(state, content, "q-talk")).toBe("active");

    // 交付被拒：还没完成
    expect(
      rejected(
        tick(state, [{ type: "turnInQuest", questId: "q-talk", npcId: npcId(state, "giver") }]),
      ),
    ).toEqual(["questNotReady"]);

    talkTo(state, "elder");
    choose(state, "elder", "ask");
    const events = choose(state, "elder", "deliver");
    expect(events).toContainEqual({ type: "questUpdated", questId: "q-talk", status: "ready" });
    expect(questStatus(state, content, "q-talk")).toBe("ready");

    const turnIn = tick(state, [
      { type: "turnInQuest", questId: "q-talk", npcId: npcId(state, "giver") },
    ]);
    expect(rejected(turnIn)).toEqual([]);
    expect(questStatus(state, content, "q-talk")).toBe("turnedIn");
  });

  it("接取之前选过指定对话项不算", () => {
    const state = newGame(content);
    removeMonster(state);
    talkTo(state, "elder");
    choose(state, "elder", "ask");
    choose(state, "elder", "deliver");
    accept(state, "q-talk");
    expect(questStatus(state, content, "q-talk")).toBe("active");
  });
});

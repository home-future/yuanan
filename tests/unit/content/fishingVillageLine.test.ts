import { describe, expect, it } from "vitest";
import { buildContentDb } from "../../../src/content";
import { dialogueModel } from "../../../src/client/ui/dialogue";
import { START_LEVEL } from "../../../src/client/layout";
import {
  createNewGame,
  questStatus,
  step,
  type Command,
  type GameState,
  type SimEvent,
} from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";

/**
 * M1-19：任务线三「渔村委托」在正式内容上按顺序走完四个任务（偏收集与对话）。
 * 1. harbor-message（对话，M1-16 已有）：港务长罗汐，去灯塔问宁照，回港务长处交付。
 * 2. net-floats（收集）：罗汐，在礁石海滩的两个浮木采集点各捡一块浮木。
 * 3. kelp-salve（收集）：药师苏芷，在礁石海滩北边的两个海藻采集点各采一把礁缝海藻。
 * 4. inn-salve（对话）：苏芷让玩家把药膏送给旅店的温婶，选"这是苏芷调的海藻药膏"后在温婶处交付，奖励踏潮护腿。
 * 雾术师，从新游戏开始（1 级和客户端的起始等级各一遍），不改等级和经验：等级要求靠前面任务的经验自然达到。
 * 采集和对话时把玩家放到采集点或 NPC 旁边 1 格（走路由 M1-07 的地图测试覆盖）。
 */
const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
const LINE = ["harbor-message", "net-floats", "kelp-salve", "inn-salve"];
const LINES = ["lighthouse", "tide-kin", "fishing-village"];

function tick(state: GameState, commands: Command[] = []): SimEvent[] {
  return step(state, commands, content);
}

function rejected(events: SimEvent[]): string[] {
  return events.flatMap((e) => (e.type === "commandRejected" ? [e.reason] : []));
}

function npc(state: GameState, defId: string) {
  const found = state.npcs.find((n) => n.defId === defId);
  if (!found) throw new Error(`没有 ${defId}`);
  return found;
}

/** 站到 NPC 旁边 1 格并开始对话。 */
function talk(state: GameState, defId: string): void {
  const target = npc(state, defId);
  state.player.pos = { x: target.pos.x - 1, y: target.pos.y };
  expect(rejected(tick(state, [{ type: "interact", targetId: target.id }]))).toEqual([]);
}

/** 当前对话窗口里属于这条线的任务项。 */
function lineQuests(state: GameState): { questId: string; action: string; text: string }[] {
  return (dialogueModel(content, state)?.quests ?? [])
    .filter((q) => LINE.includes(q.questId))
    .map(({ questId, action, text }) => ({ questId, action, text }));
}

function accept(state: GameState, questId: string, giver: string): void {
  talk(state, giver);
  expect(lineQuests(state)).toEqual([
    { questId, action: "accept", text: content.text(`quest.${questId}.offer`) },
  ]);
  const events = tick(state, [{ type: "acceptQuest", questId, npcId: npc(state, giver).id }]);
  expect(rejected(events)).toEqual([]);
  expect(questStatus(state, content, questId)).toBe("active");
  tick(state, [{ type: "closeDialogue" }]);
}

function turnIn(state: GameState, questId: string, receiver: string): SimEvent[] {
  talk(state, receiver);
  expect(lineQuests(state).filter((q) => q.action === "turnIn")).toEqual([
    { questId, action: "turnIn", text: content.text(`quest.${questId}.complete`) },
  ]);
  const events = tick(state, [{ type: "turnInQuest", questId, npcId: npc(state, receiver).id }]);
  expect(rejected(events)).toEqual([]);
  expect(questStatus(state, content, questId)).toBe("turnedIn");
  tick(state, [{ type: "closeDialogue" }]);
  return events;
}

/** 在对话里依次选 choiceIds。 */
function choose(state: GameState, defId: string, choiceIds: string[]): SimEvent[] {
  talk(state, defId);
  const events: SimEvent[] = [];
  for (const choiceId of choiceIds) {
    events.push(
      ...tick(state, [{ type: "dialogueChoice", npcId: npc(state, defId).id, choiceId }]),
    );
  }
  expect(rejected(events)).toEqual([]);
  return events;
}

/** 在地图上每个 itemId 采集点旁边 1 格各采一次，回满血（海滩上的怪可能被引过来）。 */
function gatherAll(state: GameState, itemId: string): void {
  const points = state.gatherPoints.filter((g) => g.itemId === itemId);
  expect(points.length, `${itemId} 的采集点`).toBeGreaterThan(0);
  for (const point of points) {
    state.player.hp = state.player.maxHp;
    state.player.pos = { x: point.pos.x - 1, y: point.pos.y };
    const events = tick(state, [{ type: "interact", targetId: point.id }]);
    expect(rejected(events), `采集 ${point.pointId}`).toEqual([]);
    expect(events.some((e) => e.type === "gathered" && e.objectId === point.id)).toBe(true);
  }
}

function countInBag(state: GameState, itemId: string): number {
  return state.player.inventory.filter((s) => s?.defId === itemId).length;
}

describe("任务线三：渔村委托", () => {
  it("四个任务都在 fishing-village 线上，按前置任务串成一条链，只有收集和对话", () => {
    const line = Object.values(content.quests).filter((q) => q.line === "fishing-village");
    expect(line.map((q) => q.id).sort()).toEqual([...LINE].sort());
    expect(LINE.map((id) => content.getQuest(id).requiresQuestIds)).toEqual([
      [],
      ["harbor-message"],
      ["net-floats"],
      ["kelp-salve"],
    ]);
    expect(LINE.map((id) => content.getQuest(id).type)).toEqual([
      "talk",
      "collect",
      "collect",
      "talk",
    ]);
  });

  it("三条线合计 12 个任务，每条 4 个，击杀、收集、护送、对话四种类型都出现", () => {
    const quests = Object.values(content.quests);
    expect(quests).toHaveLength(12);
    expect([...new Set(quests.map((q) => q.line))].sort()).toEqual([...LINES].sort());
    for (const line of LINES) {
      expect(
        quests.filter((q) => q.line === line),
        line,
      ).toHaveLength(4);
    }
    expect(new Set(quests.map((q) => q.type))).toEqual(
      new Set(["kill", "collect", "escort", "talk"]),
    );
  });

  it("每个任务的名字、接取、进行中、完成文字都写了", () => {
    for (const id of LINE) {
      const quest = content.getQuest(id);
      for (const key of [quest.nameKey, ...Object.values(quest.dialogueKeys)]) {
        expect(content.text(key).trim().length, `${id}: ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("收集任务要的件数不超过地图上的采集点数（一轮就能采齐，不用等重生）", () => {
    const map = content.getMap("lighthouse-bay");
    for (const id of ["net-floats", "kelp-salve"]) {
      for (const objective of content.getQuest(id).objectives) {
        if (objective.kind !== "collect") throw new Error(`${id} 不是收集目标`);
        const points = map.gatherPoints.filter((g) => g.itemId === objective.itemId);
        expect(points.length, id).toBeGreaterThanOrEqual(objective.count);
      }
    }
  });

  it.each([...new Set([1, START_LEVEL])])("%i 级新角色按顺序做完四个任务", (level) => {
    const state = createNewGame(content, {
      mapId: "lighthouse-bay",
      classId: "mist-mage",
      name: "渔村帮手",
      seed: 19,
      level,
    });
    expect(LINE.map((id) => questStatus(state, content, id))).toEqual([
      "available",
      "locked",
      "locked",
      "locked",
    ]);

    // ---- 1. 港口的口信：罗汐处接，灯塔选"我会把话带给港务长"，回罗汐处交付 ----
    accept(state, "harbor-message", "harbormaster");
    const reply = choose(state, "lighthouse-keeper", ["ask-harbormaster", "carry-reply"]);
    expect(reply).toContainEqual({
      type: "questUpdated",
      questId: "harbor-message",
      status: "ready",
    });
    turnIn(state, "harbor-message", "harbormaster");

    // ---- 2. 补网的浮木：罗汐处接，捡两块浮木，回罗汐处交付 ----
    expect(state.player.level).toBeGreaterThanOrEqual(content.getQuest("net-floats").requiresLevel);
    accept(state, "net-floats", "harbormaster");
    gatherAll(state, "driftwood");
    expect(questStatus(state, content, "net-floats")).toBe("ready");
    expect(countInBag(state, "driftwood")).toBe(2);
    turnIn(state, "net-floats", "harbormaster");
    expect(countInBag(state, "driftwood"), "交付时收走浮木").toBe(0);

    // ---- 3. 止血的海藻：苏芷处接，采两把海藻，回苏芷处交付 ----
    expect(state.player.level).toBeGreaterThanOrEqual(content.getQuest("kelp-salve").requiresLevel);
    accept(state, "kelp-salve", "herbalist");
    gatherAll(state, "sea-kelp");
    expect(questStatus(state, content, "kelp-salve")).toBe("ready");
    turnIn(state, "kelp-salve", "herbalist");
    expect(countInBag(state, "sea-kelp"), "交付时收走海藻").toBe(0);

    // ---- 4. 温婶的药膏：苏芷处接，温婶处选"这是苏芷调的海藻药膏"，温婶处交付 ----
    expect(state.player.level).toBeGreaterThanOrEqual(content.getQuest("inn-salve").requiresLevel);
    accept(state, "inn-salve", "herbalist");
    // 选别的对话项不算
    choose(state, "innkeeper", ["ask-salve", "back-salve", "bye"]);
    expect(questStatus(state, content, "inn-salve")).toBe("active");
    const salve = choose(state, "innkeeper", ["ask-salve", "hand-salve"]);
    expect(salve).toContainEqual({ type: "questUpdated", questId: "inn-salve", status: "ready" });
    const goldBefore = state.player.gold;
    const done = turnIn(state, "inn-salve", "innkeeper");
    expect(state.player.gold).toBe(goldBefore + content.getQuest("inn-salve").rewards.gold);
    expect(countInBag(state, "tidewalker-greaves")).toBe(1);
    expect(done).toContainEqual({ type: "saveRequested", reason: "turnIn" });

    expect(LINE.map((id) => questStatus(state, content, id))).toEqual(LINE.map(() => "turnedIn"));
    expect(state.quests.active.filter((q) => LINE.includes(q.questId))).toEqual([]);
  });
});

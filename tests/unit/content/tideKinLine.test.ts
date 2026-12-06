import { describe, expect, it } from "vitest";
import { bossDefeatedFlag, buildContentDb } from "../../../src/content";
import { dialogueModel } from "../../../src/client/ui/dialogue";
import { START_LEVEL } from "../../../src/client/layout";
import {
  createNewGame,
  distance,
  questStatus,
  step,
  type Command,
  type GameState,
  type MonsterState,
  type SimEvent,
  type Vec2,
} from "../../../src/sim";
import { addXp } from "../../../src/sim/systems/progression";
import { mistMageBot } from "../../../tools/sim/bots/mistMage";
import { loadContentFromFs } from "../../../tools/content/loadFs";

/**
 * M1-18：任务线二「潮裔调查」在正式内容上按顺序走完四个任务，最后一个是击杀首领锈锚。
 * 1. escort-scout（护送，M1-16 已有）：潮洞斥候陆渺，护送她回镇门，镇门守卫卫岚处交付。
 * 2. brute-shells（击杀）：卫岚，打倒礁石海滩南端的藤壶巨蟹。
 * 3. seer-rites（击杀）：卫岚，打倒潮洞东南角的潮雾祭司，到潮洞入口的陆渺处交付。
 * 4. anchor-depths（击杀首领）：陆渺，打倒锈锚。要求 9 级，且 seer-rites 已交付。
 * 雾术师，从客户端的起始等级开始。等级要求用 addXp 补经验达到（升级曲线是 M1-10 / M1-28 的事），补之前先确认任务锁着。
 * 护送是真走的；打精英和首领时每 tick 回满血和法力（只证明任务能做完，强度由 M1-09 的模拟和试玩验证）。
 */
const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
const LINE = ["escort-scout", "brute-shells", "seer-rites", "anchor-depths"];
const BOSS = "rust-anchor";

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

/** 按路点走（每 tick 一条 move），走完停下。 */
function walkVia(state: GameState, points: Vec2[], maxTicks = 3000): void {
  let i = 0;
  for (let t = 0; t < maxTicks && i < points.length; t++) {
    const target = points[i] as Vec2;
    const dx = target.x - state.player.pos.x;
    const dy = target.y - state.player.pos.y;
    if (Math.hypot(dx, dy) <= 0.1) {
      i += 1;
      continue;
    }
    tick(state, [{ type: "move", dir: { x: dx, y: dy } }]);
  }
  tick(state, [{ type: "move", dir: null }]);
  expect(i, "走完全部路点").toBe(points.length);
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

function accept(state: GameState, questId: string, giver: string): SimEvent[] {
  talk(state, giver);
  expect(lineQuests(state)).toEqual([
    { questId, action: "accept", text: content.text(`quest.${questId}.offer`) },
  ]);
  const events = tick(state, [{ type: "acceptQuest", questId, npcId: npc(state, giver).id }]);
  expect(rejected(events)).toEqual([]);
  expect(questStatus(state, content, questId)).toBe("active");
  tick(state, [{ type: "closeDialogue" }]);
  return events;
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

/** 补经验升到 level 级。 */
function raiseTo(state: GameState, level: number): void {
  while (state.player.level < level) {
    const need = content.balance.xpToNext[state.player.level - 1] as number;
    addXp(state, content, need - state.player.xp, []);
  }
}

/** 前置任务已交付时：等级不够任务锁着，补够经验后可以接。 */
function levelFor(state: GameState, questId: string): void {
  const level = content.getQuest(questId).requiresLevel;
  if (state.player.level < level) {
    expect(questStatus(state, content, questId), `${questId} 等级不够时锁着`).toBe("locked");
    raiseTo(state, level);
  }
  expect(questStatus(state, content, questId)).toBe("available");
}

/** 用雾术师机器人打 target，直到它死；每 tick 回满血和法力。机器人只看到这一只怪。 */
function fight(state: GameState, target: MonsterState, maxTicks = 6000): void {
  let blocked = false;
  for (let t = 1; t <= maxTicks; t++) {
    const monster = state.monsters.find((m) => m.id === target.id) as MonsterState;
    if (monster.dead) return;
    state.player.hp = state.player.maxHp;
    if (state.player.resource) state.player.resource.value = state.player.resource.max;
    const view = { ...state, monsters: [monster] } as GameState;
    const far = blocked || distance(state.player.pos, monster.pos) > 7;
    const commands: Command[] = far
      ? [
          {
            type: "move",
            dir: { x: monster.pos.x - state.player.pos.x, y: monster.pos.y - state.player.pos.y },
          },
        ]
      : [{ type: "move", dir: null }, ...mistMageBot.decide(view, content)];
    blocked = rejected(tick(state, commands)).includes("outOfRange");
  }
  throw new Error(`${maxTicks} tick 内没打死 ${target.defId}`);
}

/** 站到一只活着的 defId 怪 5 格外、到它的直线全程可走的格上，然后打死它。 */
function killOne(state: GameState, defId: string): void {
  const map = content.getMap(state.mapId);
  const target = state.monsters.find((m) => m.defId === defId && !m.dead);
  if (!target) throw new Error(`地图上没有活着的 ${defId}`);
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    const pos = { x: target.pos.x + 5 * Math.cos(a), y: target.pos.y + 5 * Math.sin(a) };
    const clear = Array.from({ length: 21 }, (_, s) => ({
      x: pos.x + ((target.pos.x - pos.x) * s) / 20,
      y: pos.y + ((target.pos.y - pos.y) * s) / 20,
    })).every((p) => map.tiles[Math.floor(p.y)]?.[Math.floor(p.x)] === ".");
    if (!clear) continue;
    state.player.pos = pos;
    fight(state, target);
    return;
  }
  throw new Error(`找不到能打 ${defId} 的位置`);
}

describe("任务线二：潮裔调查", () => {
  it("四个任务都在 tide-kin 线上，按前置任务串成一条链", () => {
    const line = Object.values(content.quests).filter((q) => q.line === "tide-kin");
    expect(line.map((q) => q.id).sort()).toEqual([...LINE].sort());
    expect(LINE.map((id) => content.getQuest(id).requiresQuestIds)).toEqual([
      [],
      ["escort-scout"],
      ["brute-shells"],
      ["seer-rites"],
    ]);
    expect(LINE.map((id) => content.getQuest(id).type)).toEqual(["escort", "kill", "kill", "kill"]);
  });

  it("有击杀锈锚的任务，且它有前置任务", () => {
    const bossQuests = Object.values(content.quests).filter((q) =>
      q.objectives.some((o) => o.kind === "kill" && o.monsterId === BOSS),
    );
    expect(bossQuests.map((q) => q.id)).toEqual(["anchor-depths"]);
    expect(content.getMonster(BOSS).tier).toBe("boss");
    expect(content.getQuest("anchor-depths").requiresQuestIds.length).toBeGreaterThan(0);
  });

  it("满级但没交付前置任务时，击杀锈锚的任务锁着", () => {
    const state = createNewGame(content, {
      mapId: "lighthouse-bay",
      classId: "mist-mage",
      name: "满级",
      seed: 18,
      level: content.balance.maxLevel,
    });
    expect(questStatus(state, content, "anchor-depths")).toBe("locked");
    state.quests.completed.push("escort-scout", "brute-shells");
    expect(questStatus(state, content, "anchor-depths")).toBe("locked");
    state.quests.completed.push("seer-rites");
    expect(questStatus(state, content, "anchor-depths")).toBe("available");
  });

  it("每个任务的名字、接取、进行中、完成文字都写了", () => {
    for (const id of LINE) {
      const quest = content.getQuest(id);
      for (const key of [quest.nameKey, ...Object.values(quest.dialogueKeys)]) {
        expect(content.text(key).trim().length, `${id}: ${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("新角色按顺序做完四个任务，最后打倒锈锚", () => {
    const state = createNewGame(content, {
      mapId: "lighthouse-bay",
      classId: "mist-mage",
      name: "调查员",
      seed: 18,
      level: START_LEVEL,
    });
    expect(LINE.map((id) => questStatus(state, content, id))).toEqual([
      "available",
      "locked",
      "locked",
      "locked",
    ]);

    // ---- 1. 护送斥候回镇：潮洞入口接，沿第 17.5 行往西走回镇门，卫岚处交付 ----
    accept(state, "escort-scout", "tide-scout");
    expect(state.escorts).toHaveLength(1);
    walkVia(state, [
      { x: 44.5, y: 17.5 },
      { x: 19.5, y: 17.5 },
    ]);
    for (let i = 0; i < 20; i++) tick(state);
    expect(questStatus(state, content, "escort-scout")).toBe("ready");
    expect(state.escorts).toEqual([]);
    turnIn(state, "escort-scout", "town-guard");

    // ---- 2. 礁滩上的巨蟹：卫岚处接，打倒藤壶巨蟹 ----
    levelFor(state, "brute-shells");
    accept(state, "brute-shells", "town-guard");
    killOne(state, "barnacle-brute");
    expect(questStatus(state, content, "brute-shells")).toBe("ready");
    turnIn(state, "brute-shells", "town-guard");

    // ---- 3. 潮雾祭司：卫岚处接，打倒潮雾祭司，陆渺处交付 ----
    levelFor(state, "seer-rites");
    accept(state, "seer-rites", "town-guard");
    killOne(state, "tide-seer");
    expect(questStatus(state, content, "seer-rites")).toBe("ready");
    // 等级够打锈锚了，但 seer-rites 还没交付，击杀锈锚的任务仍然锁着
    raiseTo(state, content.getQuest("anchor-depths").requiresLevel);
    expect(questStatus(state, content, "anchor-depths")).toBe("locked");
    turnIn(state, "seer-rites", "tide-scout");

    // ---- 4. 潮洞深处的锈锚：陆渺处接，打倒锈锚，陆渺处交付 ----
    levelFor(state, "anchor-depths");
    accept(state, "anchor-depths", "tide-scout");
    killOne(state, BOSS);
    expect(state.world.flags).toContain(bossDefeatedFlag(BOSS));
    expect(questStatus(state, content, "anchor-depths")).toBe("ready");
    const goldBefore = state.player.gold;
    const done = turnIn(state, "anchor-depths", "tide-scout");
    expect(state.player.gold).toBe(goldBefore + content.getQuest("anchor-depths").rewards.gold);
    expect(done).toContainEqual({ type: "saveRequested", reason: "turnIn" });

    expect(LINE.map((id) => questStatus(state, content, id))).toEqual(LINE.map(() => "turnedIn"));
    expect(state.quests.active.filter((q) => LINE.includes(q.questId))).toEqual([]);
  });
});

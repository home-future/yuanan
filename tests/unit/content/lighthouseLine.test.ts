import { describe, expect, it } from "vitest";
import { buildContentDb } from "../../../src/content";
import { dialogueModel } from "../../../src/client/ui/dialogue";
import { START_LEVEL } from "../../../src/client/layout";
import {
  TICKS_PER_SECOND,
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
import { mistMageBot } from "../../../tools/sim/bots/mistMage";
import { loadContentFromFs } from "../../../tools/content/loadFs";

/**
 * M1-17：任务线一「灯塔修复」在正式内容上按顺序走完四个任务。
 * 1. gate-crawlers（击杀）：镇门守卫卫岚，打两只潮裔爬行者。新手引导：出生点旁边就能接，镇门外第一只怪。
 * 2. keeper-plea（对话）：卫岚让玩家去灯塔找宁照，选"我会帮你把灯点亮。"，在宁照处交付。
 * 3. kelp-clearing（击杀）：宁照，打四只藻团游荡者。
 * 4. relight（对话）：宁照让玩家找铁匠祁铁取镜框，回宁照处交付，奖励灯塔护符。
 * 雾术师，从新游戏开始（1 级和客户端的起始等级各一遍），不改等级和经验：每个任务的等级要求靠前面的经验自然达到。
 * 第一只怪是真打的（从出生点走过去，打法用 tools/sim 的雾术师机器人），并计时；之后的击杀把玩家放到怪旁边、回满血再打。
 */
const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
const LINE = ["gate-crawlers", "keeper-plea", "kelp-clearing", "relight"];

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
function walkVia(state: GameState, points: Vec2[], maxTicks = 2000): void {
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

/** 当前对话窗口里属于灯塔线的任务项。 */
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
  if (content.getQuest(questId).giverNpcId === giver) {
    expect(lineQuests(state)).toEqual([
      { questId, action: "progress", text: content.text(`quest.${questId}.progress`) },
    ]);
  }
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

/**
 * 用雾术师机器人打 target，直到它死。机器人只看到这一只怪；超出射程（8 格）或被挡住视线时先走近。
 * 返回用了多少 tick。
 */
function fight(state: GameState, target: MonsterState, maxTicks = 1200): number {
  let blocked = false;
  for (let t = 1; t <= maxTicks; t++) {
    const monster = state.monsters.find((m) => m.id === target.id) as MonsterState;
    if (monster.dead) return t - 1;
    expect(state.player.dead, "玩家没有倒下").toBe(false);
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

/**
 * 放到一只活着的 defId 怪 6 格外、离其他活着的怪都超过 9 格的可走格上（不顺带拉到别的怪），
 * 回满血和法力，然后打死它。
 */
function killOne(state: GameState, defId: string): void {
  const map = content.getMap(state.mapId);
  const others = (pos: Vec2, id: number): number =>
    Math.min(
      ...state.monsters.filter((m) => !m.dead && m.id !== id).map((m) => distance(m.pos, pos)),
    );
  for (const target of state.monsters.filter((m) => m.defId === defId && !m.dead)) {
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * Math.PI * 2;
      const pos = { x: target.pos.x + 6 * Math.cos(a), y: target.pos.y + 6 * Math.sin(a) };
      if (map.tiles[Math.floor(pos.y)]?.[Math.floor(pos.x)] !== ".") continue;
      if (others(pos, target.id) <= 9) continue;
      // 到目标的直线全程可走：有视线，追上来的怪也不会被墙卡住
      const clear = Array.from({ length: 25 }, (_, s) => ({
        x: pos.x + ((target.pos.x - pos.x) * s) / 24,
        y: pos.y + ((target.pos.y - pos.y) * s) / 24,
      })).every((p) => map.tiles[Math.floor(p.y)]?.[Math.floor(p.x)] === ".");
      if (!clear) continue;
      state.player.pos = pos;
      state.player.hp = state.player.maxHp;
      if (state.player.resource) state.player.resource.value = state.player.resource.max;
      fight(state, target);
      return;
    }
  }
  throw new Error(`找不到能单独拉 ${defId} 的位置`);
}

describe("任务线一：灯塔修复", () => {
  it("四个任务都在 lighthouse 线上，按前置任务串成一条链", () => {
    const line = Object.values(content.quests).filter((q) => q.line === "lighthouse");
    expect(line.map((q) => q.id).sort()).toEqual([...LINE].sort());
    expect(LINE.map((id) => content.getQuest(id).requiresQuestIds)).toEqual([
      [],
      ["gate-crawlers"],
      ["keeper-plea"],
      ["kelp-clearing"],
    ]);
    expect(new Set(LINE.map((id) => content.getQuest(id).type))).toEqual(new Set(["kill", "talk"]));
  });

  it("每个任务的名字、接取、进行中、完成文字都写了", () => {
    for (const id of LINE) {
      const quest = content.getQuest(id);
      for (const key of [quest.nameKey, ...Object.values(quest.dialogueKeys)]) {
        expect(content.text(key).trim().length, `${id}: ${key}`).toBeGreaterThan(0);
      }
    }
  });

  // 1 级是 GDD 的起点；客户端现在的新角色从 START_LEVEL 开始（src/client/layout.ts），两种都走一遍
  it.each([...new Set([1, START_LEVEL])])(
    "%i 级新角色从出生点开始，按顺序做完四个任务",
    (level) => {
      const state = createNewGame(content, {
        mapId: "lighthouse-bay",
        classId: "mist-mage",
        name: "新手",
        seed: 17,
        level,
      });
      expect(state.player.level).toBe(level);

      // 开局只有第一个任务能接，后面三个都锁着
      expect(LINE.map((id) => questStatus(state, content, id))).toEqual([
        "available",
        "locked",
        "locked",
        "locked",
      ]);

      // ---- 1. 镇门外的爬行者：从出生点走到守卫，接任务，走出镇门打第一只爬行者 ----
      const guard = npc(state, "town-guard");
      walkVia(state, [{ x: guard.pos.x - 1, y: guard.pos.y + 1 }]);
      expect(distance(state.player.pos, guard.pos)).toBeLessThanOrEqual(
        content.balance.interactRange,
      );
      expect(rejected(tick(state, [{ type: "interact", targetId: guard.id }]))).toEqual([]);
      expect(lineQuests(state).map((q) => q.questId)).toEqual(["gate-crawlers"]);
      tick(state, [{ type: "acceptQuest", questId: "gate-crawlers", npcId: guard.id }]);
      tick(state, [{ type: "closeDialogue" }]);
      expect(questStatus(state, content, "gate-crawlers")).toBe("active");

      walkVia(state, [
        { x: 18.5, y: 16.5 },
        { x: 22.5, y: 17.5 },
      ]);
      const first = state.monsters
        .filter((m) => m.defId === "tide-crawler")
        .sort((a, b) => distance(a.pos, state.player.pos) - distance(b.pos, state.player.pos))[0];
      if (!first) throw new Error("没有爬行者");
      fight(state, first);
      // 从开局到第一只怪倒下（不含创建角色界面），远少于 GDD §10-1 的 3 分钟
      expect(state.tick, "第一次击杀的 tick").toBeLessThan(90 * TICKS_PER_SECOND);
      expect(state.quests.active.find((q) => q.questId === "gate-crawlers")?.progress.count).toBe(
        1,
      );

      killOne(state, "tide-crawler");
      expect(questStatus(state, content, "gate-crawlers")).toBe("ready");
      turnIn(state, "gate-crawlers", "town-guard");

      // ---- 2. 守望者的请托：守卫处接，灯塔选"我会帮你把灯点亮。"，宁照处交付 ----
      accept(state, "keeper-plea", "town-guard");
      // 选别的对话项不算
      choose(state, "lighthouse-keeper", ["ask-light", "back", "bye"]);
      expect(questStatus(state, content, "keeper-plea")).toBe("active");
      const plea = choose(state, "lighthouse-keeper", ["ask-light", "promise"]);
      expect(plea).toContainEqual({
        type: "questUpdated",
        questId: "keeper-plea",
        status: "ready",
      });
      turnIn(state, "keeper-plea", "lighthouse-keeper");

      // ---- 3. 清开藻团：宁照处接，打四只藻团游荡者 ----
      expect(state.player.level).toBeGreaterThanOrEqual(
        content.getQuest("kelp-clearing").requiresLevel,
      );
      accept(state, "kelp-clearing", "lighthouse-keeper");
      for (let i = 0; i < 4; i++) killOne(state, "kelp-shambler");
      expect(questStatus(state, content, "kelp-clearing")).toBe("ready");
      turnIn(state, "kelp-clearing", "lighthouse-keeper");

      // ---- 4. 重燃灯火：宁照处接，到铁匠处取镜框，回宁照处交付 ----
      expect(state.player.level).toBeGreaterThanOrEqual(content.getQuest("relight").requiresLevel);
      accept(state, "relight", "lighthouse-keeper");
      const frame = choose(state, "blacksmith", ["ask-lens-frame", "take-frame"]);
      expect(frame).toContainEqual({ type: "questUpdated", questId: "relight", status: "ready" });
      const goldBefore = state.player.gold;
      const done = turnIn(state, "relight", "lighthouse-keeper");
      expect(state.player.gold).toBe(goldBefore + content.getQuest("relight").rewards.gold);
      expect(state.player.inventory.some((s) => s?.defId === "lighthouse-charm")).toBe(true);
      expect(done).toContainEqual({ type: "saveRequested", reason: "turnIn" });

      expect(LINE.every((id) => state.quests.completed.includes(id))).toBe(true);
      expect(state.quests.active.filter((q) => LINE.includes(q.questId))).toEqual([]);
      expect(LINE.map((id) => questStatus(state, content, id))).toEqual(LINE.map(() => "turnedIn"));
    },
  );
});

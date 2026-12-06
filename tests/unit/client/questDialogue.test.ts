import { describe, expect, it } from "vitest";
import { buildContentDb } from "../../../src/content";
import {
  createNewGame,
  questStatus,
  step,
  type Command,
  type GameState,
  type SimEvent,
  type Vec2,
} from "../../../src/sim";
import { dialogueModel, nearestNpc, questEventText } from "../../../src/client/ui/dialogue";
import { loadContentFromFs } from "../../../tools/content/loadFs";

/**
 * M1-16：灯塔湾正式内容里的护送任务（escort-scout）和对话任务（harbor-message），按玩家的操作顺序走一遍：
 * 对话窗口里出现任务按钮 → 接取 → 完成目标 → 对话窗口里出现交付按钮 → 交付。
 * 怪物移走，只验证任务流程和路线（怪物攻击护送对象由 questsEscortTalk.test.ts 覆盖）。
 */
const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));

function newGame(): GameState {
  const state = createNewGame(content, {
    mapId: "lighthouse-bay",
    classId: "tide-warden",
    name: "护送",
    seed: 3,
    level: 4,
  });
  state.monsters = [];
  return state;
}

function npc(state: GameState, defId: string) {
  const found = state.npcs.find((n) => n.defId === defId);
  if (!found) throw new Error(`没有 ${defId}`);
  return found;
}

function tick(state: GameState, commands: Command[] = []): SimEvent[] {
  return step(state, commands, content);
}

function rejected(events: SimEvent[]): string[] {
  return events.flatMap((e) => (e.type === "commandRejected" ? [e.reason] : []));
}

/** 站到 NPC 旁边 1 格（x − 1）并开始对话。 */
function talk(state: GameState, defId: string): SimEvent[] {
  const target = npc(state, defId);
  state.player.pos = { x: target.pos.x - 1, y: target.pos.y };
  return tick(state, [{ type: "interact", targetId: target.id }]);
}

function walkVia(state: GameState, points: Vec2[], maxTicks = 3000): SimEvent[] {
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
  expect(i, "走完全部路点").toBe(points.length);
  return events;
}

describe("灯塔湾的对话任务：港口的口信", () => {
  it("港务长处接取，和宁照选“我会把话带给港务长”后完成，回港务长处交付", () => {
    const state = newGame();
    talk(state, "harbormaster");
    const offer = dialogueModel(content, state);
    expect(offer?.quests).toEqual([
      {
        questId: "harbor-message",
        action: "accept",
        text: content.text("quest.harbor-message.offer"),
        button: "接受任务：港口的口信",
      },
    ]);
    const harbormaster = npc(state, "harbormaster").id;
    expect(
      rejected(
        tick(state, [{ type: "acceptQuest", questId: "harbor-message", npcId: harbormaster }]),
      ),
    ).toEqual([]);
    expect(dialogueModel(content, state)?.quests.map((q) => q.action)).toEqual(["progress"]);

    // 宁照：先选"灯为什么灭了？"那条线，不算
    talk(state, "lighthouse-keeper");
    const keeper = npc(state, "lighthouse-keeper").id;
    tick(state, [{ type: "dialogueChoice", npcId: keeper, choiceId: "ask-light" }]);
    tick(state, [{ type: "dialogueChoice", npcId: keeper, choiceId: "promise" }]);
    expect(questStatus(state, content, "harbor-message")).toBe("active");

    talk(state, "lighthouse-keeper");
    tick(state, [{ type: "dialogueChoice", npcId: keeper, choiceId: "ask-harbormaster" }]);
    const done = tick(state, [{ type: "dialogueChoice", npcId: keeper, choiceId: "carry-reply" }]);
    const ready = done.find((e) => e.type === "questUpdated");
    expect(ready).toEqual({ type: "questUpdated", questId: "harbor-message", status: "ready" });
    if (ready?.type === "questUpdated") {
      expect(questEventText(content, ready)).toBe("任务目标完成：港口的口信");
    }

    talk(state, "harbormaster");
    expect(dialogueModel(content, state)?.quests).toEqual([
      {
        questId: "harbor-message",
        action: "turnIn",
        text: content.text("quest.harbor-message.complete"),
        button: "交付任务：港口的口信",
      },
    ]);
    const turnIn = tick(state, [
      { type: "turnInQuest", questId: "harbor-message", npcId: harbormaster },
    ]);
    expect(rejected(turnIn)).toEqual([]);
    expect(questStatus(state, content, "harbor-message")).toBe("turnedIn");
    // 交付后港务长接着给出渔村委托线的下一个任务（M1-19）
    expect(dialogueModel(content, state)?.quests.map((q) => [q.questId, q.action])).toEqual([
      ["net-floats", "accept"],
    ]);
  });
});

describe("灯塔湾的护送任务：护送斥候回镇", () => {
  it("潮洞入口接取，护送陆渺穿过礁石海滩走到镇门内，到镇门守卫处交付", () => {
    const state = newGame();
    talk(state, "tide-scout");
    expect(dialogueModel(content, state)?.quests.map((q) => q.action)).toEqual(["accept"]);
    const scout = npc(state, "tide-scout");
    const accepted = tick(state, [
      { type: "acceptQuest", questId: "escort-scout", npcId: scout.id },
    ]);
    expect(rejected(accepted)).toEqual([]);
    // 接取后对话窗口关闭，陆渺变成护送对象；F 键找最近 NPC 时跳过她
    expect(dialogueModel(content, state)).toBeNull();
    expect(state.escorts).toHaveLength(1);
    expect(nearestNpc(state)?.npc.defId).not.toBe("tide-scout");

    const events = walkVia(state, [
      { x: 45.5, y: 17.5 },
      { x: 22.5, y: 17.5 },
      { x: 18.5, y: 16.5 },
    ]);
    expect(events).toContainEqual({
      type: "questUpdated",
      questId: "escort-scout",
      status: "ready",
    });
    expect(state.escorts).toEqual([]);
    // 陆渺回到潮洞入口的原位
    expect(nearestNpc(state)).not.toBeNull();

    talk(state, "town-guard");
    // 镇门守卫也是灯塔修复线第一个任务的发布人（M1-17），这里只看护送任务
    expect(
      dialogueModel(content, state)
        ?.quests.filter((q) => q.questId === "escort-scout")
        .map((q) => q.action),
    ).toEqual(["turnIn"]);
    const turnIn = tick(state, [
      { type: "turnInQuest", questId: "escort-scout", npcId: npc(state, "town-guard").id },
    ]);
    expect(rejected(turnIn)).toEqual([]);
    expect(questStatus(state, content, "escort-scout")).toBe("turnedIn");
  });

  it("护送失败的提示文字", () => {
    expect(
      questEventText(content, {
        type: "questFailed",
        questId: "escort-scout",
        reason: "escortDied",
      }),
    ).toBe("任务失败：护送斥候回镇（护送对象倒下了），可以重新接取");
  });
});

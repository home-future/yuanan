import { describe, expect, it } from "vitest";
import { buildContentDb } from "../../../src/content";
import { createNewGame, step, type GameState } from "../../../src/sim";
import {
  npcQuestMarker,
  QUEST_MARKER_FRAME,
  questLog,
  questRewards,
  questTracker,
  TRACKER_MAX_QUESTS,
} from "../../../src/client/ui/quests";
import { loadContentFromFs } from "../../../tools/content/loadFs";

/** M1-20：任务追踪、任务日志、NPC 头顶标记、奖励展示的界面数据，用灯塔湾的正式内容。 */
const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));

function newGame(): GameState {
  const state = createNewGame(content, {
    mapId: "lighthouse-bay",
    classId: "tide-warden",
    name: "任务",
    seed: 5,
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

/** 站到 NPC 旁边接取任务。 */
function accept(state: GameState, questId: string, giver: string): void {
  const target = npc(state, giver);
  state.player.pos = { x: target.pos.x - 1, y: target.pos.y };
  const events = step(state, [{ type: "acceptQuest", questId, npcId: target.id }], content);
  expect(events.some((e) => e.type === "commandRejected")).toBe(false);
}

function progress(state: GameState, questId: string, objectiveIndex: number, count: number): void {
  const active = state.quests.active.find((q) => q.questId === questId);
  if (!active) throw new Error(`${questId} 没有接取`);
  active.progress = { objectiveIndex, count };
}

describe("右侧任务追踪", () => {
  it("没有任务时为空；接取后出现任务名和进度，进度推进后数字变化，做完后提示回哪里交付", () => {
    const state = newGame();
    expect(questTracker(content, state)).toEqual([]);

    accept(state, "gate-crawlers", "town-guard");
    expect(questTracker(content, state)).toEqual([
      {
        questId: "gate-crawlers",
        name: "镇门外的爬行者",
        ready: false,
        objectives: [{ text: "击杀潮裔爬行者：0/2", done: false }],
        turnInHint: null,
      },
    ]);

    progress(state, "gate-crawlers", 0, 1);
    expect(questTracker(content, state)[0]?.objectives).toEqual([
      { text: "击杀潮裔爬行者：1/2", done: false },
    ]);

    progress(state, "gate-crawlers", 1, 0);
    expect(questTracker(content, state)[0]).toMatchObject({
      ready: true,
      objectives: [{ text: "击杀潮裔爬行者：2/2", done: true }],
      turnInHint: "回去找卫岚交付",
    });
  });

  it("收集、对话目标各有自己的文字；按接取顺序排列", () => {
    const state = newGame();
    accept(state, "harbor-message", "harbormaster");
    accept(state, "gate-crawlers", "town-guard");
    const tracker = questTracker(content, state);
    expect(tracker.map((q) => q.questId)).toEqual(["harbor-message", "gate-crawlers"]);
    expect(tracker[0]?.objectives[0]?.text).toBe("与宁照交谈：0/1");

    state.quests.active.push({ questId: "net-floats", progress: { objectiveIndex: 0, count: 1 } });
    expect(questTracker(content, state)[2]?.objectives[0]?.text).toBe("收集浮木：1/2");
  });

  it(`最多显示 ${TRACKER_MAX_QUESTS} 个任务`, () => {
    const state = newGame();
    for (const id of Object.keys(content.quests).slice(0, TRACKER_MAX_QUESTS + 2)) {
      state.quests.active.push({ questId: id, progress: { objectiveIndex: 0, count: 0 } });
    }
    expect(questTracker(content, state)).toHaveLength(TRACKER_MAX_QUESTS);
    expect(questLog(content, state)).toHaveLength(TRACKER_MAX_QUESTS + 2);
  });
});

describe("NPC 头顶的任务标记", () => {
  it("可接取、进行中、可交付三种标记；交付后换成下一个任务的可接取", () => {
    const state = newGame();
    expect(npcQuestMarker(content, state, "town-guard")).toBe("available");
    expect(npcQuestMarker(content, state, "harbormaster")).toBe("available");
    // 铁匠只是对话目标，不发布也不交付任务
    expect(npcQuestMarker(content, state, "blacksmith")).toBeNull();

    accept(state, "gate-crawlers", "town-guard");
    expect(npcQuestMarker(content, state, "town-guard")).toBe("active");

    progress(state, "gate-crawlers", 1, 0);
    expect(npcQuestMarker(content, state, "town-guard")).toBe("ready");

    const guard = npc(state, "town-guard");
    state.player.pos = { x: guard.pos.x - 1, y: guard.pos.y };
    step(state, [{ type: "turnInQuest", questId: "gate-crawlers", npcId: guard.id }], content);
    expect(state.quests.completed).toContain("gate-crawlers");
    // 卫岚接着发布 keeper-plea（前置是 gate-crawlers）
    expect(npcQuestMarker(content, state, "town-guard")).toBe("available");
    state.quests.completed.push("keeper-plea");
    expect(npcQuestMarker(content, state, "town-guard")).toBeNull();
  });

  it("可交付优先于可接取；可接取与可交付用不同的图集帧", () => {
    const state = newGame();
    // 港务长：港口的口信可交付，同时没有别的可接取任务排在它前面
    accept(state, "harbor-message", "harbormaster");
    progress(state, "harbor-message", 1, 0);
    expect(npcQuestMarker(content, state, "harbormaster")).toBe("ready");
    expect(QUEST_MARKER_FRAME.available).not.toBe(QUEST_MARKER_FRAME.ready);
    expect(new Set(Object.values(QUEST_MARKER_FRAME)).size).toBe(3);
  });

  it("等级或前置任务不满足时不显示可接取", () => {
    const state = newGame();
    // 药师苏芷的任务要先交付 net-floats
    expect(npcQuestMarker(content, state, "herbalist")).toBeNull();
    state.quests.completed.push("harbor-message", "net-floats");
    expect(npcQuestMarker(content, state, "herbalist")).toBe("available");
  });
});

describe("奖励展示与任务日志", () => {
  it("奖励列出经验、金币和物品（按最低品质）", () => {
    expect(questRewards(content, "inn-salve")).toMatchObject({
      xp: 70,
      gold: 12,
      xpText: "经验 70",
      goldText: "金币 12",
      items: [{ defId: "tidewalker-greaves", quality: "common", name: "踏潮护腿" }],
    });
    expect(questRewards(content, "gate-crawlers").items).toEqual([]);
  });

  it("任务日志：任务内容、目标进度、交付人和奖励", () => {
    const state = newGame();
    expect(questLog(content, state)).toEqual([]);
    accept(state, "gate-crawlers", "town-guard");
    const [entry] = questLog(content, state);
    expect(entry).toMatchObject({
      questId: "gate-crawlers",
      name: "镇门外的爬行者",
      description: content.text("quest.gate-crawlers.offer"),
      turnInText: "交付人：卫岚",
      objectives: [{ text: "击杀潮裔爬行者：0/2", done: false }],
      rewards: { xp: 45, gold: 5, items: [] },
    });
  });
});

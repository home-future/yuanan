import { expect, test, type Page } from "@playwright/test";
import { press, setManualClock, stepTicks, walk, type SimState } from "./simClock";
import { continueCharacter } from "./startPage";

/**
 * M1-16：护送与对话任务，在页面里按玩家的操作各走通一次（任务按钮在对话窗口里；交付先显示奖励，点"确认交付"才交付，M1-20）。
 * 1. 对话：港务长罗汐处接受"港口的口信"，到灯塔找宁照选"港务长托我来问……"、"我会把话带给港务长。"，
 *    回罗汐处交付。
 * 2. 护送：潮洞入口的斥候陆渺处接受"护送斥候回镇"，陆渺变成跟着玩家走、头顶有血条的护送对象；
 *    带她穿过礁石海滩走进镇门，到镇门守卫卫岚处交付。
 * 全程手动时钟。
 */

interface Npc {
  id: number;
  defId: string;
  pos: { x: number; y: number };
  dialogue: { withId: number; nodeId: string } | null;
}

interface Escort {
  id: number;
  defId: string;
  pos: { x: number; y: number };
  hp: number;
  maxHp: number;
  dead: boolean;
}

interface State extends SimState {
  npcs: Npc[];
  escorts: Escort[];
  quests: { active: { questId: string }[]; completed: string[] };
}

function smoke<T>(page: Page, fn: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    ({ fn, args }) => {
      const h = (window as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[
        "__yuananSmoke"
      ];
      const f = h?.[fn];
      if (!f) throw new Error(`缺少冒烟测试开关 ${fn}`);
      return f(...args);
    },
    { fn, args },
  ) as Promise<T>;
}

function npcOf(state: State, defId: string): Npc {
  const npc = state.npcs.find((n) => n.defId === defId);
  if (!npc) throw new Error(`地图上没有 ${defId}`);
  return npc;
}

/** 站到 NPC 旁边，按 F 交谈。 */
async function talkTo(page: Page, defId: string): Promise<State> {
  const state = await smoke<State>(page, "getState");
  expect(await smoke<boolean>(page, "placePlayerNear", npcOf(state, defId).id, 1)).toBe(true);
  await stepTicks(page, 1);
  await press(page, "f", { type: "interact" });
  const after = (await stepTicks<State>(page, 1)).state;
  expect(npcOf(after, defId).dialogue, `${defId} 开始对话`).not.toBeNull();
  return after;
}

/** 点对话窗口里的按钮，等指令进队列后推进一步。 */
async function click(page: Page, testId: string): Promise<State> {
  await page.getByTestId(testId).click();
  await page.waitForFunction(
    () => {
      const h = (window as unknown as Record<string, { pendingCommands(): unknown[] }>)[
        "__yuananSmoke"
      ];
      return (h?.pendingCommands().length ?? 0) > 0;
    },
    undefined,
    { polling: "raf", timeout: 10_000 },
  );
  return (await stepTicks<State>(page, 1)).state;
}

async function prompt(page: Page): Promise<string | null> {
  return (await smoke<{ prompt: string | null }>(page, "getHud")).prompt;
}

test("对话任务和护送任务各走通一次：接取、完成目标、交付", async ({ page }, info) => {
  test.setTimeout(180_000);
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));

  await page.goto("/");
  await page.evaluate(() => {
    window.localStorage.setItem(
      "yuanan.save.v1",
      JSON.stringify({
        schemaVersion: 1,
        savedAt: new Date().toISOString(),
        character: { classId: "tide-warden", name: "护送", level: 4, xp: 0 },
      }),
    );
  });
  await page.reload();
  await continueCharacter(page);
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await smoke<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  const dialog = page.getByTestId("dialogue");
  await page.locator("canvas").click();
  await setManualClock(page, true);
  try {
    // ---- 对话任务：港口的口信 ----
    await talkTo(page, "harbormaster");
    await expect(page.getByTestId("dialogue-quests")).toContainText("夜船等着他的回话");
    let state = await click(page, "quest-accept-harbor-message");
    expect(state.quests.active.map((q) => q.questId)).toEqual(["harbor-message"]);
    await expect(page.getByTestId("dialogue-quests")).toContainText("宁照那边怎么说");
    await page.getByTestId("npc-panel-close").click();
    await stepTicks(page, 1);

    await talkTo(page, "lighthouse-keeper");
    state = await click(page, "dialogue-choice-ask-harbormaster");
    await expect(page.getByTestId("dialogue-text")).toContainText("镜片一换好灯就亮");
    state = await click(page, "dialogue-choice-carry-reply");
    expect(await prompt(page)).toBe("任务目标完成：港口的口信");
    await expect(dialog).toBeHidden();

    await talkTo(page, "harbormaster");
    await expect(page.getByTestId("quest-turnIn-harbor-message")).toBeVisible();
    const talkShot = await page.screenshot({ path: info.outputPath("quest-talk-turnin.png") });
    await info.attach("quest-talk-turnin", { body: talkShot, contentType: "image/png" });
    await page.getByTestId("quest-turnIn-harbor-message").click();
    await expect(page.getByTestId("quest-reward")).toBeVisible();
    state = await click(page, "quest-confirm-harbor-message");
    expect(state.quests.completed).toContain("harbor-message");
    expect(await prompt(page)).toBe("任务完成：港口的口信");
    await page.getByTestId("npc-panel-close").click();
    await stepTicks(page, 1);

    // ---- 护送任务：护送斥候回镇 ----
    await talkTo(page, "tide-scout");
    await expect(page.getByTestId("dialogue-quests")).toContainText("护送我回港口小镇的镇门");
    state = await click(page, "quest-accept-escort-scout");
    await expect(dialog).toBeHidden();
    expect(state.escorts).toHaveLength(1);
    const escort = state.escorts[0] as Escort;
    expect(escort).toMatchObject({ defId: "tide-scout", dead: false });
    const scoutNpc = npcOf(state, "tide-scout");
    let snapshot = await smoke<{ entities: { id: number; spriteId: string; anim: string }[] }>(
      page,
      "renderSnapshot",
    );
    // 画面上是护送对象（NPC 精灵），原位的 NPC 不画
    expect(snapshot.entities.find((e) => e.id === escort.id)?.spriteId).toBe("npc-tide-scout");
    expect(snapshot.entities.some((e) => e.id === scoutNpc.id)).toBe(false);

    // 往 −y 走到第 17.5 行（通道），再往 −x 穿过礁石海滩进镇门
    const up = await walk<State>(
      page,
      ["w", "d"],
      { kind: "pos", axis: "y", op: "<=", value: 17.6 },
      200,
    );
    expect(up.reached, "走到通道那一行").toBe(true);
    snapshot = await smoke(page, "renderSnapshot");
    const escortView = snapshot.entities.find((e) => e.id === escort.id);
    expect(escortView, "护送对象画在地图上").toBeDefined();
    const west = await walk<State>(
      page,
      ["w", "a"],
      { kind: "pos", axis: "x", op: "<=", value: 30 },
      400,
    );
    expect(west.reached, "走到礁石海滩中段").toBe(true);
    expect(west.state.escorts, "护送对象跟着走").toHaveLength(1);
    const midShot = await page.screenshot({ path: info.outputPath("quest-escort-walk.png") });
    await info.attach("quest-escort-walk", { body: midShot, contentType: "image/png" });
    const gate = await walk<State>(
      page,
      ["w", "a"],
      { kind: "pos", axis: "x", op: "<=", value: 19 },
      600,
    );
    expect(gate.reached, "走进镇门").toBe(true);
    state = (await stepTicks<State>(page, 20)).state;
    expect(state.escorts, "到达后护送对象移除").toEqual([]);
    expect(state.quests.active.map((q) => q.questId)).toEqual(["escort-scout"]);

    await talkTo(page, "town-guard");
    await expect(page.getByTestId("quest-turnIn-escort-scout")).toBeVisible();
    await page.getByTestId("quest-turnIn-escort-scout").click();
    await expect(page.getByTestId("quest-reward")).toBeVisible();
    state = await click(page, "quest-confirm-escort-scout");
    expect(state.quests.completed).toEqual(["harbor-message", "escort-scout"]);
    expect(state.quests.active).toEqual([]);
    const doneShot = await page.screenshot({ path: info.outputPath("quest-escort-done.png") });
    await info.attach("quest-escort-done", { body: doneShot, contentType: "image/png" });
  } finally {
    await setManualClock(page, false);
  }
  expect(problems).toEqual([]);
});

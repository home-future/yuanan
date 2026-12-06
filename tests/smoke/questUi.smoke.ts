import { expect, test, type Page } from "@playwright/test";
import { press, setManualClock, stepTicks, stepUntil, type SimState } from "./simClock";
import { continueCharacter } from "./startPage";

/**
 * M1-20 任务界面，在页面里按玩家的操作走一遍：
 * 1. 镇门守卫卫岚头顶是可接取标记"!"；接受"镇门外的爬行者"后，右侧追踪栏出现任务和"击杀潮裔爬行者：0/2"，
 *    卫岚头顶换成进行中的灰"?"。L 键打开任务日志。
 * 2. 打死两只潮裔爬行者，追踪栏的数字依次变成 1/2、2/2，卫岚头顶换成可交付的黄"?"（和"!"是不同的帧）。
 * 3. 回卫岚处点"交付任务"，先显示奖励（经验、金币），点"确认交付"后才交付，金币到账。
 * 4. 物品奖励：药师苏芷的"温婶的药膏"（前置任务用测试开关记为已交付），交付时奖励里有踏潮护腿，
 *    确认后它进了背包。
 * 全程手动时钟；追踪栏的文字从 UiScene 画在画面上的文字对象读。
 */

interface Npc {
  id: number;
  defId: string;
  pos: { x: number; y: number };
  dialogue: { withId: number; nodeId: string } | null;
}

interface State extends SimState {
  npcs: Npc[];
  monsters: { id: number; defId: string; dead: boolean }[];
  quests: {
    active: { questId: string; progress: { objectiveIndex: number; count: number } }[];
    completed: string[];
  };
  player: SimState["player"] & {
    gold: number;
    inventory: ({ defId: string; quality: string } | null)[];
  };
}

interface Marker {
  npcId: number;
  defId: string;
  marker: string | null;
  frame: string | null;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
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

/** 画面上这个 NPC 头顶的标记帧（渲染帧更新后读）。 */
function markerFrame(page: Page, defId: string): Promise<string | null> {
  return smoke<Marker[]>(page, "questMarkers").then(
    (list) => list.find((m) => m.defId === defId)?.frame ?? null,
  );
}

async function expectMarker(page: Page, defId: string, frame: string | null): Promise<void> {
  await expect.poll(() => markerFrame(page, defId), { timeout: 10_000 }).toBe(frame);
}

/** 追踪栏画在画面上的文字，合成一段。 */
async function tracker(page: Page): Promise<string> {
  return (await smoke<string[]>(page, "trackerText")).join("\n");
}

async function expectTracker(page: Page, ...parts: string[]): Promise<void> {
  for (const part of parts) {
    await expect.poll(() => tracker(page), { timeout: 10_000 }).toContain(part);
  }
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

/** 点对话窗口里会发指令的按钮，等指令进队列后推进一步。 */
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

async function closeDialogue(page: Page): Promise<void> {
  await page.getByTestId("npc-panel-close").click();
  await stepTicks(page, 1);
  await expect(page.getByTestId("dialogue")).toBeHidden();
}

/** 走到一只活着的潮裔爬行者旁边，Tab 选中它，按技能键直到它倒下。 */
async function killCrawler(page: Page, skip: number[]): Promise<number> {
  let state = await smoke<State>(page, "getState");
  const crawler = state.monsters.find(
    (m) => m.defId === "tide-crawler" && !m.dead && !skip.includes(m.id),
  );
  if (!crawler) throw new Error("地图上没有活着的潮裔爬行者");
  expect(await smoke<boolean>(page, "placePlayerNear", crawler.id, 3)).toBe(true);
  state = (await stepTicks<State>(page, 1)).state;
  for (let i = 0; i < 6 && state.player.targetId !== crawler.id; i++) {
    await press(page, "Tab", { type: "cycleTarget" });
    state = (await stepTicks<State>(page, 1)).state;
  }
  expect(state.player.targetId, "Tab 选中这只爬行者").toBe(crawler.id);
  const keys = ["2", "1"];
  const dead = (s: State): boolean => s.monsters.find((m) => m.id === crawler.id)?.dead === true;
  for (let i = 0; i < 60 && !dead(state); i++) {
    await press(page, keys[i % keys.length] ?? "1", { type: "useSkill" });
    state = (await stepTicks<State>(page, 1)).state;
    if (dead(state)) break;
    state = (await stepUntil<State>(page, { kind: "idle", targetId: crawler.id }, 200)).state;
  }
  expect(dead(state), "爬行者倒下").toBe(true);
  expect(state.player.dead).toBe(false);
  return crawler.id;
}

/** 按住 key 直到 testId 的窗口显示或隐藏（Phaser 的 JustDown 要在渲染帧里看到按下）。 */
async function toggle(page: Page, key: string, testId: string, visible: boolean): Promise<void> {
  const el = page.getByTestId(testId);
  await page.keyboard.down(key);
  try {
    if (visible) await expect(el).toBeVisible();
    else await expect(el).toBeHidden();
  } finally {
    await page.keyboard.up(key);
  }
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

test("任务界面：追踪栏实时进度、NPC 头顶标记、交付时的奖励确认与物品进背包", async ({
  page,
}, info) => {
  test.setTimeout(300_000);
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
        character: { classId: "tide-warden", name: "追踪", level: 4, xp: 0 },
      }),
    );
  });
  await page.reload();
  await continueCharacter(page);
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await smoke<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  await page.locator("canvas").click();
  await setManualClock(page, true);
  try {
    // ---- 1. 接取：标记"!"，追踪栏出现任务 ----
    await expectMarker(page, "town-guard", "ui/quest-available");
    expect(await tracker(page), "没有任务时追踪栏为空").toBe("");
    const missing = (await smoke<{ missingFrames: string[] }>(page, "renderSnapshot"))
      .missingFrames;
    expect(missing.filter((f) => f.includes("quest"))).toEqual([]);

    await talkTo(page, "town-guard");
    const offerRewards = page.getByTestId("quest-offer-rewards-gate-crawlers");
    await expect(offerRewards).toContainText("经验 45");
    await expect(offerRewards).toContainText("金币 5");
    let state = await click(page, "quest-accept-gate-crawlers");
    expect(state.quests.active.map((q) => q.questId)).toEqual(["gate-crawlers"]);
    await closeDialogue(page);
    await expectTracker(page, "镇门外的爬行者", "击杀潮裔爬行者：0/2");
    await expectMarker(page, "town-guard", "ui/quest-active");
    const acceptShot = await page.screenshot({ path: info.outputPath("quest-ui-accepted.png") });
    await info.attach("quest-ui-accepted", { body: acceptShot, contentType: "image/png" });

    // L：任务日志，不挡头像框、目标框、动作条、施法条、小地图
    const log = page.getByTestId("quest-log");
    await toggle(page, "l", "quest-log", true);
    await expect(log.getByTestId("quest-log-gate-crawlers")).toContainText("击杀潮裔爬行者：0/2");
    await expect(log).toContainText("交付人：卫岚");
    const regions = await smoke<Record<string, Rect>>(page, "hudRegions");
    const logRect = await log.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const c = document.querySelector("canvas")?.getBoundingClientRect();
      const s = c ? 1280 / c.width : 1;
      return {
        x: (r.left - (c?.left ?? 0)) * s,
        y: (r.top - (c?.top ?? 0)) * s,
        w: r.width * s,
        h: r.height * s,
      };
    });
    for (const [name, region] of Object.entries(regions)) {
      expect(overlaps(logRect, region), `任务日志不挡 ${name}`).toBe(false);
    }
    const logShot = await page.screenshot({ path: info.outputPath("quest-ui-log.png") });
    await info.attach("quest-ui-log", { body: logShot, contentType: "image/png" });
    await toggle(page, "l", "quest-log", false);

    // ---- 2. 击杀：追踪栏数字实时变化，做完后卫岚头顶换成可交付 ----
    const first = await killCrawler(page, []);
    await expectTracker(page, "击杀潮裔爬行者：1/2");
    await killCrawler(page, [first]);
    await expectTracker(page, "击杀潮裔爬行者：2/2", "回去找卫岚交付");
    await expectMarker(page, "town-guard", "ui/quest-ready");
    const killShot = await page.screenshot({ path: info.outputPath("quest-ui-ready.png") });
    await info.attach("quest-ui-ready", { body: killShot, contentType: "image/png" });

    // ---- 3. 交付：先看奖励，确认后才交付 ----
    state = await talkTo(page, "town-guard");
    const goldBefore = state.player.gold;
    await page.getByTestId("quest-turnIn-gate-crawlers").click();
    const reward = page.getByTestId("quest-reward");
    await expect(reward).toBeVisible();
    await expect(page.getByTestId("quest-reward-list-xp")).toHaveAttribute("data-value", "45");
    await expect(page.getByTestId("quest-reward-list-gold")).toHaveAttribute("data-value", "5");
    state = (await stepTicks<State>(page, 1)).state;
    expect(state.quests.completed, "点交付任务还没有交付").toEqual([]);
    state = await click(page, "quest-confirm-gate-crawlers");
    expect(state.quests.completed).toEqual(["gate-crawlers"]);
    expect(state.player.gold).toBe(goldBefore + 5);
    await closeDialogue(page);
    await expect.poll(() => tracker(page), { timeout: 10_000 }).not.toContain("镇门外的爬行者");

    // ---- 4. 物品奖励：温婶的药膏 → 踏潮护腿进背包 ----
    await smoke(page, "completeQuests", ["harbor-message", "net-floats", "kelp-salve"]);
    await expectMarker(page, "herbalist", "ui/quest-available");
    await talkTo(page, "herbalist");
    await expect(page.getByTestId("quest-offer-rewards-inn-salve")).toContainText("踏潮护腿");
    await click(page, "quest-accept-inn-salve");
    await closeDialogue(page);
    await expectTracker(page, "温婶的药膏", "与温婶交谈：0/1");
    await expectMarker(page, "innkeeper", "ui/quest-active");

    await talkTo(page, "innkeeper");
    await click(page, "dialogue-choice-ask-salve");
    state = await click(page, "dialogue-choice-hand-salve");
    await expectTracker(page, "与温婶交谈：1/1", "回去找温婶交付");
    await expectMarker(page, "innkeeper", "ui/quest-ready");

    await talkTo(page, "innkeeper");
    await page.getByTestId("quest-turnIn-inn-salve").click();
    await expect(reward).toBeVisible();
    await expect(page.getByTestId("quest-reward-list-xp")).toHaveAttribute("data-value", "70");
    await expect(page.getByTestId("quest-reward-list-gold")).toHaveAttribute("data-value", "12");
    await expect(page.getByTestId("quest-reward-list-item-tidewalker-greaves")).toContainText(
      "踏潮护腿（普通）",
    );
    const rewardShot = await page.screenshot({ path: info.outputPath("quest-ui-reward.png") });
    await info.attach("quest-ui-reward", { body: rewardShot, contentType: "image/png" });
    const before = (await smoke<State>(page, "getState")).player.inventory.filter(
      (s) => s?.defId === "tidewalker-greaves",
    ).length;
    state = await click(page, "quest-confirm-inn-salve");
    expect(state.quests.completed).toContain("inn-salve");
    expect(state.player.inventory.filter((s) => s?.defId === "tidewalker-greaves")).toHaveLength(
      before + 1,
    );
    await closeDialogue(page);

    // 背包里看得到这件奖励
    await toggle(page, "b", "inventory", true);
    const bag = page.getByTestId("inventory");
    await expect(bag.getByRole("button", { name: "踏潮护腿（普通）" })).toBeVisible();
    const bagShot = await page.screenshot({ path: info.outputPath("quest-ui-bag.png") });
    await info.attach("quest-ui-bag", { body: bagShot, contentType: "image/png" });
  } finally {
    await setManualClock(page, false);
  }
  expect(problems).toEqual([]);
});

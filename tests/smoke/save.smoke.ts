import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import { press, setManualClock, stepTicks, type SimState } from "./simClock";
import { continueCharacter, createCharacter } from "./startPage";

/**
 * M1-23 / GDD §10-5：关闭浏览器再打开，角色、背包、任务进度都在。
 * 用同一个用户数据目录启动两次真正的浏览器（launchPersistentContext），中间把整个浏览器关掉。
 * 第一次：新建角色，背包里放两件物品（测试开关 giveItem，代替打怪拾取），在港务长处接任务，
 * 再交付一次已完成的前置（测试开关 completeQuests），然后让页面进入隐藏状态（关标签页时浏览器也会这样），
 * 由自动存档写入。第二次：启动页选"继续"，规则层状态里角色、背包、任务都和关之前一样。
 */

interface State extends SimState {
  player: SimState["player"] & {
    classId: string;
    name: string;
    gold: number;
    inventory: ({ defId: string; quality: string } | null)[];
  };
  npcs: { id: number; defId: string; dialogue: unknown }[];
  quests: {
    active: { questId: string; progress: { objectiveIndex: number; count: number } }[];
    completed: string[];
  };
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

async function waitForWorld(page: Page): Promise<void> {
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await smoke<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);
}

async function openBrowser(dir: string, baseURL: string): Promise<BrowserContext> {
  return chromium.launchPersistentContext(dir, {
    channel: process.env["PW_CHANNEL"],
    baseURL,
    viewport: { width: 1280, height: 720 },
  });
}

test("关闭浏览器再打开：角色、背包、任务进度都在", async ({ baseURL }, info) => {
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("缺少 baseURL");
  const dir = mkdtempSync(join(tmpdir(), "yuanan-save-"));
  const problems: string[] = [];
  const watch = (page: Page): void => {
    page.on("console", (msg) => {
      if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
    });
    page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  };

  try {
    // ---- 第一次打开：新角色，拿物品，接任务 ----
    let browser = await openBrowser(dir, baseURL);
    let page = browser.pages()[0] ?? (await browser.newPage());
    watch(page);
    await page.goto("/");
    await createCharacter(page, { name: "归岸", classId: "tide-hunter" });
    await waitForWorld(page);
    await page.locator("canvas").click();
    await setManualClock(page, true);

    expect(await smoke<number>(page, "giveItem", "reef-blade", "rare")).toBe(0);
    expect(await smoke<number>(page, "giveItem", "kelp-vest", "fine")).toBe(1);
    await smoke(page, "completeQuests", ["gate-crawlers"]);

    let state = await smoke<State>(page, "getState");
    const harbormaster = state.npcs.find((n) => n.defId === "harbormaster")!;
    expect(await smoke<boolean>(page, "placePlayerNear", harbormaster.id, 1)).toBe(true);
    await stepTicks(page, 1);
    await press(page, "f", { type: "interact" });
    await stepTicks(page, 1);
    await page.getByTestId("quest-accept-harbor-message").click();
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
    state = (await stepTicks<State>(page, 1)).state;
    expect(state.quests.active.map((q) => q.questId)).toEqual(["harbor-message"]);
    const before = state;

    // 页面进入隐藏状态（切走或关标签页）：自动存档
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const raw = window.localStorage.getItem("yuanan.save.v1");
            if (raw === null) return null;
            const file = JSON.parse(raw) as {
              inventory: { slots: unknown[] };
              quests: { active: { questId: string }[] };
            };
            return {
              items: file.inventory.slots.filter((s) => s !== null).length,
              quests: file.quests.active.map((q) => q.questId),
            };
          }),
        { timeout: 10_000 },
      )
      .toEqual({ items: 2, quests: ["harbor-message"] });
    await browser.close();

    // ---- 第二次打开：选"继续"，数据都在 ----
    browser = await openBrowser(dir, baseURL);
    page = browser.pages()[0] ?? (await browser.newPage());
    watch(page);
    await page.goto("/");
    await expect(page.getByTestId("create-continue")).toContainText("归岸");
    await continueCharacter(page);
    await waitForWorld(page);
    const after = await smoke<State>(page, "getState");

    expect(after.player).toMatchObject({
      classId: "tide-hunter",
      name: "归岸",
      level: before.player.level,
      xp: before.player.xp,
      gold: before.player.gold,
    });
    expect(after.player.inventory).toEqual(before.player.inventory);
    expect(after.player.inventory.slice(0, 2)).toEqual([
      { defId: "reef-blade", quality: "rare" },
      { defId: "kelp-vest", quality: "fine" },
    ]);
    expect(after.quests).toEqual(before.quests);
    expect(after.quests.completed).toEqual(["gate-crawlers"]);
    const shot = await page.screenshot({ path: info.outputPath("save-reopened.png") });
    await info.attach("save-reopened", { body: shot, contentType: "image/png" });
    await browser.close();
    expect(problems).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

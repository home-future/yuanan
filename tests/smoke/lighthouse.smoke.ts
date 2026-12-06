import { expect, test, type Page } from "@playwright/test";
import { press, setManualClock, stepTicks, stepUntil, walk, type SimState } from "./simClock";
import { createCharacter, walkOutOfTown } from "./startPage";

/**
 * M1-17 新手引导（GDD §10-1 的数据基础，真人试玩由制作人确认）：
 * 新建角色 → 走到出生点旁边的镇门守卫卫岚，按 F 交谈，对话窗口里出现任务"镇门外的爬行者"和操作说明 →
 * 接受 → 走出镇门，Tab 选中最近的爬行者，按技能键直到它死 → 任务进度变成 1/2。
 * 全程手动时钟，用规则层的 tick 计时：从进入世界到第一只怪倒下不超过 3 分钟（3600 tick）。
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

test("新角色接下第一个任务，走出镇门打死第一只怪，任务进度推进", async ({ page }, info) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));

  await page.goto("/");
  await createCharacter(page, { name: "新手", classId: "mist-mage" });
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await smoke<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  const dialog = page.getByTestId("dialogue");
  await page.locator("canvas").click();
  await setManualClock(page, true);
  try {
    // 新角色的起始等级见 src/client/layout.ts 的 START_LEVEL
    const start = await smoke<State>(page, "getState");

    // 出生点 (17.5, 16.5)，镇门守卫 (19.5, 13.5)：按 D 往 +x、−y 走到守卫旁边，按 F 交谈
    const walked = await walk<State>(
      page,
      ["d"],
      { kind: "pos", axis: "y", op: "<=", value: 14.6 },
      80,
    );
    expect(walked.reached, "走到守卫旁边").toBe(true);
    await press(page, "f", { type: "interact" });
    await stepTicks(page, 1);
    await expect(dialog).toBeVisible();
    const quests = page.getByTestId("dialogue-quests");
    await expect(quests).toContainText("Tab");
    await expect(quests).toContainText("1 号技能");
    const offerShot = await page.screenshot({ path: info.outputPath("tutorial-offer.png") });
    await info.attach("tutorial-offer", { body: offerShot, contentType: "image/png" });

    await page.getByTestId("quest-accept-gate-crawlers").click();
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
    let state = (await stepTicks<State>(page, 1)).state;
    expect(state.quests.active.map((q) => q.questId)).toEqual(["gate-crawlers"]);
    await page.getByTestId("npc-panel-close").click();
    await stepTicks(page, 1);
    await expect(dialog).toBeHidden();

    // 按 A 退回出生点那一行，再按 D + S 走出镇门
    const back = await walk<State>(
      page,
      ["a"],
      { kind: "pos", axis: "y", op: ">=", value: 16.4 },
      80,
    );
    expect(back.reached, "回到出生点附近").toBe(true);
    await walkOutOfTown(page);

    await press(page, "Tab", { type: "cycleTarget" });
    state = (await stepTicks<State>(page, 1)).state;
    const target = state.monsters.find((m) => m.id === state.player.targetId);
    expect(target?.defId, "Tab 选中的最近的怪是潮裔爬行者").toBe("tide-crawler");

    const progress = (s: State): number =>
      s.quests.active.find((q) => q.questId === "gate-crawlers")?.progress.count ?? 0;
    const keys = ["3", "2", "1"];
    for (let i = 0; i < 60 && progress(state) === 0; i++) {
      await press(page, keys[i % keys.length] ?? "1", { type: "useSkill" });
      state = (await stepTicks<State>(page, 1)).state;
      if (progress(state) > 0) break;
      state = (await stepUntil<State>(page, { kind: "idle", targetId: null }, 200)).state;
    }
    expect(progress(state), "打死第一只爬行者后任务进度 1/2").toBe(1);
    expect(state.player.dead).toBe(false);
    const ticks = state.tick - start.tick;
    info.annotations.push({ type: "first-kill-ticks", description: String(ticks) });
    expect(ticks, "进入世界到第一只怪倒下的 tick 数").toBeLessThanOrEqual(3600);
    const killShot = await page.screenshot({ path: info.outputPath("tutorial-first-kill.png") });
    await info.attach("tutorial-first-kill", { body: killShot, contentType: "image/png" });
  } finally {
    await setManualClock(page, false);
  }
  expect(problems).toEqual([]);
});

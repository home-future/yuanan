import { expect, test, type Page } from "@playwright/test";
import { press, setManualClock, stepTicks, walk, type SimState } from "./simClock";
import { continueCharacter } from "./startPage";

/**
 * M1-14：NPC 与对话。
 * 1. 从出生点走到镇门守卫旁，按 F 交互：出现对话窗口；点一个选项转到下一段话，再点结束对话的选项，窗口关闭。
 * 2. 再和守卫交谈，用关闭按钮关窗口；再用 Esc 关窗口。
 * 3. 铁匠和药师的对话里都有"我有些东西想卖"，点了以后打开出售界面的入口（界面本身是 M1-13）。
 * 全程手动时钟。
 */

interface Npc {
  id: number;
  defId: string;
  pos: { x: number; y: number };
  dialogue: { withId: number; nodeId: string } | null;
}

interface State extends SimState {
  npcs: Npc[];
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

/** 按 F 交互并推进一步。 */
async function talk(page: Page): Promise<State> {
  await press(page, "f", { type: "interact" });
  return (await stepTicks<State>(page, 1)).state;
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

test("走近 NPC 交互出现对话窗口，可选择对话项并关闭；铁匠和药师能打开出售入口", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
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
        character: { classId: "tide-warden", name: "问路", level: 4, xp: 0 },
      }),
    );
  });
  await page.reload();
  await continueCharacter(page);
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await smoke<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  const start = await smoke<State>(page, "getState");
  expect(start.npcs).toHaveLength(8);
  const snapshot = await smoke<{
    entities: { id: number; anim: string }[];
    missingFrames: string[];
  }>(page, "renderSnapshot");
  for (const npc of start.npcs) {
    expect(
      snapshot.entities.some((e) => e.id === npc.id),
      `${npc.defId} 画在地图上`,
    ).toBe(true);
  }
  expect(snapshot.missingFrames).toEqual([]);

  const dialog = page.getByTestId("dialogue");
  await expect(dialog).toBeHidden();

  await page.locator("canvas").click();
  await setManualClock(page, true);
  try {
    // 出生点 (17.5, 16.5)，镇门守卫 (19.5, 13.5)：按 D 往 +x、−y 走，到 y ≤ 14.6 时离守卫约 1 格
    const guard = npcOf(start, "town-guard");
    const walked = await walk<State>(
      page,
      ["d"],
      { kind: "pos", axis: "y", op: "<=", value: 14.6 },
      80,
    );
    expect(walked.reached, "走到守卫旁边").toBe(true);
    const near = Math.hypot(
      walked.state.player.pos.x - guard.pos.x,
      walked.state.player.pos.y - guard.pos.y,
    );
    expect(near).toBeLessThanOrEqual(2);

    let state = await talk(page);
    expect(npcOf(state, "town-guard").dialogue?.nodeId).toBe("greeting");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("卫岚");
    await expect(page.getByTestId("dialogue-text")).toContainText("镇门");
    const shot = await page.screenshot({ path: info.outputPath("npc-dialogue.png") });
    await info.attach("npc-dialogue", { body: shot, contentType: "image/png" });

    // 选"外面有多危险？"：转到下一段话
    state = await click(page, "dialogue-choice-ask-danger");
    expect(npcOf(state, "town-guard").dialogue?.nodeId).toBe("danger");
    await expect(page.getByTestId("dialogue-text")).toContainText("藤壶巨蟹");
    // 选"知道了。"：对话结束，窗口关闭
    state = await click(page, "dialogue-choice-bye-danger");
    expect(npcOf(state, "town-guard").dialogue).toBeNull();
    await expect(dialog).toBeHidden();

    // 关闭按钮
    await talk(page);
    await expect(dialog).toBeVisible();
    state = await click(page, "npc-panel-close");
    expect(npcOf(state, "town-guard").dialogue).toBeNull();
    await expect(dialog).toBeHidden();

    // Esc
    await talk(page);
    await expect(dialog).toBeVisible();
    // 按住到指令进队列再松开（Phaser 在同一帧里先后收到按下和松开时不算按过）
    await page.keyboard.down("Escape");
    try {
      await page.waitForFunction(
        () => {
          const h = (
            window as unknown as Record<string, { pendingCommands(): { type: string }[] }>
          )["__yuananSmoke"];
          return h?.pendingCommands().some((c) => c.type === "closeDialogue") ?? false;
        },
        undefined,
        { polling: "raf", timeout: 10_000 },
      );
    } finally {
      await page.keyboard.up("Escape");
    }
    state = (await stepTicks<State>(page, 1)).state;
    expect(npcOf(state, "town-guard").dialogue).toBeNull();
    await expect(dialog).toBeHidden();

    // 铁匠、药师：对话里的出售选项打开出售界面的入口
    for (const [defId, name] of [
      ["blacksmith", "祁铁"],
      ["herbalist", "苏芷"],
    ] as const) {
      const npc = npcOf(state, defId);
      expect(await smoke<boolean>(page, "placePlayerNear", npc.id, 1)).toBe(true);
      await stepTicks(page, 1);
      state = await talk(page);
      expect(npcOf(state, defId).dialogue?.nodeId, `${defId} 开始对话`).toBe("greeting");
      await expect(dialog).toContainText(name);
      state = await click(page, "dialogue-choice-sell");
      expect(npcOf(state, defId).dialogue).toBeNull();
      const shop = page.getByTestId("shop");
      await expect(shop).toBeVisible();
      await expect(shop).toContainText(`${name} · 出售`);
      const png = await page.screenshot({ path: info.outputPath(`npc-shop-${defId}.png`) });
      await info.attach(`npc-shop-${defId}`, { body: png, contentType: "image/png" });
      await page.getByTestId("npc-panel-close").click();
      await expect(shop).toBeHidden();
    }
  } finally {
    await setManualClock(page, false);
  }
  expect(problems).toEqual([]);
});

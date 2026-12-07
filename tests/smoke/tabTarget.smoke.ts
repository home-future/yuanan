import { expect, test, type Page } from "@playwright/test";
import { createCharacter, walkOutOfTown } from "./startPage";
import { setManualClock, stepTicks, walk } from "./simClock";

/**
 * M1-30：贴近一只怪按 Tab，规则层状态里已选中这只怪；随后按 1 号技能不再报“请先选中一个目标”。
 * 按键用同一帧里的 keydown + keyup 模拟快速轻点：修复前 Phaser 的 JustDown 会被同帧的松开清掉，Tab 丢失。
 * 用潮卫（近战，原来会弹出“请先选中一个目标”的职业），手动时钟逐步推进，结果和帧率无关。
 */

interface Vec2 {
  x: number;
  y: number;
}

interface State {
  tick: number;
  player: {
    pos: Vec2;
    targetId: number | null;
    gcdUntil: number;
    cast: { skillId: string } | null;
  };
  monsters: { id: number; defId: string; dead: boolean; pos: Vec2 }[];
}

function getState(page: Page): Promise<State> {
  return page.evaluate(() => {
    const h = (window as unknown as Record<string, { getState(): unknown }>)["__yuananSmoke"];
    if (!h) throw new Error("缺少冒烟测试开关 __yuananSmoke");
    return h.getState();
  }) as Promise<State>;
}

/** 同步派发 keydown 和 keyup：两者一定落在同一个渲染帧之前。 */
function tapSameFrame(page: Page, key: string, keyCode: number): Promise<void> {
  return page.evaluate(
    ({ key, keyCode }) => {
      for (const type of ["keydown", "keyup"]) {
        const event = new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true });
        Object.defineProperty(event, "keyCode", { get: () => keyCode });
        Object.defineProperty(event, "which", { get: () => keyCode });
        window.dispatchEvent(event);
      }
    },
    { key, keyCode },
  );
}

/** 等渲染帧把指令收进队列。 */
function waitForCommand(page: Page, type: string): Promise<unknown> {
  return page.waitForFunction(
    (t) => {
      const h = (window as unknown as Record<string, { pendingCommands(): { type: string }[] }>)[
        "__yuananSmoke"
      ];
      return (h?.pendingCommands() ?? []).some((c) => c.type === t);
    },
    type,
    { polling: "raf", timeout: 10_000 },
  );
}

/** 逐步推进，直到 crawlerId 这只怪离玩家不超过 maxDist 格（怪会追过来）。 */
function stepUntilClose(page: Page, crawlerId: number, maxDist: number, maxTicks: number) {
  return page.evaluate(
    ({ crawlerId, maxDist, maxTicks }) => {
      const h = (window as unknown as Record<string, Record<string, (n?: number) => unknown>>)[
        "__yuananSmoke"
      ];
      if (!h) throw new Error("缺少冒烟测试开关 __yuananSmoke");
      type S = { player: { pos: Vec2 }; monsters: { id: number; pos: Vec2 }[] };
      const dist = (s: S): number => {
        const m = s.monsters.find((x) => x.id === crawlerId);
        if (!m) return Infinity;
        return Math.hypot(m.pos.x - s.player.pos.x, m.pos.y - s.player.pos.y);
      };
      let d = dist(h["getState"]?.() as S);
      for (let i = 0; i < maxTicks && d > maxDist; i++) {
        h["stepTicks"]?.(1);
        d = dist(h["getState"]?.() as S);
      }
      return d;
    },
    { crawlerId, maxDist, maxTicks },
  );
}

test("贴近潮裔爬行者快速轻点 Tab：选中它，1 号技能直接可放", async ({ page }) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));

  await page.goto("/");
  await createCharacter(page, { classId: "tide-warden", name: "守潮" });
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await getState(page)).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  await page.locator("canvas").click();
  await walkOutOfTown(page);
  await setManualClock(page, true);

  const before = await getState(page);
  const crawler = before.monsters.find((m) => m.defId === "tide-crawler" && !m.dead);
  if (!crawler) throw new Error("镇门外没有活着的潮裔爬行者");
  expect(before.player.targetId, "开始时没有目标").toBeNull();

  // 往爬行者（约 28.5, 15.5）走，进了仇恨范围它会迎上来，等它贴到身边
  await walk(page, ["d", "s"], { kind: "pos", axis: "x", op: ">=", value: 25 }, 200);
  const dist = await stepUntilClose(page, crawler.id, 1.5, 400);
  expect(dist, "爬行者贴到玩家身边").toBeLessThanOrEqual(1.5);

  await tapSameFrame(page, "Tab", 9);
  await waitForCommand(page, "cycleTarget");
  await stepTicks(page, 1);
  const selected = await getState(page);
  expect(selected.player.targetId, "Tab 选中贴身的爬行者").toBe(crawler.id);

  await tapSameFrame(page, "1", 49);
  await waitForCommand(page, "useSkill");
  const after = await stepTicks(page, 1);
  expect(
    after.rejects.filter((r) => r.reason === "noTarget"),
    "不报“请先选中一个目标”",
  ).toEqual([]);
  expect(
    after.state.player.cast !== null || after.state.player.gcdUntil > after.state.tick,
    "1 号技能已放出（在施法或进入公共冷却）",
  ).toBe(true);

  await setManualClock(page, false);
  expect(problems).toEqual([]);
});

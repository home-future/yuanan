import { expect, test, type Page } from "@playwright/test";
import { pngLumaVariance } from "./pngStats";
import { createCharacter, walkOutOfTown } from "./startPage";

/**
 * 灯塔湾地图（M1-07）：出生点截图作为 CI 产物；从出生点出镇门，经礁石海滩、礁石岭通道走到潮洞入口；
 * 栅栏挡住玩家；站到房屋后面时房屋墙淡出（alpha 0.5）。
 * 出生点 (17.5, 16.5) 在港口小镇东侧，镇门是 x = 21 上 y 14–18 的缺口，海滩从 x = 22 开始；
 * 镇门外的第一只怪在 (28.5, 15.5)，离安全区超过仇恨范围，在镇子里不会惊动它；
 * 礁石岭在 x = 42，通道是 y 17–21，潮洞入口从 x = 43 开始。
 *
 * 移动都是"按住方向键直到坐标满足条件"，不按固定时长断言距离：CI 机器帧率低（实测 7 fps）时，
 * 按住同样时长走出的距离不一定够。
 * 按键与规则层方向（iso.ts 的 screenDirToSim）：D + S = +x，A + S = +y，W = (−1, −1)/√2。
 */

interface State {
  tick: number;
  mapId: string;
  player: { pos: { x: number; y: number }; targetId: number | null; cast: unknown; dead: boolean };
  monsters: { id: number; ai: string; dead: boolean }[];
}

type Pos = State["player"]["pos"];

const getState = (page: Page): Promise<State> =>
  page.evaluate(() => {
    const h = (window as unknown as Record<string, { getState(): unknown }>)["__yuananSmoke"];
    if (!h) throw new Error("缺少冒烟测试开关 __yuananSmoke");
    return h.getState();
  }) as Promise<State>;

async function enter(page: Page): Promise<void> {
  await page.goto("/");
  await createCharacter(page);
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await getState(page)).tick, { timeout: 10_000 })
    .toBeGreaterThan(20);
  await page.locator("canvas").click({ position: { x: 640, y: 40 } }); // 让画布获得焦点
}

/** 同时按住几个键 ms 毫秒。 */
async function hold(page: Page, keys: string[], ms: number): Promise<void> {
  for (const k of keys) await page.keyboard.down(k);
  await page.waitForTimeout(ms);
  for (const k of keys) await page.keyboard.up(k);
  await page.waitForTimeout(150);
}

/**
 * 按住几个键，直到玩家坐标满足 done，或超时。每次读到的坐标都交给 onPos（用来检查一路上的约束）。
 * 返回松开按键后的状态。
 */
async function holdUntil(
  page: Page,
  keys: string[],
  done: (pos: Pos) => boolean,
  options: { timeout: number; onPos?: (pos: Pos) => void },
): Promise<State> {
  for (const k of keys) await page.keyboard.down(k);
  const deadline = Date.now() + options.timeout;
  try {
    for (;;) {
      const s = await getState(page);
      options.onPos?.(s.player.pos);
      if (done(s.player.pos) || s.player.dead || Date.now() > deadline) break;
      await page.waitForTimeout(50);
    }
  } finally {
    for (const k of keys) await page.keyboard.up(k);
  }
  await page.waitForTimeout(150);
  return getState(page);
}

/** 按住几个键，直到玩家连续 1 秒没有移动（被挡住），或超时。返回松开按键后的状态。 */
async function holdUntilStopped(
  page: Page,
  keys: string[],
  options: { timeout: number; onPos?: (pos: Pos) => void },
): Promise<State> {
  let last: Pos | null = null;
  let stillSince = Date.now();
  return holdUntil(
    page,
    keys,
    (pos) => {
      const now = Date.now();
      if (!last || Math.abs(pos.x - last.x) > 1e-6 || Math.abs(pos.y - last.y) > 1e-6) {
        last = pos;
        stillSince = now;
        return false;
      }
      return now - stillSince >= 1_000;
    },
    options,
  );
}

test("灯塔湾：出生点截图，出镇门经礁石海滩走到潮洞入口", async ({ page }, info) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));

  await enter(page);
  const start = await getState(page);
  expect(start.mapId).toBe("lighthouse-bay");
  expect(start.player.pos).toEqual({ x: 17.5, y: 16.5 });

  const png = await page.screenshot({ path: info.outputPath("map-spawn.png") });
  await info.attach("map-spawn", { body: png, contentType: "image/png" });
  expect(pngLumaVariance(png), "出生点截图的像素方差").toBeGreaterThan(100);

  // 镇门外的潮裔爬行者一出门就会迎上来挡路：出镇门后用 Tab 选中它，用雾弹（1 号键）打死，再往东走
  await walkOutOfTown(page);
  await hold(page, ["Tab"], 80);
  await expect.poll(async () => (await getState(page)).player.targetId).not.toBeNull();
  const targetId = (await getState(page)).player.targetId;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const s = await getState(page);
    if (s.monsters.find((m) => m.id === targetId)?.dead) break;
    if (!s.player.cast) await hold(page, ["1"], 80);
    await page.waitForTimeout(100);
  }
  expect(
    (await getState(page)).monsters.find((m) => m.id === targetId)?.dead,
    "打死镇门外的怪",
  ).toBe(true);

  // 穿过镇门进入海滩
  const beach = await holdUntil(page, ["d", "s"], (p) => p.x >= 22.5, { timeout: 15_000 });
  expect(beach.player.pos.x, "走出镇门到海滩（x ≥ 22）").toBeGreaterThanOrEqual(22);

  // 往 +y 走到礁石岭通道所在的行（y 17–21），再往 +x 穿过通道进入潮洞入口
  const lane = await holdUntil(page, ["a", "s"], (p) => p.y >= 18.4, { timeout: 10_000 });
  expect(lane.player.pos.y, "走到通道所在的行").toBeGreaterThanOrEqual(18.4);
  const cave = await holdUntil(page, ["d", "s"], (p) => p.x >= 43.5, { timeout: 30_000 });
  expect(cave.player.dead, "一路上没有被打死").toBe(false);
  expect(cave.player.pos.x, "穿过礁石岭通道到潮洞入口（x ≥ 43）").toBeGreaterThanOrEqual(43.5);
  expect(problems).toEqual([]);
});

test("灯塔湾：镇门以外的栅栏挡住玩家", async ({ page }) => {
  test.setTimeout(60_000);
  await enter(page);
  // 先往西北走到 y ≈ 11.5，一直在安全区里，不会惊动镇门外的怪
  const north = await holdUntil(page, ["w"], (p) => p.y <= 11.6, { timeout: 10_000 });
  expect(north.player.pos.y).toBeLessThanOrEqual(11.6);
  expect(north.player.pos.y, "停在 y 11 这一行").toBeGreaterThan(11.3);
  expect(north.monsters[0]?.ai, "镇门外的怪没被惊动").toBe("idle");

  // 再往 +x 一直走，撞上 x = 21 的栅栏（镇门以北）后停住；一路上不越过栅栏
  let maxX = north.player.pos.x;
  const after = await holdUntilStopped(page, ["d", "s"], {
    timeout: 15_000,
    onPos: (p) => (maxX = Math.max(maxX, p.x)),
  });
  expect(after.player.pos.x, "走到栅栏跟前").toBeGreaterThan(20.5);
  expect(maxX, "没有越过栅栏").toBeLessThan(21);
  expect(after.player.pos.y, "一直在镇门以北").toBeLessThan(14);
});

interface FadedProp {
  cell: { x: number; y: number };
  frame: string;
  alpha: number;
}

const fadedProps = (page: Page): Promise<FadedProp[]> =>
  page.evaluate(() => {
    const h = (window as unknown as Record<string, { renderSnapshot(): unknown }>)["__yuananSmoke"];
    if (!h) throw new Error("缺少冒烟测试开关 __yuananSmoke");
    return (h.renderSnapshot() as { fadedProps: FadedProp[] }).fadedProps;
  });

test("灯塔湾：站到房屋后面时房屋墙变半透明", async ({ page }, info) => {
  test.setTimeout(60_000);
  await enter(page);
  // 出生点前面没有遮挡
  expect(await fadedProps(page)).toEqual([]);

  // 先往西北走到 y ≈ 13.5，再往 −x（W + A）沿第 13 行走到 x ≤ 5：
  // 正好站在杂货铺（x 2–5，y 14–18）的北侧，也就是屏幕上房屋墙的后面
  const row = await holdUntil(page, ["w"], (p) => p.y <= 13.6, { timeout: 10_000 });
  expect(row.player.pos.y).toBeLessThanOrEqual(13.6);
  const behind = await holdUntil(page, ["w", "a"], (p) => p.x <= 5, { timeout: 15_000 });
  expect(behind.player.pos.x, "走到杂货铺北侧").toBeLessThanOrEqual(5);
  expect(behind.player.pos.y, "还在房屋北侧").toBeLessThan(14);

  await expect
    .poll(async () => (await fadedProps(page)).filter((p) => p.frame === "shore/house-wall"))
    .not.toEqual([]);
  const faded = await fadedProps(page);
  for (const p of faded) expect(p.alpha, `${p.frame} (${p.cell.x}, ${p.cell.y})`).toBe(0.5);
  expect(faded.some((p) => p.cell.y === 14 && p.cell.x >= 2 && p.cell.x <= 5)).toBe(true);

  const png = await page.screenshot({ path: info.outputPath("map-occlusion.png") });
  await info.attach("map-occlusion", { body: png, contentType: "image/png" });
});

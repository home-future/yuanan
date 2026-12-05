import { expect, test, type Page } from "@playwright/test";
import { pngLumaVariance } from "./pngStats";
import { createCharacter } from "./startPage";

/**
 * 灯塔湾地图（M1-07）：出生点截图作为 CI 产物；从出生点出镇门走到礁石海滩；栅栏挡住玩家。
 * 出生点 (17.5, 16.5) 在港口小镇东侧，镇门是 x = 21 上 y 14–18 的缺口，海滩从 x = 22 开始。
 */

interface State {
  tick: number;
  mapId: string;
  player: { pos: { x: number; y: number }; targetId: number | null; cast: unknown };
  monsters: { id: number; dead: boolean }[];
}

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

test("灯塔湾：出生点截图，出镇门走到礁石海滩", async ({ page }, info) => {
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

  // 镇门外的潮裔爬行者会迎上来挡路：先用 Tab 选中它，用雾弹（1 号键）打死，再出门
  await hold(page, ["Tab"], 80);
  await expect.poll(async () => (await getState(page)).player.targetId).not.toBeNull();
  const targetId = (await getState(page)).player.targetId;
  const deadline = Date.now() + 30_000;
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

  // D + S 是屏幕右下，对应规则层 +x：穿过镇门进入海滩
  await hold(page, ["d", "s"], 1_800);
  const beach = await getState(page);
  expect(beach.player.pos.x, "走出镇门到海滩（x ≥ 22）").toBeGreaterThanOrEqual(22);
  expect(problems).toEqual([]);
});

test("灯塔湾：镇门以外的栅栏挡住玩家", async ({ page }) => {
  await enter(page);
  // D 是屏幕右，对应规则层 (1, −1)/√2：斜向撞上 x = 21 的栅栏（y < 14 处）后沿栅栏滑行
  await hold(page, ["d"], 2_500);
  const after = await getState(page);
  expect(after.player.pos.y).toBeLessThan(14);
  expect(after.player.pos.x).toBeLessThan(21);
});

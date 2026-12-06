import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { pngLumaVariance } from "./pngStats";
import { createCharacter, walkOutOfTown } from "./startPage";

/** 画面冒烟（ADR 0009、程序设计 §8 "客户端画面"）：动画状态、粒子预算、截图非空。 */

interface Snapshot {
  entities: { id: number; spriteId: string; anim: string; dir: string; depth: number }[];
  liveParticles: number;
  missingFrames: string[];
}

interface State {
  player: { id: number; targetId: number | null; cast: unknown; level: number; xp: number };
  monsters: { id: number; dead: boolean }[];
  tick: number;
}

const hooks = (page: Page, fn: "renderSnapshot" | "getState" | "fps"): Promise<unknown> =>
  page.evaluate((name) => {
    const h = (window as unknown as Record<string, Record<string, () => unknown>>)["__yuananSmoke"];
    if (!h) throw new Error("缺少冒烟测试开关 __yuananSmoke");
    const f = h[name];
    if (!f) throw new Error(`缺少 ${name}`);
    return f();
  }, fn);

const snapshot = (page: Page): Promise<Snapshot> =>
  hooks(page, "renderSnapshot") as Promise<Snapshot>;
const state = (page: Page): Promise<State> => hooks(page, "getState") as Promise<State>;

async function tap(page: Page, key: string): Promise<void> {
  await page.keyboard.down(key);
  await page.waitForTimeout(80);
  await page.keyboard.up(key);
}

/** 截图，作为测试产物保存，并检查画面非空（灰度方差超过阈值）。 */
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.screenshot({ path: info.outputPath(`${name}.png`) });
  await info.attach(name, { body: png, contentType: "image/png" });
  expect(pngLumaVariance(png), `${name} 截图的像素方差`).toBeGreaterThan(100);
}

test("等距画面：待机、施法、击杀后的动画与截图", async ({ page }, info) => {
  // 击杀循环自己最多等 40 秒；CI 机器只有约 7 fps，默认的 30 秒测试超时不够
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));

  await page.goto("/");
  await createCharacter(page);
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect.poll(async () => (await state(page)).tick, { timeout: 10_000 }).toBeGreaterThan(20);

  const first = await snapshot(page);
  expect(first.missingFrames).toEqual([]);
  // 灯塔湾有多个刷新点（M1-07）：玩家一个，其余都是潮裔爬行者
  expect([...new Set(first.entities.map((e) => e.spriteId))].sort()).toEqual([
    "mist-mage",
    "tide-crawler",
  ]);
  expect(first.entities.every((e) => e.anim === "idle")).toBe(true);
  await shot(page, info, "1-idle");

  await page.locator("canvas").click({ position: { x: 640, y: 40 } });
  await walkOutOfTown(page); // 出生点在安全区里，打不到怪
  const s0 = await state(page);
  const playerId = s0.player.id;
  const monsterId = s0.monsters[0]?.id;
  await tap(page, "Tab");
  await expect.poll(async () => (await state(page)).player.targetId).toBe(monsterId);

  // 霜矢有 1.5 秒施法条：施法中玩家动画为 cast
  await tap(page, "2");
  await expect
    .poll(async () => (await snapshot(page)).entities.find((e) => e.id === playerId)?.anim, {
      timeout: 3_000,
      intervals: [50],
    })
    .toBe("cast");
  await shot(page, info, "2-casting");

  let maxParticles = 0;
  const deadline = Date.now() + 40_000;
  const keys = ["3", "2", "1"];
  for (let i = 0; Date.now() < deadline; i++) {
    const s = await state(page);
    if (s.monsters.find((m) => m.id === monsterId)?.dead) break;
    if (!s.player.cast) await tap(page, keys[i % keys.length] ?? "1");
    for (let j = 0; j < 4; j++) {
      maxParticles = Math.max(maxParticles, (await snapshot(page)).liveParticles);
      await page.waitForTimeout(60);
    }
  }
  expect((await state(page)).monsters.find((m) => m.id === monsterId)?.dead, "40 秒内打死怪").toBe(
    true,
  );

  await expect
    .poll(async () => (await snapshot(page)).entities.find((e) => e.id === monsterId)?.anim, {
      timeout: 3_000,
    })
    .toBe("death");
  await page.waitForTimeout(700); // 死亡动画播完
  await shot(page, info, "3-killed");

  const last = await snapshot(page);
  expect(last.missingFrames).toEqual([]);
  expect(maxParticles, "同屏存活粒子数").toBeLessThanOrEqual(400);
  expect(last.liveParticles).toBeLessThanOrEqual(400);

  const fps = (await hooks(page, "fps")) as number;
  await info.attach("fps", { body: `${fps.toFixed(1)}`, contentType: "text/plain" });
  console.log(`冒烟测试浏览器帧率（Phaser actualFps）：${fps.toFixed(1)}`);
  expect(problems).toEqual([]);
});

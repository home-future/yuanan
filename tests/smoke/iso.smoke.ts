import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { pngLumaVariance } from "./pngStats";
import { press, setManualClock, stepTicks, stepUntil } from "./simClock";
import { createCharacter, walkOutOfTown } from "./startPage";

/**
 * 画面冒烟（ADR 0009、程序设计 §8 "客户端画面"）：动画状态、粒子预算、截图非空。
 * 规则层用手动时钟逐步推进（simClock.ts），结果和帧率无关；动画、弹道和粒子仍按渲染帧播放，
 * 所以动画相关的断言都是按画面快照的状态轮询，不按固定时间等待。
 */

interface Snapshot {
  entities: {
    id: number;
    spriteId: string;
    anim: string;
    dir: string;
    depth: number;
    playing: boolean;
  }[];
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

/** 截图，作为测试产物保存，并检查画面非空（灰度方差超过阈值）。 */
async function shot(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.screenshot({ path: info.outputPath(`${name}.png`) });
  await info.attach(name, { body: png, contentType: "image/png" });
  expect(pngLumaVariance(png), `${name} 截图的像素方差`).toBeGreaterThan(100);
}

test("等距画面：待机、施法、击杀后的动画与截图", async ({ page }, info) => {
  // CI 机器只有约 7 fps，每次按键都要等渲染帧把指令收进队列，默认的 30 秒测试超时不够
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text());
  });
  page.on("pageerror", (e) => problems.push(e.message));

  await page.goto("/");
  await createCharacter(page);
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 30_000 });
  await setManualClock(page, true);

  const first = await snapshot(page);
  expect(first.missingFrames).toEqual([]);
  // 灯塔湾有多个刷新点（M1-07）：玩家一个，其余是 3 种普通怪、2 种精英怪（M1-08）和首领锈锚（M1-09）；
  // 港口小镇和潮洞入口还有 8 个 NPC（M1-14）
  expect([...new Set(first.entities.map((e) => e.spriteId))].sort()).toEqual([
    "barnacle-brute",
    "cave-flitter",
    "kelp-shambler",
    "mist-mage",
    "npc-blacksmith",
    "npc-harbormaster",
    "npc-herbalist",
    "npc-innkeeper",
    "npc-lighthouse-keeper",
    "npc-merchant",
    "npc-tide-scout",
    "npc-town-guard",
    "rust-anchor",
    "tide-crawler",
    "tide-seer",
  ]);
  expect(first.entities.every((e) => e.anim === "idle")).toBe(true);
  await shot(page, info, "1-idle");

  await page.locator("canvas").click({ position: { x: 640, y: 40 } });
  await walkOutOfTown(page); // 出生点在安全区里，打不到怪
  const s0 = await state(page);
  const playerId = s0.player.id;
  const monsterId = s0.monsters[0]?.id;
  await press(page, "Tab", { type: "cycleTarget" });
  expect((await stepTicks<State>(page, 1)).state.player.targetId).toBe(monsterId);

  // 霜矢有 1.5 秒施法条：施法中玩家动画为 cast。规则层停在施法中，
  // 渲染帧照常刷新动画（刚挨打时先播 hit，播完回到 cast），按快照轮询
  await press(page, "2", { type: "useSkill", skillId: "frost-bolt" });
  expect((await stepTicks<State>(page, 1)).state.player.cast).not.toBeNull();
  await expect
    .poll(async () => (await snapshot(page)).entities.find((e) => e.id === playerId)?.anim, {
      timeout: 15_000,
    })
    .toBe("cast");
  await shot(page, info, "2-casting");

  let maxParticles = 0;
  let dead = false;
  const keys = ["3", "2", "1"] as const;
  for (let i = 0; i < 40 && !dead; i++) {
    const s = (await stepTicks<State>(page, 0)).state;
    if (!s.player.cast) await press(page, keys[i % keys.length] ?? "1", { type: "useSkill" });
    const r = await stepUntil<State>(page, { kind: "idle", targetId: monsterId ?? null }, 200);
    maxParticles = Math.max(maxParticles, (await snapshot(page)).liveParticles);
    dead = r.state.monsters.find((m) => m.id === monsterId)?.dead ?? false;
  }
  expect(dead, "打死怪").toBe(true);

  // 弹道到达后才播死亡；死亡动画不循环，播完再截图
  await expect
    .poll(
      async () => {
        const e = (await snapshot(page)).entities.find((v) => v.id === monsterId);
        return e ? `${e.anim}${e.playing ? "" : ":done"}` : null;
      },
      { timeout: 30_000 },
    )
    .toBe("death:done");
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

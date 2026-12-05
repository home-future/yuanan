import { expect, test, type Page } from "@playwright/test";
import { createCharacter, savedCharacter, walkOutOfTown } from "./startPage";

/** 潮卫（M1-03）：在启动页创建潮卫，进入世界后嘲讽把怪拉过来，用近战技能打死它。 */

interface State {
  tick: number;
  player: {
    id: number;
    classId: string;
    level: number;
    xp: number;
    targetId: number | null;
    dead: boolean;
    resource: { kind: string; value: number; max: number } | null;
  };
  monsters: { id: number; dead: boolean; forcedTargetId: number | null }[];
}

interface Snapshot {
  entities: { id: number; spriteId: string }[];
  missingFrames: string[];
}

function hook<T>(page: Page, name: "getState" | "renderSnapshot"): Promise<T> {
  return page.evaluate((fn) => {
    const h = (window as unknown as Record<string, Record<string, () => unknown>>)["__yuananSmoke"];
    if (!h) throw new Error("缺少冒烟测试开关 __yuananSmoke");
    const f = h[fn];
    if (!f) throw new Error(`缺少 ${fn}`);
    return f();
  }, name) as Promise<T>;
}

async function tap(page: Page, key: string): Promise<void> {
  await page.keyboard.down(key);
  await page.waitForTimeout(80);
  await page.keyboard.up(key);
}

test("创建潮卫，嘲讽拉怪并用近战技能打死一只普通怪", async ({ page }, info) => {
  test.setTimeout(90_000); // 击杀最多等 40 秒，CI 约 7 fps
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));

  await page.goto("/");
  await createCharacter(page, { classId: "tide-warden", name: "守潮" });
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await hook<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  const before = await hook<State>(page, "getState");
  expect(before.player.classId).toBe("tide-warden");
  expect(before.player.resource).toMatchObject({ kind: "rage", value: 0 });
  expect(await savedCharacter(page)).toMatchObject({ classId: "tide-warden", name: "守潮" });
  const snap = await hook<Snapshot>(page, "renderSnapshot");
  expect(snap.entities.find((e) => e.id === before.player.id)?.spriteId).toBe("tide-warden");
  expect(snap.missingFrames).toEqual([]);

  await page.locator("canvas").click();
  await walkOutOfTown(page); // 出生点在安全区里，够不着怪
  await tap(page, "Tab");
  const monsterId = before.monsters[0]?.id;
  await expect
    .poll(async () => (await hook<State>(page, "getState")).player.targetId, { timeout: 5_000 })
    .toBe(monsterId);

  // 3 号键是嘲讽（4 级解锁）：怪被强制攻击潮卫并追过来
  await tap(page, "3");
  await expect
    .poll(
      async () =>
        (await hook<State>(page, "getState")).monsters.find((m) => m.id === monsterId)
          ?.forcedTargetId,
      { timeout: 5_000 },
    )
    .toBe(before.player.id);

  let sawRage = false;
  const deadline = Date.now() + 40_000;
  for (let i = 0; ; i++) {
    const now = await hook<State>(page, "getState");
    if ((now.player.resource?.value ?? 0) > 0) sawRage = true;
    if (now.player.level !== before.player.level || now.player.xp !== before.player.xp) break;
    expect(now.player.dead).toBe(false);
    if (Date.now() > deadline) throw new Error("40 秒内没有打死怪");
    await tap(page, i % 2 === 0 ? "2" : "1");
    await page.waitForTimeout(150);
  }
  expect(sawRage).toBe(true);

  const png = await page.screenshot({ path: info.outputPath("tide-warden-kill.png") });
  await info.attach("tide-warden-kill", { body: png, contentType: "image/png" });
  expect(problems).toEqual([]);
});

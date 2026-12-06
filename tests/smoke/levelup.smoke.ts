import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { continueCharacter, savedCharacter, walkOutOfTown } from "./startPage";

/**
 * 经验与升级（M1-10）：5 级雾术师差 1 点经验升 6 级，打死一只怪后升级，
 * 技能栏上出现 6 级解锁的雾隐闪现并有升级提示，4 号键能放出它，升级后的等级写进存档。
 */

interface State {
  tick: number;
  player: {
    level: number;
    xp: number;
    targetId: number | null;
    dead: boolean;
    cooldowns: Record<string, number>;
  };
  monsters: { id: number }[];
}

interface Hud {
  hud: { slots: { keyLabel: string; skillId: string }[] } | null;
  levelUp: { title: string; detail: string | null } | null;
}

function hook<T>(page: Page, name: "getState" | "getHud"): Promise<T> {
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

/** 5 → 6 级要的经验取自内容（content/balance/global.json 的 xpToNext[4]），调数值后不用改测试。 */
const xpToSix = (
  JSON.parse(readFileSync("content/balance/global.json", "utf8")) as { xpToNext: number[] }
).xpToNext[4];
if (xpToSix === undefined) throw new Error("global.json 缺少 5 → 6 级的 xpToNext");
const startXp = xpToSix - 1;

const slotSkills = async (page: Page): Promise<string[]> =>
  ((await hook<Hud>(page, "getHud")).hud?.slots ?? []).map((s) => s.skillId);

test("升级：技能栏出现新解锁的技能，有升级提示，并存档", async ({ page }, info) => {
  test.setTimeout(90_000); // 击杀最多等 40 秒，CI 约 7 fps
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));

  // 先写一份 5 级、差 1 点升级的存档，再从启动页继续
  await page.goto("/");
  await page.evaluate((xp) => {
    window.localStorage.setItem(
      "yuanan.save.v1",
      JSON.stringify({
        schemaVersion: 1,
        savedAt: new Date().toISOString(),
        character: { classId: "mist-mage", name: "升级", level: 5, xp },
      }),
    );
  }, startXp);
  await page.reload();
  await continueCharacter(page);
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await hook<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  const before = await hook<State>(page, "getState");
  expect(before.player).toMatchObject({ level: 5, xp: startXp });
  expect(await slotSkills(page)).toEqual(["mist-bolt", "frost-bolt", "kindle"]);
  expect((await hook<Hud>(page, "getHud")).levelUp).toBeNull();

  await page.locator("canvas").click();
  await walkOutOfTown(page); // 出生点在安全区里，够不着怪
  await tap(page, "Tab");
  await expect
    .poll(async () => (await hook<State>(page, "getState")).player.targetId, { timeout: 5_000 })
    .toBe(before.monsters[0]?.id);

  const deadline = Date.now() + 40_000;
  for (let i = 0; ; i++) {
    const now = await hook<State>(page, "getState");
    if (now.player.level > before.player.level) break;
    expect(now.player.dead).toBe(false);
    if (Date.now() > deadline) throw new Error("40 秒内没有打死怪");
    await tap(page, ["3", "2", "1"][i % 3] ?? "1");
    await page.waitForTimeout(150);
  }

  const leveled = await hook<State>(page, "getState");
  expect(leveled.player.level).toBe(6);
  const hud = await hook<Hud>(page, "getHud");
  expect(hud.levelUp).toMatchObject({ title: "升级！等级 6", detail: "学会新技能：雾隐闪现" });
  expect(hud.hud?.slots.map((s) => [s.keyLabel, s.skillId])).toEqual([
    ["1", "mist-bolt"],
    ["2", "frost-bolt"],
    ["3", "kindle"],
    ["4", "mist-blink"],
  ]);
  const png = await page.screenshot({ path: info.outputPath("level-up.png") });
  await info.attach("level-up", { body: png, contentType: "image/png" });

  // 4 号键放出新技能（雾隐闪现有 15 秒冷却，放出后冷却开始）
  await tap(page, "4");
  await expect
    .poll(
      async () => {
        const s = await hook<State>(page, "getState");
        return (s.player.cooldowns["mist-blink"] ?? 0) > s.tick;
      },
      { timeout: 5_000 },
    )
    .toBe(true);

  // 升级请求存档：脱战后写进 localStorage
  await expect.poll(async () => (await savedCharacter(page))?.level, { timeout: 15_000 }).toBe(6);
  expect(problems).toEqual([]);
});

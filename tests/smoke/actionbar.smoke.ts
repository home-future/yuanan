import { expect, test, type Page } from "@playwright/test";
import { continueCharacter, walkOutOfTown } from "./startPage";

/**
 * 技能栏 1–6 与战斗反馈（M1-21）：8 级雾术师的技能栏按解锁顺序排 5 个技能；
 * 没选目标时放技能有"请先选中一个目标"的提示；公共冷却期间按另一个技能键，那一格闪烁且技能不触发。
 */

interface State {
  tick: number;
  player: {
    targetId: number | null;
    gcdUntil: number;
    cast: { skillId: string } | null;
    cooldowns: Record<string, number>;
  };
  monsters: { id: number }[];
}

interface Hud {
  hud: { slots: { keyLabel: string; skillId: string }[] } | null;
  prompt: string | null;
  flashing: string[];
}

interface Reject {
  reason: string;
  skillId: string | null;
  text: string;
}

function hook<T>(page: Page, name: "getState" | "getHud" | "getRejects"): Promise<T> {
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
  await page.waitForTimeout(60);
  await page.keyboard.up(key);
}

test("技能栏：无目标提示；公共冷却中按另一个技能键会闪烁且不触发", async ({ page }, info) => {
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
        character: { classId: "mist-mage", name: "动作条", level: 8, xp: 0 },
      }),
    );
  });
  await page.reload();
  await continueCharacter(page);
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await hook<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  // 1–5 号键依次对应已解锁的 5 个技能
  const hud = await hook<Hud>(page, "getHud");
  expect(hud.hud?.slots.map((s) => [s.keyLabel, s.skillId])).toEqual([
    ["1", "mist-bolt"],
    ["2", "frost-bolt"],
    ["3", "kindle"],
    ["4", "mist-blink"],
    ["5", "mana-surge"],
  ]);

  await page.locator("canvas").click();
  expect((await hook<State>(page, "getState")).player.targetId).toBeNull();

  // 没选目标：1 号键被拒，提示"请先选中一个目标"
  await tap(page, "1");
  await expect
    .poll(async () => (await hook<Reject[]>(page, "getRejects")).map((r) => r.reason))
    .toContain("noTarget");
  const noTarget = (await hook<Reject[]>(page, "getRejects")).find((r) => r.reason === "noTarget");
  expect(noTarget).toMatchObject({ skillId: "mist-bolt", text: "请先选中一个目标" });
  expect((await hook<State>(page, "getState")).player.cast).toBeNull();

  await walkOutOfTown(page); // 出生点在安全区里，最后放雾弹时怪要在射程内
  const before = await hook<State>(page, "getState");
  await tap(page, "Tab");
  await expect
    .poll(async () => (await hook<State>(page, "getState")).player.targetId, { timeout: 5_000 })
    .toBe(before.monsters[0]?.id);

  // 5 号键：法力涌流是瞬发技能，触发 1 秒公共冷却
  await tap(page, "5");
  await expect
    .poll(
      async () => {
        const s = await hook<State>(page, "getState");
        return (s.player.cooldowns["mana-surge"] ?? 0) > s.tick;
      },
      { timeout: 2_000 },
    )
    .toBe(true);
  const gcd = await hook<State>(page, "getState");
  expect(gcd.player.gcdUntil).toBeGreaterThan(gcd.tick);

  // 公共冷却期间按 1 号键：被拒（onGcd），雾弹那一格闪烁，雾弹没有开始施法。
  // 按键要等到下一个逻辑步才变成 commandRejected，闪烁只持续 500 ms；帧率低时（CI 上约 15 fps）
  // 松开按键后立刻去读可能还没处理，多等几次往返又可能错过窗口。所以在按键前就开始在页面里逐帧检查，
  // 在出现 onGcd 拒绝的那一帧同时取界面和规则层状态。
  const firstRejectFrame = page.waitForFunction(
    () => {
      const h = (window as unknown as Record<string, Record<string, () => unknown>>)[
        "__yuananSmoke"
      ];
      if (!h?.["getHud"] || !h["getState"] || !h["getRejects"]) return null;
      const rejects = h["getRejects"]() as { reason: string }[];
      if (!rejects.some((r) => r.reason === "onGcd")) return null;
      return { hud: h["getHud"](), state: h["getState"]() };
    },
    undefined,
    { polling: "raf", timeout: 5_000 },
  );
  await tap(page, "1");
  const { hud: flashing, state: after } = (await (await firstRejectFrame).jsonValue()) as {
    hud: Hud;
    state: State;
  };
  expect(after.tick).toBeLessThan(gcd.player.gcdUntil);
  expect(after.player.cast).toBeNull();
  expect(after.player.gcdUntil).toBe(gcd.player.gcdUntil);
  expect(flashing.flashing).toContain("mist-bolt");
  expect(flashing.prompt).toBe("公共冷却中");
  const onGcd = (await hook<Reject[]>(page, "getRejects")).filter((r) => r.reason === "onGcd");
  expect(onGcd).toEqual([{ reason: "onGcd", skillId: "mist-bolt", text: "公共冷却中" }]);
  const png = await page.screenshot({ path: info.outputPath("gcd-reject.png") });
  await info.attach("gcd-reject", { body: png, contentType: "image/png" });

  // 公共冷却结束后同一个键能正常放出
  await expect
    .poll(async () => {
      const s = await hook<State>(page, "getState");
      return s.tick >= gcd.player.gcdUntil;
    })
    .toBe(true);
  await tap(page, "1");
  await expect
    .poll(async () => (await hook<State>(page, "getState")).player.cast?.skillId ?? null, {
      timeout: 2_000,
    })
    .toBe("mist-bolt");

  expect(problems).toEqual([]);
});

import { expect, test, type Page } from "@playwright/test";
import { press, setManualClock, stepTicks, stepUntil } from "./simClock";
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

function hook<T>(page: Page, name: "getState" | "getHud"): Promise<T> {
  return page.evaluate((fn) => {
    const h = (window as unknown as Record<string, Record<string, () => unknown>>)["__yuananSmoke"];
    if (!h) throw new Error("缺少冒烟测试开关 __yuananSmoke");
    const f = h[fn];
    if (!f) throw new Error(`缺少 ${fn}`);
    return f();
  }, name) as Promise<T>;
}

test("技能栏：无目标提示；公共冷却中按另一个技能键会闪烁且不触发", async ({ page }, info) => {
  // 每次按键都要等渲染帧把指令收进队列；CI 约 7 fps，默认的 30 秒测试超时不够
  test.setTimeout(90_000);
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
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 30_000 });
  await expect
    .poll(async () => (await hook<State>(page, "getState")).tick, { timeout: 30_000 })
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

  // 之后用手动时钟逐个逻辑步推进（simClock.ts）：公共冷却只有 1 秒（20 步），闪烁只有 500 ms，
  // CI 帧率低（约 7 fps）时按真实时间推进，两次读取之间就可能错过。按下按键后先等指令进队列，
  // 再推进一步，在同一时刻读规则层状态和界面数据。
  await setManualClock(page, true);
  await page.locator("canvas").click();
  expect((await hook<State>(page, "getState")).player.targetId).toBeNull();

  // 没选目标：1 号键被拒，提示"请先选中一个目标"
  await press(page, "1", { type: "useSkill", skillId: "mist-bolt" });
  const noTargetStep = await stepTicks(page, 1);
  const noTarget = noTargetStep.rejects.find((r) => r.reason === "noTarget");
  expect(noTarget).toMatchObject({ skillId: "mist-bolt", text: "请先选中一个目标" });
  expect(noTargetStep.state.player.cast).toBeNull();

  await walkOutOfTown(page); // 出生点在安全区里，最后放雾弹时怪要在射程内
  const before = await hook<State>(page, "getState");
  await press(page, "Tab", { type: "cycleTarget" });
  expect((await stepTicks(page, 1)).state.player.targetId).toBe(before.monsters[0]?.id);

  // 5 号键：法力涌流是瞬发技能，触发 1 秒公共冷却
  await press(page, "5", { type: "useSkill", skillId: "mana-surge" });
  const gcd = (await stepTicks<State>(page, 1)).state;
  expect(gcd.player.cooldowns["mana-surge"] ?? 0).toBeGreaterThan(gcd.tick);
  expect(gcd.player.gcdUntil).toBeGreaterThan(gcd.tick);

  // 公共冷却期间按 1 号键：被拒（onGcd），雾弹那一格闪烁，雾弹没有开始施法
  await press(page, "1", { type: "useSkill", skillId: "mist-bolt" });
  const rejected = await stepTicks<State>(page, 1);
  const after = rejected.state;
  const flashing = rejected.hud as Hud;
  expect(after.tick).toBeLessThan(gcd.player.gcdUntil);
  expect(after.player.cast).toBeNull();
  expect(after.player.gcdUntil).toBe(gcd.player.gcdUntil);
  expect(flashing.flashing).toContain("mist-bolt");
  expect(flashing.prompt).toBe("公共冷却中");
  const onGcd = rejected.rejects.filter((r) => r.reason === "onGcd");
  expect(onGcd).toEqual([{ reason: "onGcd", skillId: "mist-bolt", text: "公共冷却中" }]);
  const png = await page.screenshot({ path: info.outputPath("gcd-reject.png") });
  await info.attach("gcd-reject", { body: png, contentType: "image/png" });

  // 公共冷却结束后同一个键能正常放出
  const ready = await stepUntil(page, { kind: "tick", atLeast: gcd.player.gcdUntil }, 100);
  expect(ready.reached).toBe(true);
  await press(page, "1", { type: "useSkill", skillId: "mist-bolt" });
  expect((await stepTicks(page, 1)).state.player.cast?.skillId ?? null).toBe("mist-bolt");

  expect(problems).toEqual([]);
});

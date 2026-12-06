import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { press, setManualClock, stepTicks, stepUntil, waitForMoveCommand } from "./simClock";
import { continueCharacter, createCharacter, walkOutOfTown } from "./startPage";

interface SmokeState {
  tick: number;
  player: {
    pos: { x: number; y: number };
    level: number;
    xp: number;
    targetId: number | null;
  };
  monsters: { id: number; defId: string; pos: { x: number; y: number }; dead: boolean }[];
}

interface SmokeHud {
  hud: { cast: { name: string } | null; gcdFraction: number } | null;
  prompt: string | null;
}

/** 等页面挂上测试开关，并等规则层开始推进（首次打开和刷新后都用）。 */
async function waitForWorld(page: Page): Promise<void> {
  await expect(page.locator("canvas")).toBeVisible();
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await getState(page)).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);
}

/** 打开页面，在启动页创建角色，等规则层开始推进。 */
async function openWorld(page: Page): Promise<void> {
  await page.goto("/");
  await createCharacter(page);
  await waitForWorld(page);
}

/**
 * 走出镇门（出生点在安全区里，打不到怪），用 Tab 选中怪，再轮流按 3、2、1 号技能，直到怪死（经验或等级变化）。
 * 顺带记录是否看到过公共冷却和施法条。
 * 用手动时钟逐个逻辑步推进（simClock.ts）：每按一个技能键先推进一步，在同一时刻读界面数据，
 * CI 帧率低时也不会错过 1 秒的公共冷却；打死后恢复按真实时间推进（脱战、存档要靠时间流逝）。
 */
async function killMonster(page: Page): Promise<{ sawGcd: boolean; sawCast: boolean }> {
  await page.locator("canvas").click(); // 让画布获得焦点
  await setManualClock(page, true);
  try {
    await walkOutOfTown(page);
    const before = await getState(page);
    await press(page, "Tab", { type: "cycleTarget" });
    expect((await stepTicks(page, 1)).state.player.targetId).toBe(before.monsters[0]?.id);

    let sawGcd = false;
    let sawCast = false;
    const keys = ["3", "2", "1"];
    for (let i = 0; i < 60; i++) {
      await press(page, keys[i % keys.length] ?? "1", { type: "useSkill" });
      const first = await stepTicks<SmokeState>(page, 1);
      const hud = first.hud as SmokeHud;
      if (hud.hud && hud.hud.gcdFraction > 0) sawGcd = true;
      if (hud.hud?.cast) sawCast = true;
      const p = first.state.player;
      if (p.level !== before.player.level || p.xp !== before.player.xp) return { sawGcd, sawCast };
      // 推进到施法结束、公共冷却结束，再看经验有没有变化
      const done = await stepUntil<SmokeState>(page, { kind: "idle", targetId: null }, 200);
      const q = done.state.player;
      if (q.level !== before.player.level || q.xp !== before.player.xp) return { sawGcd, sawCast };
    }
    throw new Error("按了 60 次技能键也没有打死怪");
  } finally {
    await setManualClock(page, false);
  }
}

async function getState(page: Page): Promise<SmokeState> {
  return page.evaluate(() => {
    const hooks = (window as unknown as Record<string, { getState(): unknown }>)["__yuananSmoke"];
    if (!hooks) throw new Error("缺少冒烟测试开关 __yuananSmoke");
    return hooks.getState();
  }) as Promise<SmokeState>;
}

/** 收集控制台错误、页面异常、失败请求和 4xx/5xx 响应（包括浏览器自动请求的 favicon）。 */
function watchProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  page.on("requestfailed", (req) => problems.push(`requestfailed: ${req.url()}`));
  page.on("response", (res) => {
    if (res.status() >= 400) problems.push(`HTTP ${res.status()}: ${res.url()}`);
  });
  return problems;
}

test("页面加载无控制台错误，且显示地图、角色和怪物", async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto("/");
  await createCharacter(page);

  await expect(page.locator("canvas")).toBeVisible();
  await expect
    .poll(async () => (await getState(page)).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  const state = await getState(page);
  // 灯塔湾有多个刷新点（M1-07），放着 3 种普通怪和 2 种精英怪（M1-08），潮洞里还有首领锈锚（M1-09）
  expect(state.monsters.length).toBeGreaterThan(1);
  expect(new Set(state.monsters.map((m) => m.defId))).toEqual(
    new Set([
      "kelp-shambler",
      "tide-crawler",
      "cave-flitter",
      "barnacle-brute",
      "tide-seer",
      "rust-anchor",
    ]),
  );

  // 给浏览器一点时间发出 favicon 等自动请求
  await page.waitForTimeout(500);
  expect(problems).toEqual([]);
});

test("键盘可以移动角色，松开后停下", async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto("/");
  await createCharacter(page);
  await expect(page.locator("canvas")).toBeVisible();
  await expect
    .poll(async () => (await getState(page)).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  // 手动时钟（simClock.ts）：按住 D 推进 12 个逻辑步，结果和帧率无关
  await setManualClock(page, true);
  await page.locator("canvas").click(); // 让画布获得焦点
  const before = await getState(page);

  await page.keyboard.down("d");
  await waitForMoveCommand(page, ["d"]);
  await stepTicks(page, 12);
  await page.keyboard.up("d");
  await waitForMoveCommand(page, []);
  await stepTicks(page, 1);

  // 等距画面：D 是屏幕右，对应规则层 (1, −1)/√2（程序设计 §6.5）
  const after = await getState(page);
  expect(after.player.pos.x).toBeGreaterThan(before.player.pos.x + 0.3);
  expect(after.player.pos.y).toBeLessThan(before.player.pos.y - 0.3);

  // 松开按键后停下
  const stopped = (await stepTicks<SmokeState>(page, 10)).state;
  expect(stopped.player.pos.x).toBeCloseTo(after.player.pos.x, 5);
  expect(stopped.player.pos.y).toBeCloseTo(after.player.pos.y, 5);

  expect(problems).toEqual([]);
});

test("选中怪并用技能打死它，期间出现公共冷却和施法条", async ({ page }) => {
  test.setTimeout(90_000); // 击杀最多等 40 秒，CI 约 7 fps
  const problems = watchProblems(page);
  await openWorld(page);
  const before = await getState(page);

  const seen = await killMonster(page);
  expect(seen.sawGcd, "公共冷却转圈").toBe(true);
  expect(seen.sawCast, "施法条").toBe(true);

  const after = await getState(page);
  expect(after.player.level * 1e6 + after.player.xp).toBeGreaterThan(
    before.player.level * 1e6 + before.player.xp,
  );
  expect(problems).toEqual([]);
});

test("打怪得到的等级和经验在刷新页面后仍在", async ({ page }) => {
  test.setTimeout(90_000); // 击杀最多等 40 秒，CI 约 7 fps
  const problems = watchProblems(page);
  await openWorld(page);
  await killMonster(page);

  const progress = async (): Promise<{ level: number; xp: number }> => {
    const s = await getState(page);
    return { level: s.player.level, xp: s.player.xp };
  };
  const earned = await progress();
  // 击杀后脱战才会存档：等存档里的等级和经验与击杀后一致
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const raw = window.localStorage.getItem("yuanan.save.v1");
          if (raw === null) return null;
          const file = JSON.parse(raw) as { character: { level: number; xp: number } };
          return { level: file.character.level, xp: file.character.xp };
        }),
      { timeout: 15_000 },
    )
    .toEqual(earned);

  await page.reload();
  await continueCharacter(page);
  await waitForWorld(page);
  expect(await progress()).toEqual(earned);
  await expect(page.getByTestId("save-problem")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("正式构建产物不含测试开关", () => {
  const dist = join(process.cwd(), "dist");
  expect(() => statSync(dist), "先运行 pnpm build 生成 dist/").not.toThrow();

  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(js|html)$/.test(name)) files.push(path);
    }
  };
  walk(dist);
  expect(files.length).toBeGreaterThan(0);
  // 测试构建挂到 window 上的两个钩子，以及没被 define 替换掉的开关本身（程序设计 §6、ADR 0006）
  const switches = ["__yuananSmoke", "__yuananTest", "__SMOKE_HOOKS__"];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const s of switches) expect(text, `${file} 含 ${s}`).not.toContain(s);
  }
});

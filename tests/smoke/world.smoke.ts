import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

interface SmokeState {
  tick: number;
  player: { pos: { x: number; y: number } };
  monsters: { defId: string; pos: { x: number; y: number } }[];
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

test("页面加载无控制台错误，且显示地图、角色和木桩", async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto("/");

  await expect(page.locator("canvas")).toBeVisible();
  await expect
    .poll(async () => (await getState(page)).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  const state = await getState(page);
  expect(state.monsters.map((m) => m.defId)).toEqual(["training-dummy"]);

  // 给浏览器一点时间发出 favicon 等自动请求
  await page.waitForTimeout(500);
  expect(problems).toEqual([]);
});

test("键盘可以移动角色，松开后停下", async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto("/");
  await expect(page.locator("canvas")).toBeVisible();
  await expect
    .poll(async () => (await getState(page)).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  await page.locator("canvas").click(); // 让画布获得焦点
  const before = await getState(page);

  await page.keyboard.down("d");
  await page.waitForTimeout(600);
  await page.keyboard.up("d");
  await page.waitForTimeout(200);

  const after = await getState(page);
  expect(after.player.pos.x).toBeGreaterThan(before.player.pos.x + 0.5);
  expect(after.player.pos.y).toBeCloseTo(before.player.pos.y, 5);

  // 松开按键后停下
  await page.waitForTimeout(300);
  const stopped = await getState(page);
  expect(stopped.player.pos.x).toBeCloseTo(after.player.pos.x, 5);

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
  for (const file of files) {
    expect(readFileSync(file, "utf8"), file).not.toContain("__yuananSmoke");
  }
});

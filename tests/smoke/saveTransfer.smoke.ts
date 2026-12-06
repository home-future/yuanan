import { readFileSync } from "node:fs";
import { expect, test, type Download, type Page } from "@playwright/test";
import { createCharacter } from "./startPage";

/**
 * M1-24 存档导出与导入（程序设计 §5.5），在启动页"存档文件"一栏操作：
 * - 导出得到 yuanan-save-<日期>.json，内容就是浏览器里的存档。
 * - 导入不是存档的文件：显示错误，主存档一个字都不变。
 * - 导入合法存档：先要确认（会替换当前存档）；取消则不变，确认后替换并进入世界。
 * - 损坏存档的提示页也能导出原文。
 */

const SAVE_KEY = "yuanan.save.v1";

function mainSave(page: Page): Promise<string | null> {
  return page.evaluate((k) => window.localStorage.getItem(k), SAVE_KEY);
}

async function downloadOf(page: Page, testId: string): Promise<Download> {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId(testId).click(),
  ]);
  return download;
}

async function downloadedText(download: Download): Promise<string> {
  return readFileSync(await download.path(), "utf8");
}

function watchProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  return problems;
}

test("导出存档，导入坏文件被拒绝，导入合法存档要先确认", async ({ page }, info) => {
  test.setTimeout(60_000);
  const problems = watchProblems(page);
  await page.goto("/");
  await createCharacter(page, { name: "潮生", classId: "mist-mage" });
  await expect.poll(() => mainSave(page), { timeout: 10_000 }).not.toBeNull();

  await page.reload();
  await expect(page.getByTestId("create-continue")).toContainText("潮生");
  const original = (await mainSave(page))!;

  // ---- 导出 ----
  const exported = await downloadOf(page, "save-export");
  expect(exported.suggestedFilename()).toMatch(/^yuanan-save-\d{4}-\d{2}-\d{2}\.json$/);
  const exportedText = await downloadedText(exported);
  expect(JSON.parse(exportedText)).toEqual(JSON.parse(original));

  // ---- 导入不是存档的文件：报错，当前存档不变 ----
  const picker = page.getByTestId("save-import-file");
  await picker.setInputFiles({
    name: "not-a-save.json",
    mimeType: "application/json",
    buffer: Buffer.from("这不是存档"),
  });
  await expect(page.getByTestId("save-import-error")).toBeVisible();
  await expect(page.getByTestId("save-import-error")).toContainText("当前存档没有改动");
  await expect(page.getByTestId("save-import-confirm")).toBeHidden();
  await picker.setInputFiles({
    name: "wrong-shape.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ schemaVersion: 2, character: {} })),
  });
  await expect(page.getByTestId("save-import-error")).toContainText("不是有效的存档");
  expect(await mainSave(page)).toBe(original);
  const shot = await page.screenshot({ path: info.outputPath("import-error.png") });
  await info.attach("import-error", { body: shot, contentType: "image/png" });

  // ---- 导入合法存档：先确认；取消则不变 ----
  const other = JSON.parse(exportedText) as {
    character: { name: string; classId: string };
  };
  other.character.name = "归岸";
  other.character.classId = "tide-hunter";
  const otherFile = {
    name: "yuanan-save-other.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(other)),
  };
  await picker.setInputFiles(otherFile);
  const confirm = page.getByTestId("save-import-confirm");
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText("归岸");
  await expect(confirm).toContainText("替换当前存档「潮生」");
  await expect(page.getByTestId("save-import-error")).toBeHidden();
  expect(await mainSave(page)).toBe(original);
  await page.getByTestId("save-import-no").click();
  await expect(confirm).toBeHidden();
  expect(await mainSave(page)).toBe(original);

  // ---- 确认后替换并进入世界 ----
  await picker.setInputFiles(otherFile);
  await expect(confirm).toBeVisible();
  await page.getByTestId("save-import-yes").click();
  await expect(page.getByTestId("character-create")).toHaveCount(0);
  await expect
    .poll(async () => {
      const raw = await mainSave(page);
      return raw === null ? null : (JSON.parse(raw) as typeof other).character;
    })
    .toMatchObject({ name: "归岸", classId: "tide-hunter" });

  await page.reload();
  await expect(page.getByTestId("create-continue")).toContainText("归岸");
  expect(problems).toEqual([]);
});

test("损坏存档的提示页可以导出原文", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("character-create")).toBeVisible({ timeout: 10_000 });
  await page.evaluate((k) => window.localStorage.setItem(k, "{坏了"), SAVE_KEY);
  await page.reload();
  await expect(page.getByTestId("save-problem")).toBeVisible({ timeout: 10_000 });

  const download = await downloadOf(page, "save-problem-export");
  expect(download.suggestedFilename()).toMatch(/^yuanan-save-\d{4}-\d{2}-\d{2}-damaged\.txt$/);
  expect(await downloadedText(download)).toBe("{坏了");
});

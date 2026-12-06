import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { creditsFromLedger } from "../../src/content/ledger";

/** 致谢界面（M1-26，ADR 0008）：启动页打开，列出台账里全部 CC-BY 素材的作者与来源。 */

const credits = creditsFromLedger(
  readFileSync(new URL("../../assets/LICENSES.csv", import.meta.url), "utf8"),
);

test("启动页的致谢界面列出全部 CC-BY 素材的作者与来源，可关闭", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));

  await page.goto("/");
  await expect(page.getByTestId("character-create")).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("credits-open").click();
  const dialog = page.getByTestId("credits");
  await expect(dialog).toBeVisible();

  const entries = dialog.getByTestId("credits-entry");
  await expect(entries).toHaveCount(credits.attributions.length);
  for (const [i, entry] of credits.attributions.entries()) {
    await expect(entries.nth(i)).toContainText(entry.author);
    await expect(entries.nth(i)).toContainText(entry.sourceUrl);
    await expect(entries.nth(i)).toContainText(entry.license);
  }
  if (credits.attributions.length === 0) {
    await expect(dialog.getByTestId("credits-none")).toBeVisible();
  }
  await expect(dialog.getByTestId("credits-others")).toContainText(
    `CC0 素材 ${credits.cc0Files} 个文件`,
  );
  await expect(dialog.getByTestId("credits-others")).toContainText(
    `素材 ${credits.projectFiles} 个文件`,
  );
  await page.screenshot({ path: test.info().outputPath("credits.png") });

  await dialog.getByTestId("credits-close").click();
  await expect(dialog).toHaveCount(0);
  // Esc 也能关闭
  await page.getByTestId("credits-open").click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("character-create")).toBeVisible();
  expect(problems).toEqual([]);
});

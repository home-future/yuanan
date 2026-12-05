import { expect, type Page } from "@playwright/test";

/** 在启动页选职业、填名字、确认，等启动页消失。没有存档时用。 */
export async function createCharacter(
  page: Page,
  options: { name?: string; classId?: string } = {},
): Promise<void> {
  const screen = page.getByTestId("character-create");
  await expect(screen).toBeVisible({ timeout: 10_000 });
  await page.getByTestId(`create-class-${options.classId ?? "mist-mage"}`).click();
  await page.getByTestId("create-name").fill(options.name ?? "潮生");
  await page.getByTestId("create-confirm").click();
  await expect(screen).toHaveCount(0);
}

/** 已有存档时在启动页选\"继续\"。 */
export async function continueCharacter(page: Page): Promise<void> {
  const screen = page.getByTestId("character-create");
  await expect(screen).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("create-continue").click();
  await expect(screen).toHaveCount(0);
}

/** 读主存档里的角色（没有存档时为 null）。 */
export function savedCharacter(
  page: Page,
  key = "yuanan.save.v1",
): Promise<{ classId: string; name: string; level: number; xp: number } | null> {
  return page.evaluate((k) => {
    const raw = window.localStorage.getItem(k);
    if (raw === null) return null;
    return (
      JSON.parse(raw) as {
        character: { classId: string; name: string; level: number; xp: number };
      }
    ).character;
  }, key);
}

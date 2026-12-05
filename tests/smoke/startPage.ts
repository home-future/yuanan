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

/**
 * 灯塔湾：从出生点 (17.5, 16.5) 往 +x 走（D + S）到镇门外 x ≥ 21.5 再松开。
 * 镇门外的第一只怪在 (28.5, 15.5)，离安全区超过仇恨范围（7 格），站在出生点打不到它（技能射程 8 格）；
 * 走到镇门外就进了射程，Tab 选中的最近的怪也是它。按坐标判断而不是按固定时长，CI 帧率低时也走得到。
 * 调用前画布要有焦点。
 */
export async function walkOutOfTown(page: Page): Promise<void> {
  const x = (): Promise<number> =>
    page.evaluate(() => {
      const h = (window as unknown as Record<string, { getState(): unknown }>)["__yuananSmoke"];
      if (!h) throw new Error("缺少冒烟测试开关 __yuananSmoke");
      return (h.getState() as { player: { pos: { x: number } } }).player.pos.x;
    });
  await page.keyboard.down("d");
  await page.keyboard.down("s");
  try {
    const deadline = Date.now() + 15_000;
    while ((await x()) < 21.5 && Date.now() < deadline) await page.waitForTimeout(50);
  } finally {
    await page.keyboard.up("d");
    await page.keyboard.up("s");
  }
  await page.waitForTimeout(150);
  expect(await x(), "走出镇门").toBeGreaterThanOrEqual(21.5);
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

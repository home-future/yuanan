import { expect, test, type Page } from "@playwright/test";
import { continueCharacter, createCharacter, savedCharacter } from "./startPage";

/** 创建角色界面（M1-02）：启动页 → 选职业、输入名字 → 进入世界；名字检查；已有存档时的覆盖确认。 */

interface State {
  tick: number;
  player: { id: number; classId: string; name: string; level: number; xp: number };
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

async function waitForWorld(page: Page): Promise<State> {
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await hook<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);
  return hook<State>(page, "getState");
}

function watchProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
  });
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));
  return problems;
}

test("从启动页选职业、输入名字，进入世界并出现角色", async ({ page }, info) => {
  const problems = watchProblems(page);
  await page.goto("/");

  const screen = page.getByTestId("character-create");
  await expect(screen).toBeVisible({ timeout: 10_000 });
  // 没有存档时没有\"继续\"；世界还没开始
  await expect(page.getByTestId("create-continue")).toHaveCount(0);
  expect(await page.evaluate(() => "__yuananSmoke" in window)).toBe(false);
  // 职业列表来自内容数据：当前内容有雾术师、潮卫和潮猎
  await expect(page.locator("[data-testid^=create-class-]")).toHaveCount(3);
  const png = await page.screenshot({ path: info.outputPath("0-character-create.png") });
  await info.attach("0-character-create", { body: png, contentType: "image/png" });

  await createCharacter(page, { classId: "mist-mage", name: "潮生" });
  const state = await waitForWorld(page);
  expect(state.player).toMatchObject({ classId: "mist-mage", name: "潮生" });

  // 画面里有角色精灵
  const snap = await hook<Snapshot>(page, "renderSnapshot");
  expect(snap.entities.find((e) => e.id === state.player.id)?.spriteId).toBe("mist-mage");
  expect(snap.missingFrames).toEqual([]);

  // 新角色立刻写进存档
  expect(await savedCharacter(page)).toMatchObject({ classId: "mist-mage", name: "潮生" });
  expect(problems).toEqual([]);
});

test("名字为空或超过 12 个字符时不能确认，并有提示", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("character-create")).toBeVisible({ timeout: 10_000 });
  const name = page.getByTestId("create-name");
  const confirm = page.getByTestId("create-confirm");
  const hint = page.getByTestId("create-hint");

  // 空名字
  await expect(confirm).toBeDisabled();
  await expect(hint).toHaveText("请输入名字");

  // 只有空格也算空
  await name.fill("   ");
  await expect(confirm).toBeDisabled();
  await expect(hint).toHaveText("请输入名字");

  // 13 个字
  await name.fill("一二三四五六七八九十甲乙丙");
  await expect(confirm).toBeDisabled();
  await expect(hint).toHaveText("名字最多 12 个字（现在 13 个）");
  await name.press("Enter"); // 回车也不能确认
  await page.waitForTimeout(300);
  await expect(page.getByTestId("character-create")).toBeVisible();
  expect(await savedCharacter(page)).toBeNull();

  // 12 个字可以确认
  await name.fill("一二三四五六七八九十甲乙");
  await expect(confirm).toBeEnabled();
  await expect(hint).toHaveText("");
  await confirm.click();
  const state = await waitForWorld(page);
  expect(state.player.name).toBe("一二三四五六七八九十甲乙");
});

test("已有存档时新开角色要先确认，确认前不覆盖旧档", async ({ page }) => {
  await page.goto("/");
  await createCharacter(page, { name: "旧角色" });
  await waitForWorld(page);
  const old = await savedCharacter(page);
  expect(old).toMatchObject({ name: "旧角色" });

  await page.reload();
  const screen = page.getByTestId("character-create");
  await expect(screen).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId("create-continue")).toContainText("旧角色");

  // 填好新角色并点确认：只弹出覆盖确认，不进入世界，旧档不动
  await page.getByTestId("create-name").fill("新角色");
  await page.getByTestId("create-confirm").click();
  const overwrite = page.getByTestId("create-overwrite");
  await expect(overwrite).toBeVisible();
  await expect(overwrite).toContainText("旧角色");
  await page.waitForTimeout(300);
  expect(await savedCharacter(page)).toEqual(old);
  expect(await page.evaluate(() => "__yuananSmoke" in window)).toBe(false);

  // 取消：回到表单，旧档不动
  await page.getByTestId("create-overwrite-no").click();
  await expect(overwrite).toBeHidden();
  await expect(screen).toBeVisible();
  expect(await savedCharacter(page)).toEqual(old);

  // 刷新后旧角色仍可继续
  await page.reload();
  await continueCharacter(page);
  expect((await waitForWorld(page)).player.name).toBe("旧角色");

  // 再来一次并确认覆盖：进入世界的是新角色，主存档换成新角色，旧档留作 .bak
  await page.reload();
  await expect(screen).toBeVisible({ timeout: 10_000 });
  await page.getByTestId("create-name").fill("新角色");
  await page.getByTestId("create-confirm").click();
  await page.getByTestId("create-overwrite-yes").click();
  await expect(screen).toHaveCount(0);
  expect((await waitForWorld(page)).player.name).toBe("新角色");
  expect(await savedCharacter(page)).toMatchObject({ name: "新角色", xp: 0 });
  expect((await savedCharacter(page, "yuanan.save.v1.bak"))?.name).toBe("旧角色");
});

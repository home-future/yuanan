import { expect, test, type Locator, type Page } from "@playwright/test";
import { press, setManualClock, stepTicks, type SimState } from "./simClock";
import { continueCharacter } from "./startPage";

/**
 * M1-13：背包与装备界面。
 * 1. 按 B 打开背包：20 格、装备栏和角色属性；背包和装备栏不挡头像框、目标框、动作条、施法条和小地图。
 * 2. 三个品质的物品名称颜色不同，格子上和提示框里都有品质文字。
 * 3. 点背包里的礁刃穿上：装备栏显示礁刃，强度增加；点装备栏卸下，强度恢复。再穿海藻甲，生命上限增加。
 * 4. 和铁匠对话选"我有些东西想卖"：背包进入出售模式，点选物品出售，金币数同步更新。
 * 存档 schemaVersion 1 还不存背包，物品用测试开关 giveItem 放进背包。全程手动时钟。
 */

type Item = { defId: string; quality: string };

interface State extends SimState {
  npcs: { id: number; defId: string; dialogue: { nodeId: string } | null }[];
  player: SimState["player"] & {
    maxHp: number;
    gold: number;
    inventory: (Item | null)[];
    equipment: Record<string, Item | undefined>;
  };
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function smoke<T>(page: Page, fn: string, ...args: unknown[]): Promise<T> {
  return page.evaluate(
    ({ fn, args }) => {
      const h = (window as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[
        "__yuananSmoke"
      ];
      const f = h?.[fn];
      if (!f) throw new Error(`缺少冒烟测试开关 ${fn}`);
      return f(...args);
    },
    { fn, args },
  ) as Promise<T>;
}

/** 点界面上的按钮，等指令进队列后推进一步。 */
async function click(page: Page, target: Locator): Promise<State> {
  await target.click();
  await page.waitForFunction(
    () => {
      const h = (window as unknown as Record<string, { pendingCommands(): unknown[] }>)[
        "__yuananSmoke"
      ];
      return (h?.pendingCommands().length ?? 0) > 0;
    },
    undefined,
    { polling: "raf", timeout: 10_000 },
  );
  return (await stepTicks<State>(page, 1)).state;
}

/** 按住 B 直到背包的可见状态变成 visible（Phaser 在同一帧里先后收到按下和松开时不算按过）。 */
async function toggleBag(page: Page, visible: boolean): Promise<void> {
  const bag = page.getByTestId("inventory");
  await page.keyboard.down("b");
  try {
    if (visible) await expect(bag).toBeVisible();
    else await expect(bag).toBeHidden();
  } finally {
    await page.keyboard.up("b");
  }
}

/** 元素在画面坐标（1280×720，和 UiScene 同一坐标系）里的矩形。 */
async function gameRect(page: Page, target: Locator): Promise<Rect> {
  const canvas = await page.locator("canvas").boundingBox();
  const box = await target.boundingBox();
  if (!canvas || !box) throw new Error("取不到元素位置");
  const k = 1280 / canvas.width;
  return {
    x: (box.x - canvas.x) * k,
    y: (box.y - canvas.y) * k,
    w: box.width * k,
    h: box.height * k,
  };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

async function statValue(page: Page, key: string): Promise<number> {
  return Number(await page.getByTestId(`char-stat-${key}`).getAttribute("data-value"));
}

test("背包与装备界面：穿上装备后装备栏显示它、属性变化；品质有颜色和文字；在商人处点选出售", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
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
        character: { classId: "tide-warden", name: "试装", level: 4, xp: 0 },
      }),
    );
  });
  await page.reload();
  await continueCharacter(page);
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await smoke<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  await page.locator("canvas").click();
  await setManualClock(page, true);
  try {
    // 背包第 0–3 格：稀有礁刃、精良海藻甲、普通贝壳盔、普通踏潮护腿
    const gifts: [string, string][] = [
      ["reef-blade", "rare"],
      ["kelp-vest", "fine"],
      ["shell-helm", "common"],
      ["tidewalker-greaves", "common"],
    ];
    for (const [i, [defId, quality]] of gifts.entries()) {
      expect(await smoke<number>(page, "giveItem", defId, quality)).toBe(i);
    }

    // 1. 按 B 打开背包
    const bag = page.getByTestId("inventory");
    const equipment = page.getByTestId("equipment");
    await expect(bag).toBeHidden();
    await toggleBag(page, true);
    await expect(equipment).toBeVisible();
    await expect(bag.locator('[data-testid^="bag-slot-"]')).toHaveCount(20);
    await expect(equipment.locator('[data-testid^="equip-slot-"]')).toHaveCount(5);
    await expect(page.getByTestId("inventory-used")).toHaveText("4/20");
    await expect(page.getByTestId("inventory-gold")).toHaveText("金币 0");
    const portraitBg = await page
      .getByTestId("equipment-portrait")
      .evaluate((el) => getComputedStyle(el).backgroundImage);
    expect(portraitBg, "装备栏用职业头像").toContain("url(");

    // 不挡头像框、目标框、动作条、施法条、小地图（对着 UiScene 的 hudRegions 比）
    const regions = await smoke<Record<string, Rect>>(page, "hudRegions");
    const panels = { bag: await gameRect(page, bag), equipment: await gameRect(page, equipment) };
    for (const [panel, rect] of Object.entries(panels)) {
      for (const [name, region] of Object.entries(regions)) {
        expect(overlaps(rect, region), `${panel} 不挡 ${name}`).toBe(false);
      }
    }

    // 2. 三个品质：格子边框和品质文字的颜色不同，文字写明品质
    const colors = new Set<string>();
    for (const [i, label] of [
      [0, "稀有"],
      [1, "精良"],
      [2, "普通"],
    ] as const) {
      const cell = page.getByTestId(`bag-slot-${i}`);
      await expect(cell).toContainText(label);
      colors.add(await cell.locator(".q").evaluate((el) => getComputedStyle(el).color));
    }
    expect(colors.size, "三个品质三种颜色").toBe(3);

    // 物品提示：名称（品质颜色）、品质与部位、属性、出售价
    const tooltip = page.getByTestId("item-tooltip");
    const nameColors = new Set<string>();
    for (const [i, name, meta] of [
      [0, "礁刃", "稀有 · 武器"],
      [1, "海藻甲", "精良 · 胸甲"],
      [2, "贝壳盔", "普通 · 头部"],
    ] as const) {
      await page.getByTestId(`bag-slot-${i}`).hover();
      await expect(tooltip).toBeVisible();
      await expect(page.getByTestId("item-tooltip-name")).toHaveText(name);
      await expect(tooltip).toContainText(meta);
      await expect(tooltip).toContainText("出售价");
      for (const region of Object.values(regions)) {
        expect(overlaps(await gameRect(page, tooltip), region), "提示框不挡界面").toBe(false);
      }
      nameColors.add(
        await page.getByTestId("item-tooltip-name").evaluate((el) => getComputedStyle(el).color),
      );
    }
    expect(nameColors.size, "提示框里三个品质的名称颜色不同").toBe(3);
    await page.getByTestId(`bag-slot-0`).hover();
    const shot = await page.screenshot({ path: info.outputPath("inventory-tooltip.png") });
    await info.attach("inventory-tooltip", { body: shot, contentType: "image/png" });

    // 3. 穿上礁刃：装备栏显示它，强度增加
    const powerBefore = await statValue(page, "power");
    let state = await click(page, page.getByTestId("bag-slot-0"));
    expect(state.player.equipment["weapon"]).toEqual({ defId: "reef-blade", quality: "rare" });
    expect(state.player.inventory[0]).toBeNull();
    const weaponSlot = page.getByTestId("equip-slot-weapon");
    await expect(weaponSlot).toContainText("礁刃（稀有）");
    await expect(page.getByTestId("bag-slot-0")).not.toContainText("稀有");
    await expect.poll(() => statValue(page, "power")).toBeGreaterThan(powerBefore);
    const powerArmed = await statValue(page, "power");
    const equipped = await page.screenshot({ path: info.outputPath("inventory-equipped.png") });
    await info.attach("inventory-equipped", { body: equipped, contentType: "image/png" });

    // 卸下：回到背包第一个空格，强度恢复
    state = await click(page, weaponSlot);
    expect(state.player.equipment["weapon"]).toBeUndefined();
    expect(state.player.inventory[0]).toEqual({ defId: "reef-blade", quality: "rare" });
    await expect(weaponSlot).not.toContainText("礁刃");
    await expect.poll(() => statValue(page, "power")).toBe(powerBefore);

    // 穿海藻甲：生命上限增加（界面和头像框血条的数据都变）
    const hpBefore = await statValue(page, "maxHp");
    state = await click(page, page.getByTestId("bag-slot-1"));
    expect(state.player.equipment["chest"]).toEqual({ defId: "kelp-vest", quality: "fine" });
    await expect(page.getByTestId("equip-slot-chest")).toContainText("海藻甲（精良）");
    await expect.poll(() => statValue(page, "maxHp")).toBeGreaterThan(hpBefore);
    expect(state.player.maxHp).toBe(await statValue(page, "maxHp"));
    const hud = (await stepTicks(page, 1)).hud as { hud: { player: { maxHp: number } } };
    expect(hud.hud.player.maxHp).toBe(state.player.maxHp);
    // 再穿礁刃，留着它去商人那里
    state = await click(page, page.getByTestId("bag-slot-0"));
    await expect(weaponSlot).toContainText("礁刃（稀有）");
    expect(await statValue(page, "power")).toBe(powerArmed);

    // B 关背包
    await toggleBag(page, false);
    await expect(equipment).toBeHidden();

    // 4. 铁匠：对话选出售，背包进入出售模式
    const smith = state.npcs.find((n) => n.defId === "blacksmith");
    if (!smith) throw new Error("地图上没有铁匠");
    expect(await smoke<boolean>(page, "placePlayerNear", smith.id, 1)).toBe(true);
    await stepTicks(page, 1);
    await press(page, "f", { type: "interact" });
    await stepTicks(page, 1);
    await expect(page.getByTestId("dialogue")).toContainText("祁铁");
    await expect(bag, "对话时不显示背包").toBeHidden();
    state = await click(page, page.getByTestId("dialogue-choice-sell"));
    await expect(page.getByTestId("shop")).toBeVisible();
    await expect(bag).toBeVisible();
    await expect(bag).toHaveAttribute("data-mode", "sell");
    await expect(page.getByTestId("inventory-hint")).toHaveText("点选物品卖给祁铁");
    for (const region of Object.values(regions)) {
      expect(overlaps(await gameRect(page, page.getByTestId("shop")), region)).toBe(false);
    }

    // 出售第 2 格的普通贝壳盔：金币增加，格子变空，界面上的金币同步
    const goldBefore = state.player.gold;
    const helmCell = page.getByTestId("bag-slot-2");
    await expect(helmCell).toContainText("普通");
    state = await click(page, helmCell);
    expect(state.player.inventory[2]).toBeNull();
    expect(state.player.gold).toBeGreaterThan(goldBefore);
    await expect(page.getByTestId("inventory-gold")).toHaveText(`金币 ${state.player.gold}`);
    await expect(helmCell).not.toContainText("普通");
    const summary = (await stepTicks(page, 1)).hud as { bag: string; prompt: string | null };
    // 礁刃和海藻甲穿在身上，卖掉贝壳盔后只剩踏潮护腿
    expect(summary.bag).toBe(`背包 1/20\u3000金币 ${state.player.gold}`);
    expect(summary.prompt).toBe(`出售贝壳盔（普通），获得 ${state.player.gold - goldBefore} 金币`);

    // 再卖一件，金币继续累加
    const goldMid = state.player.gold;
    state = await click(page, page.getByTestId("bag-slot-3"));
    expect(state.player.gold).toBeGreaterThan(goldMid);
    await expect(page.getByTestId("inventory-gold")).toHaveText(`金币 ${state.player.gold}`);
    const sold = await page.screenshot({ path: info.outputPath("inventory-sell.png") });
    await info.attach("inventory-sell", { body: sold, contentType: "image/png" });

    // 关闭出售界面（离开）：背包一起关
    await page.getByTestId("npc-panel-close").click();
    await expect(page.getByTestId("shop")).toBeHidden();
    await expect(bag).toBeHidden();
  } finally {
    await setManualClock(page, false);
  }
  expect(problems).toEqual([]);
});

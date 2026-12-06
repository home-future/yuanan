import { expect, test, type Page } from "@playwright/test";
import { press, setManualClock, stepTicks, stepUntil, type SimState } from "./simClock";
import { continueCharacter } from "./startPage";

/**
 * M1-12：击杀怪物可以掉落物品，拾取后出现在背包里。
 * 9 级雾术师依次打灯塔湾的怪（先打掉率高的精英），直到地上出现掉落物；站到掉落物旁按 F 拾取，
 * 检查背包里多了这件物品、地上的掉落物消失、界面的背包摘要变成 1/20，并有拾取提示。全程手动时钟。
 */

interface LootObj {
  kind: string;
  id: number;
  item: { defId: string; quality: string };
  pos: { x: number; y: number };
  sourceId: number;
}

interface State extends SimState {
  monsters: { id: number; defId: string; dead: boolean; pos: { x: number; y: number } }[];
  groundObjects: LootObj[];
  player: SimState["player"] & {
    inventory: ({ defId: string; quality: string } | null)[];
    gold: number;
  };
}

interface Hud {
  prompt: string | null;
  bag: string;
}

/** 掉率从高到低：两种精英 60%，其余普通怪 12–15%。首领由 boss.smoke.ts 测。 */
const ORDER = ["barnacle-brute", "tide-seer", "cave-flitter", "tide-crawler", "kelp-shambler"];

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

/** 站到这只怪旁边，Tab 选中，按 3、2、1 号技能直到它死。 */
async function kill(page: Page, id: number): Promise<void> {
  expect(await smoke<boolean>(page, "placePlayerNear", id, 3)).toBe(true);
  await stepTicks(page, 1);
  let selected = false;
  for (let i = 0; i < 8 && !selected; i++) {
    await press(page, "Tab", { type: "cycleTarget" });
    selected = (await stepTicks<State>(page, 1)).state.player.targetId === id;
  }
  expect(selected, `Tab 选中 ${id}`).toBe(true);
  const keys = ["3", "2", "1"];
  for (let i = 0; i < 80; i++) {
    await press(page, keys[i % keys.length] ?? "1", { type: "useSkill" });
    await stepUntil<State>(page, { kind: "idle", targetId: id }, 200);
    const after = (await stepTicks<State>(page, 12)).state;
    expect(after.player.dead, "打怪时玩家没有倒下").toBe(false);
    if (after.monsters.some((m) => m.id === id && m.dead)) return;
  }
  throw new Error(`没能打死 ${id}`);
}

test("击杀怪物掉落物品，拾取后出现在背包里", async ({ page }, info) => {
  test.setTimeout(240_000);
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
        character: { classId: "mist-mage", name: "拾荒", level: 9, xp: 0 },
      }),
    );
  });
  await page.reload();
  await continueCharacter(page);
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await smoke<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  const start = await smoke<State>(page, "getState");
  expect(start.player.inventory).toHaveLength(20);
  expect(start.player.inventory.every((s) => s === null)).toBe(true);
  expect((await smoke<Hud>(page, "getHud")).bag).toBe("背包 0/20　金币 0");

  await page.locator("canvas").click();
  await setManualClock(page, true);
  try {
    let drop: LootObj | undefined;
    for (let round = 0; round < 4 && !drop; round++) {
      const now = await smoke<State>(page, "getState");
      const targets = now.monsters
        .filter((m) => !m.dead && ORDER.includes(m.defId))
        .sort((a, b) => ORDER.indexOf(a.defId) - ORDER.indexOf(b.defId));
      for (const target of targets) {
        await kill(page, target.id);
        const after = await smoke<State>(page, "getState");
        drop = after.groundObjects.find((o) => o.kind === "loot" && o.sourceId === target.id);
        if (drop) break;
      }
      // 这一轮都没掉：等精英重生（30 秒）再来
      if (!drop) await stepTicks(page, 620);
    }
    expect(drop, "打死怪物后地上出现掉落物").toBeDefined();
    if (!drop) return;

    const sourceId = drop.sourceId;
    // 掉落物在怪物倒下的位置；站到 1 格内（拾取范围 2 格），按 F 拾取
    expect(await smoke<boolean>(page, "placePlayerNear", sourceId, 1)).toBe(true);
    await stepTicks(page, 1);
    const shot = await page.screenshot({ path: info.outputPath("loot-on-ground.png") });
    await info.attach("loot-on-ground", { body: shot, contentType: "image/png" });
    const rejectsBefore = (await smoke<unknown[]>(page, "getRejects")).length;
    await press(page, "f", { type: "interact" });
    const picked = await stepTicks<State>(page, 1);
    const hud = picked.hud as Hud;

    const bag = picked.state.player.inventory.filter((s) => s !== null);
    expect(bag, "背包里多了这件物品").toEqual([drop.item]);
    expect(picked.state.groundObjects.some((o) => o.id === drop.id)).toBe(false);
    expect(hud.bag).toBe("背包 1/20　金币 0");
    expect(hud.prompt ?? "").toMatch(/^拾取：.+（(普通|精良|稀有)）$/);
    expect(picked.rejects.slice(rejectsBefore), "拾取没有被拒").toEqual([]);
  } finally {
    await setManualClock(page, false);
  }

  const png = await page.screenshot({ path: info.outputPath("loot-picked.png") });
  await info.attach("loot-picked", { body: png, contentType: "image/png" });
  expect(problems).toEqual([]);
});

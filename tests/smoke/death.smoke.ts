import { expect, test, type Page } from "@playwright/test";
import { press, setManualClock, waitForMoveCommand } from "./simClock";
import { continueCharacter, savedCharacter, walkOutOfTown } from "./startPage";

/**
 * 玩家死亡与复活（M1-22）：在野外倒下时画面正中有提示，倒下期间移动、选目标都被拒绝；
 * 到时在港口小镇安全区满血复活，等级经验不变；倒下时刷新页面，继续后角色在安全区、存档数据完好。
 */

interface State {
  tick: number;
  player: {
    pos: { x: number; y: number };
    dead: boolean;
    hp: number;
    maxHp: number;
    level: number;
    xp: number;
    targetId: number | null;
  };
}

interface Hud {
  death: string | null;
  deathText: string;
}

/** 灯塔湾的港口小镇安全区（Tiled zones 图层 harbor-town：x 1–21，y 3–35 格）。 */
const TOWN = { x: 1, y: 3, w: 20, h: 32 };
const inTown = (p: { x: number; y: number }): boolean =>
  p.x >= TOWN.x && p.x <= TOWN.x + TOWN.w && p.y >= TOWN.y && p.y <= TOWN.y + TOWN.h;

function hook<T>(page: Page, name: string, arg?: number): Promise<T> {
  return page.evaluate(
    ({ fn, arg }) => {
      const h = (window as unknown as Record<string, Record<string, (n?: number) => unknown>>)[
        "__yuananSmoke"
      ];
      if (!h) throw new Error("缺少冒烟测试开关 __yuananSmoke");
      const f = h[fn];
      if (!f) throw new Error(`缺少 ${fn}`);
      return f(arg);
    },
    { fn: name, arg },
  ) as Promise<T>;
}

/** 直接推进 n 个逻辑步（simClock 的 stepUntil 遇到玩家倒下会停，这里要推进穿过死亡）。 */
async function step(page: Page, n: number): Promise<State> {
  await hook(page, "stepTicks", n);
  return hook<State>(page, "getState");
}

async function waitForWorld(page: Page): Promise<void> {
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await hook<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);
}

/** 走出镇门后让玩家倒下，推进一步让规则层处理死亡。 */
async function dieOutsideTown(page: Page): Promise<State> {
  await walkOutOfTown(page);
  const out = await hook<State>(page, "getState");
  expect(inTown(out.player.pos), "倒下的位置在安全区外").toBe(false);
  await hook(page, "killPlayer");
  const dead = await step(page, 1);
  expect(dead.player.dead).toBe(true);
  return dead;
}

test("死亡：有提示、不能执行指令、在安全区满血复活；倒下时刷新页面，继续后在安全区且数据完好", async ({
  page,
}) => {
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
        character: { classId: "mist-mage", name: "潮生", level: 5, xp: 100 },
      }),
    );
  });
  await page.reload();
  await continueCharacter(page);
  await waitForWorld(page);
  await page.locator("canvas").click();
  await setManualClock(page, true);

  // 1. 倒下：画面正中的提示
  const dead = await dieOutsideTown(page);
  const deathAt = { ...dead.player.pos };
  const hud = await hook<Hud>(page, "getHud");
  expect(hud.death).toContain("你被击败了");
  expect(hud.death).toContain("秒后在最近的安全区满血复活");
  await expect
    .poll(async () => (await hook<Hud>(page, "getHud")).deathText, { timeout: 5_000 })
    .toContain("你被击败了");

  // 2. 倒下期间：移动和 Tab 选目标都被拒绝，位置不变
  await page.keyboard.down("d");
  await waitForMoveCommand(page, ["d"]);
  await press(page, "Tab", { type: "cycleTarget" });
  let s = await step(page, 5);
  await page.keyboard.up("d");
  await waitForMoveCommand(page, []);
  s = await step(page, 1);
  const rejects = await hook<{ reason: string; text: string }[]>(page, "getRejects");
  expect(rejects.filter((r) => r.reason === "dead").length).toBeGreaterThanOrEqual(3);
  expect(rejects.find((r) => r.reason === "dead")?.text).toBe("你已倒下");
  expect(s.player.dead).toBe(true);
  expect(s.player.pos).toEqual(deathAt);
  expect(s.player.targetId).toBeNull();

  // 3. 到时复活：港口小镇安全区，满血，等级经验不变，提示消失
  for (let i = 0; i < 20 && s.player.dead; i++) s = await step(page, 10);
  expect(s.player.dead).toBe(false);
  expect(inTown(s.player.pos), `复活在安全区：${JSON.stringify(s.player.pos)}`).toBe(true);
  expect(s.player.hp).toBe(s.player.maxHp);
  expect({ level: s.player.level, xp: s.player.xp }).toEqual({ level: 5, xp: 100 });
  expect((await hook<Hud>(page, "getHud")).death).toBeNull();
  await expect
    .poll(async () => (await hook<Hud>(page, "getHud")).deathText, { timeout: 5_000 })
    .toBe("");

  // 4. 再次在野外倒下，倒下期间刷新页面
  await dieOutsideTown(page);
  await page.reload();
  await continueCharacter(page);
  await waitForWorld(page);
  const reopened = await hook<State>(page, "getState");
  expect(reopened.player.dead).toBe(false);
  expect(
    inTown(reopened.player.pos),
    `读档后在安全区：${JSON.stringify(reopened.player.pos)}`,
  ).toBe(true);
  expect(reopened.player.hp).toBe(reopened.player.maxHp);
  expect(reopened.player).toMatchObject({ level: 5, xp: 100 });
  expect(await savedCharacter(page)).toEqual({
    classId: "mist-mage",
    name: "潮生",
    level: 5,
    xp: 100,
    equipment: {},
  });
  expect(problems).toEqual([]);
});

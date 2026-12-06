import { expect, test, type Page } from "@playwright/test";
import { press, setManualClock, stepTicks, stepUntil, type SimState } from "./simClock";
import { continueCharacter } from "./startPage";

/**
 * M1-08：灯塔湾的 5 种怪（3 普通、2 精英）每种都能被打死、发放经验，死亡时播放死亡动画。
 * 9 级雾术师（差很多经验才升级，避免中途升级改变技能栏），用测试布置 placePlayerNear 依次站到每种怪旁边
 * （同时回满生命和法力），Tab 选中它，按 3、2、1 号技能直到它死。全程手动时钟，结果和帧率无关。
 */

const MONSTER_IDS = [
  "kelp-shambler",
  "tide-crawler",
  "barnacle-brute",
  "cave-flitter",
  "tide-seer",
];

interface State extends SimState {
  monsters: { id: number; defId: string; dead: boolean; pos: { x: number; y: number } }[];
}

interface Snapshot {
  entities: { id: number; spriteId: string; anim: string }[];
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

test("每种普通怪和精英怪都能被打死，发放经验并播放死亡动画", async ({ page }, info) => {
  test.setTimeout(180_000);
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
        character: { classId: "mist-mage", name: "猎怪", level: 9, xp: 0 },
      }),
    );
  });
  await page.reload();
  await continueCharacter(page);
  await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
  await expect
    .poll(async () => (await smoke<State>(page, "getState")).tick, { timeout: 10_000 })
    .toBeGreaterThan(0);

  const initial = await smoke<State>(page, "getState");
  // 另有首领锈锚（M1-09），由 boss.smoke.ts 测
  expect(new Set(initial.monsters.map((m) => m.defId))).toEqual(
    new Set([...MONSTER_IDS, "rust-anchor"]),
  );

  await page.locator("canvas").click();
  await setManualClock(page, true);
  try {
    for (const defId of MONSTER_IDS) {
      const now = await smoke<State>(page, "getState");
      const target = now.monsters.find((m) => m.defId === defId && !m.dead);
      expect(target, `${defId} 活着`).toBeDefined();
      if (!target) continue;
      expect(await smoke<boolean>(page, "placePlayerNear", target.id, 3)).toBe(true);
      await stepTicks(page, 1);

      // Tab 选最近的敌人；旁边有别的怪更近时再按，直到选中它
      let selected = false;
      for (let i = 0; i < 6 && !selected; i++) {
        await press(page, "Tab", { type: "cycleTarget" });
        selected = (await stepTicks(page, 1)).state.player.targetId === target.id;
      }
      expect(selected, `Tab 选中 ${defId}`).toBe(true);

      const before = (await smoke<State>(page, "getState")).player;
      const keys = ["3", "2", "1"];
      let killed = false;
      for (let i = 0; i < 80 && !killed; i++) {
        await press(page, keys[i % keys.length] ?? "1", { type: "useSkill" });
        const done = await stepUntil<State>(page, { kind: "idle", targetId: target.id }, 200);
        expect(done.state.player.dead, `打 ${defId} 时玩家没有倒下`).toBe(false);
        // 等弹道飞到、伤害结算
        const after = (await stepTicks<State>(page, 12)).state;
        killed = after.monsters.some((m) => m.id === target.id && m.dead);
      }
      expect(killed, `${defId} 被打死`).toBe(true);

      const after = (await smoke<State>(page, "getState")).player;
      expect(after.level * 1e6 + after.xp, `${defId} 发放经验`).toBeGreaterThan(
        before.level * 1e6 + before.xp,
      );
      // 死亡画面等弹道飞到后才切换（按真实时间），轮询渲染快照
      await expect
        .poll(
          async () => {
            const view = (await smoke<Snapshot>(page, "renderSnapshot")).entities.find(
              (e) => e.id === target.id,
            );
            return view ? `${view.spriteId}:${view.anim}` : null;
          },
          { timeout: 10_000, message: `${defId} 播放死亡动画` },
        )
        .toBe(`${defId}:death`);
    }
  } finally {
    await setManualClock(page, false);
  }

  const png = await page.screenshot({ path: info.outputPath("monsters-killed.png") });
  await info.attach("monsters-killed", { body: png, contentType: "image/png" });
  expect(problems).toEqual([]);
});

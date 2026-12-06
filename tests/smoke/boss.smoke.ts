import { expect, test, type Page } from "@playwright/test";
import { press, setManualClock, stepTicks, stepUntil, type SimState } from "./simClock";
import { continueCharacter } from "./startPage";

/**
 * M1-09：三个职业都能在游戏里打死首领「锈锚」；死后写入 boss.rust-anchor.defeated，过了普通怪和精英怪的
 * 重生时间也不重生，并播放死亡动画。10 级角色，手动时钟。
 * 生存靠测试布置 placePlayerNear（回满生命和资源、重新站位），所以这里不验证"打不打得过"——
 * 那一条由制作人试玩确认（docs/boss-rust-anchor.md 的试玩清单）。
 */

const BOSS = "rust-anchor";
const FLAG = "boss.rust-anchor.defeated";

interface State extends SimState {
  player: SimState["player"] & { hp: number; maxHp: number; classId: string };
  monsters: { id: number; defId: string; dead: boolean; pos: { x: number; y: number } }[];
  world: { flags: string[] };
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

/** 每个职业的站位距离和按键顺序（技能栏按解锁顺序排列）。 */
const CLASSES: { classId: string; dist: number; keys: string[] }[] = [
  // 潮卫：贴身，盾击（2）、碎浪（4）、潮击（1）
  { classId: "tide-warden", dist: 1.4, keys: ["2", "4", "1", "1"] },
  // 雾术师：远程，火种（3）、霜矢（2）、雾弹（1）
  { classId: "mist-mage", dist: 6, keys: ["3", "2", "2", "1"] },
  // 潮猎：远程，多重射击（3）、稳射（2）、快射（1）
  { classId: "tide-hunter", dist: 6, keys: ["3", "2", "1"] },
];

for (const { classId, dist, keys } of CLASSES) {
  test(`${classId} 能打死锈锚；首领写入击杀标记且不重生`, async ({ page }, info) => {
    test.setTimeout(180_000);
    const problems: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") problems.push(`console.error: ${msg.text()}`);
    });
    page.on("pageerror", (err) => problems.push(`pageerror: ${err.message}`));

    await page.goto("/");
    await page.evaluate((classId) => {
      window.localStorage.setItem(
        "yuanan.save.v1",
        JSON.stringify({
          schemaVersion: 1,
          savedAt: new Date().toISOString(),
          character: { classId, name: "屠锚", level: 10, xp: 0 },
        }),
      );
    }, classId);
    await page.reload();
    await continueCharacter(page);
    await page.waitForFunction(() => "__yuananSmoke" in window, undefined, { timeout: 10_000 });
    await expect
      .poll(async () => (await smoke<State>(page, "getState")).tick, { timeout: 10_000 })
      .toBeGreaterThan(0);

    const initial = await smoke<State>(page, "getState");
    expect(initial.player.classId).toBe(classId);
    expect(initial.world.flags).toEqual([]);
    const boss = initial.monsters.find((m) => m.defId === BOSS);
    expect(boss, "地图上有锈锚").toBeDefined();
    if (!boss) return;

    await page.locator("canvas").click();
    await setManualClock(page, true);
    try {
      const place = async (): Promise<void> => {
        expect(await smoke<boolean>(page, "placePlayerNear", boss.id, dist)).toBe(true);
        await stepTicks(page, 1);
        let selected = false;
        for (let i = 0; i < 8 && !selected; i++) {
          await press(page, "Tab", { type: "cycleTarget" });
          selected = (await stepTicks<State>(page, 1)).state.player.targetId === boss.id;
        }
        expect(selected, "Tab 选中锈锚").toBe(true);
      };
      await place();

      let killed = false;
      for (let i = 0; i < 300 && !killed; i++) {
        const now = (await smoke<State>(page, "getState")).player;
        // 测试布置：血量低于一半（或远程职业每 8 次出手）回满并重新站位
        if (now.hp < now.maxHp * 0.5 || (dist > 2 && i > 0 && i % 8 === 0)) await place();
        await press(page, keys[i % keys.length] ?? "1", { type: "useSkill" });
        const done = await stepUntil<State>(page, { kind: "idle", targetId: boss.id }, 200);
        expect(done.state.player.dead, "打锈锚时玩家没有倒下").toBe(false);
        const after = (await stepTicks<State>(page, 12)).state;
        killed = after.monsters.some((m) => m.id === boss.id && m.dead);
      }
      expect(killed, `${classId} 打死锈锚`).toBe(true);

      const dead = await smoke<State>(page, "getState");
      expect(dead.world.flags).toEqual([FLAG]);

      // 过了精英怪的重生时间（600 tick）也不重生
      await stepTicks(page, 700);
      const later = await smoke<State>(page, "getState");
      expect(later.monsters.find((m) => m.id === boss.id)?.dead).toBe(true);
      expect(later.world.flags).toEqual([FLAG]);
    } finally {
      await setManualClock(page, false);
    }

    await expect
      .poll(
        async () => {
          const view = (await smoke<Snapshot>(page, "renderSnapshot")).entities.find(
            (e) => e.id === boss.id,
          );
          return view ? `${view.spriteId}:${view.anim}` : null;
        },
        { timeout: 10_000, message: "锈锚播放死亡动画" },
      )
      .toBe(`${BOSS}:death`);

    const png = await page.screenshot({ path: info.outputPath(`boss-${classId}.png`) });
    await info.attach(`boss-${classId}`, { body: png, contentType: "image/png" });
    expect(problems).toEqual([]);
  });
}

import type { Page } from "@playwright/test";

/**
 * 按逻辑步推进规则层的冒烟测试辅助函数（测试开关 setManualClock / stepTicks / pendingCommands）。
 *
 * CI 是软件渲染的无头 Chromium，帧率只有约 7 fps，按真实时间推进时，测试两次读取状态之间
 * 规则层可能已经走过好几个逻辑步（走过头、公共冷却已经结束）。打开手动时钟后：
 * 渲染帧照常把键盘输入收集成指令，但规则层只在测试调用 stepTicks 时推进。
 * 测试先按下按键，等指令进了队列，再在页面里一步一步推进并检查条件。结果和帧率、真实时间无关。
 */

export interface SimState {
  tick: number;
  player: {
    pos: { x: number; y: number };
    dead: boolean;
    level: number;
    xp: number;
    targetId: number | null;
    gcdUntil: number;
    cast: { skillId: string } | null;
  };
  monsters: { id: number; dead: boolean }[];
}

type Cmd = { type: string; dir?: { x: number; y: number } | null; skillId?: string };

/** 推进到满足条件为止。玩家死亡时也会停下。 */
export type Until =
  | { kind: "pos"; axis: "x" | "y"; op: ">=" | "<="; value: number }
  /** 位置连续 ticks 个逻辑步没有变化（被挡住）。 */
  | { kind: "stopped"; ticks: number }
  | { kind: "tick"; atLeast: number }
  /** 玩家没在施法、公共冷却已结束，或 targetId 那只怪已经死了。 */
  | { kind: "idle"; targetId: number | null }
  /** 等级或经验与给定值不同。 */
  | { kind: "progress"; level: number; xp: number };

export interface StepResult<S = SimState> {
  /** 推进结束后（和下面的界面数据同一时刻）的规则层状态。 */
  state: S;
  hud: unknown;
  rejects: { reason: string; skillId: string | null; text: string }[];
  ticks: number;
  reached: boolean;
  /** 推进过程中玩家坐标的范围。 */
  min: { x: number; y: number };
  max: { x: number; y: number };
}

/** 打开或关闭手动时钟，返回之前的设置。 */
export function setManualClock(page: Page, on: boolean): Promise<boolean> {
  return page.evaluate((value) => {
    const h = (window as unknown as Record<string, { setManualClock(on: boolean): boolean }>)[
      "__yuananSmoke"
    ];
    if (!h) throw new Error("缺少冒烟测试开关 __yuananSmoke");
    return h.setManualClock(value);
  }, on);
}

/** 在页面里同步推进，直到满足 until 或推进了 maxTicks 步；until 为 null 时正好推进 maxTicks 步。 */
export function stepUntil<S = SimState>(
  page: Page,
  until: Until | null,
  maxTicks: number,
): Promise<StepResult<S>> {
  return page.evaluate(
    ({ until, maxTicks }) => {
      const h = (window as unknown as Record<string, Record<string, (n?: number) => unknown>>)[
        "__yuananSmoke"
      ];
      if (!h) throw new Error("缺少冒烟测试开关 __yuananSmoke");
      const get = (): SimStateIn => h["getState"]?.() as SimStateIn;
      interface SimStateIn {
        tick: number;
        player: {
          pos: { x: number; y: number };
          dead: boolean;
          level: number;
          xp: number;
          gcdUntil: number;
          cast: unknown;
        };
        monsters: { id: number; dead: boolean }[];
      }
      let s = get();
      const min = { ...s.player.pos };
      const max = { ...s.player.pos };
      let still = 0;
      const met = (prev: SimStateIn, cur: SimStateIn): boolean => {
        if (!until) return false;
        const p = cur.player;
        switch (until.kind) {
          case "pos": {
            const v = p.pos[until.axis];
            return until.op === ">=" ? v >= until.value : v <= until.value;
          }
          case "stopped": {
            const same =
              Math.abs(p.pos.x - prev.player.pos.x) < 1e-9 &&
              Math.abs(p.pos.y - prev.player.pos.y) < 1e-9;
            still = same ? still + 1 : 0;
            return still >= until.ticks;
          }
          case "tick":
            return cur.tick >= until.atLeast;
          case "idle":
            return (
              (p.cast === null && cur.tick >= p.gcdUntil) ||
              cur.monsters.some((m) => m.id === until.targetId && m.dead)
            );
          case "progress":
            return p.level !== until.level || p.xp !== until.xp;
        }
      };
      let ticks = 0;
      let reached = false;
      while (ticks < maxTicks) {
        h["stepTicks"]?.(1);
        ticks++;
        const next = get();
        min.x = Math.min(min.x, next.player.pos.x);
        min.y = Math.min(min.y, next.player.pos.y);
        max.x = Math.max(max.x, next.player.pos.x);
        max.y = Math.max(max.y, next.player.pos.y);
        const done = met(s, next);
        s = next;
        if (done) {
          reached = true;
          break;
        }
        if (s.player.dead) break;
      }
      return {
        state: s,
        hud: h["getHud"]?.(),
        rejects: h["getRejects"]?.() ?? [],
        ticks,
        reached,
        min,
        max,
      };
    },
    { until, maxTicks },
  ) as Promise<StepResult<S>>;
}

/** 正好推进 n 个逻辑步。 */
export function stepTicks<S = SimState>(page: Page, n: number): Promise<StepResult<S>> {
  return stepUntil<S>(page, null, n);
}

/** 等渲染帧把指令收进队列（按页面的帧轮询，帧率低时也不会错过）。 */
async function waitForPending(page: Page, want: Cmd): Promise<void> {
  await page.waitForFunction(
    (w) => {
      const h = (window as unknown as Record<string, { pendingCommands(): Cmd[] }>)[
        "__yuananSmoke"
      ];
      const pending = h?.pendingCommands() ?? [];
      if (w.type !== "move") {
        return pending.some((c) => c.type === w.type && (!w.skillId || c.skillId === w.skillId));
      }
      // 移动看最后一条：同时按两个键时，前一帧可能只看到其中一个
      const last = [...pending].reverse().find((c) => c.type === "move");
      if (!last) return false;
      if (!w.dir || !last.dir) return !w.dir && !last.dir;
      return Math.abs(last.dir.x - w.dir.x) < 1e-6 && Math.abs(last.dir.y - w.dir.y) < 1e-6;
    },
    want,
    { polling: "raf", timeout: 15_000 },
  );
}

/** 按键与规则层方向，和 iso.ts 的 screenDirToSim 一致：D + S = +x，A + S = +y，W = (−1, −1)/√2。 */
function moveDir(keys: readonly string[]): { x: number; y: number } | null {
  const dx = (keys.includes("d") ? 1 : 0) - (keys.includes("a") ? 1 : 0);
  const dy = (keys.includes("s") ? 1 : 0) - (keys.includes("w") ? 1 : 0);
  const x = (dx + dy) / 2;
  const y = (dy - dx) / 2;
  const length = Math.hypot(x, y);
  return length < 1e-9 ? null : { x: x / length, y: y / length };
}

/** 等渲染帧把"按住这些方向键"对应的移动指令收进队列；keys 为空表示等停止指令。 */
export function waitForMoveCommand(page: Page, keys: readonly string[]): Promise<void> {
  return waitForPending(page, { type: "move", dir: moveDir(keys) });
}

/**
 * 手动时钟下按住方向键走路：按下、等移动指令进队列、逐步推进到满足 until（最多 maxTicks 步）、
 * 松开、等停止指令进队列并推进一步让它生效。返回走路过程的结果（松开之前那一刻的状态）。
 */
export async function walk<S = SimState>(
  page: Page,
  keys: readonly string[],
  until: Until,
  maxTicks: number,
): Promise<StepResult<S>> {
  for (const k of keys) await page.keyboard.down(k);
  let result: StepResult<S>;
  try {
    await waitForPending(page, { type: "move", dir: moveDir(keys) });
    result = await stepUntil<S>(page, until, maxTicks);
  } finally {
    for (const k of keys) await page.keyboard.up(k);
  }
  await waitForPending(page, { type: "move", dir: null });
  await stepTicks(page, 1);
  return result;
}

/**
 * 手动时钟下按一下键：按下、等对应指令进队列、松开。不推进规则层，调用方自己 stepTicks。
 * command 是这个键产生的指令类型（技能键是 useSkill，Tab 是 cycleTarget）。
 */
export async function press(
  page: Page,
  key: string,
  command: { type: "useSkill"; skillId?: string } | { type: "cycleTarget" } | { type: "interact" },
): Promise<void> {
  await page.keyboard.down(key);
  try {
    await waitForPending(page, command);
  } finally {
    await page.keyboard.up(key);
  }
}

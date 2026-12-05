import { describe, expect, it } from "vitest";
import { buildContentDb } from "../../../src/content";
import {
  canSave,
  createNewGame,
  step,
  TICKS_PER_SECOND,
  type Command,
  type GameState,
} from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { CLASS, MAP, contentWith, fixtureContent, monsterOf, newGame, run } from "../helpers";

const content = contentWith((raw) => {
  (raw.monsters["dummy"] as { aggroRange: number }).aggroRange = 0.1; // 怪物不主动攻击，只测移动
});
const right: Command = { type: "move", dir: { x: 1, y: 0 } };
const left: Command = { type: "move", dir: { x: -1, y: 0 } };
const stop: Command = { type: "move", dir: null };

describe("createNewGame", () => {
  it("玩家出现在出生点，怪物出现在刷新点，满血、满法力", () => {
    const state = newGame(content, { level: 2 });
    expect(state.player.pos).toEqual({ x: 2.5, y: 4.5 });
    expect(state.player.level).toBe(2);
    expect(state.player.maxHp).toBe(110);
    expect(state.player.hp).toBe(110);
    expect(state.player.resource).toEqual({ kind: "mana", value: 100, max: 100 });
    expect(state.monsters).toHaveLength(1);
    expect(monsterOf(state).pos).toEqual({ x: 4.5, y: 4.5 });
    expect(monsterOf(state).hp).toBe(100);
    expect(monsterOf(state).id).toBe(2);
  });

  it("状态是纯数据，可 JSON 往返", () => {
    const state = newGame(fixtureContent());
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });

  it("等级超出范围时抛错", () => {
    expect(() =>
      createNewGame(content, { mapId: MAP, classId: CLASS, name: "x", seed: 1, level: 0 }),
    ).toThrow();
    expect(() =>
      createNewGame(content, { mapId: MAP, classId: CLASS, name: "x", seed: 1, level: 11 }),
    ).toThrow();
  });
});

describe("step: 移动", () => {
  it("每次推进一个 tick", () => {
    const state = newGame(content);
    step(state, [], content);
    expect(state.tick).toBe(1);
  });

  it("没有指令时不动", () => {
    const state = newGame(content);
    run(state, content, 10);
    expect(state.player.pos).toEqual({ x: 2.5, y: 4.5 });
  });

  it("按方向匀速移动：3 格/秒（数值来自 balance）", () => {
    const state = newGame(content);
    run(state, content, 4, [left]); // 4 tick = 0.2 秒 = 0.6 格
    expect(state.player.pos.x).toBeCloseTo(1.9, 5);
    expect(state.player.pos.y).toBeCloseTo(4.5, 5);
  });

  it("move 指令持续生效，stop 后停下", () => {
    const state = newGame(content);
    run(state, content, 2, [left]);
    const x = state.player.pos.x;
    step(state, [stop], content);
    step(state, [], content);
    expect(state.player.pos.x).toBe(x);
    expect(state.player.moveDir).toBeNull();
  });

  it("斜向移动不比直线快", () => {
    const state = newGame(content);
    state.player.pos = { x: 8.5, y: 4.5 };
    const before = { ...state.player.pos };
    run(state, content, 1, [{ type: "move", dir: { x: 1, y: 1 } }]);
    const travelled = Math.hypot(state.player.pos.x - before.x, state.player.pos.y - before.y);
    expect(travelled).toBeCloseTo(3 / TICKS_PER_SECOND, 5);
  });

  it("撞墙后停在墙前，不会穿过", () => {
    const state = newGame(content);
    run(state, content, TICKS_PER_SECOND * 5, [left]);
    // 左边是第 0 列的墙，角色半宽 0.3，所以 x 不会小于 1.3
    expect(state.player.pos.x).toBeGreaterThanOrEqual(1.3 - 1e-9);
    expect(state.player.pos.x).toBeLessThan(1.5);
  });

  it("贴墙斜走时沿墙滑行", () => {
    const state = newGame(content);
    state.player.pos = { x: 1.4, y: 4.5 };
    run(state, content, TICKS_PER_SECOND, [{ type: "move", dir: { x: -1, y: 1 } }]);
    expect(state.player.pos.x).toBeGreaterThanOrEqual(1.3 - 1e-9);
    expect(state.player.pos.y).toBeGreaterThan(4.5);
  });

  it("怪物挡路", () => {
    const state = newGame(content);
    run(state, content, TICKS_PER_SECOND * 3, [right]);
    // 怪物在 (4.5, 4.5)，碰撞盒半宽 0.4 + 角色 0.3，所以 x 不超过 3.8
    expect(state.player.pos.x).toBeLessThanOrEqual(3.8 + 1e-9);
  });

  it("死亡的怪物不再挡路", () => {
    const state = newGame(content);
    monsterOf(state).dead = true;
    run(state, content, TICKS_PER_SECOND * 2, [right]);
    expect(state.player.pos.x).toBeGreaterThan(4.5);
  });

  it("非法方向被拒绝且不改状态", () => {
    const state = newGame(content);
    const events = step(state, [{ type: "move", dir: { x: Number.NaN, y: 0 } }], content);
    expect(events).toEqual([{ type: "commandRejected", reason: "invalid" }]);
    expect(state.player.moveDir).toBeNull();
  });
});

describe("目标选择", () => {
  it("selectTarget 选中活着的怪，null 取消，死怪或不存在的 id 被拒绝", () => {
    const state = newGame(content);
    const id = monsterOf(state).id;
    step(state, [{ type: "selectTarget", targetId: id }], content);
    expect(state.player.targetId).toBe(id);
    step(state, [{ type: "selectTarget", targetId: null }], content);
    expect(state.player.targetId).toBeNull();
    const rejected = step(state, [{ type: "selectTarget", targetId: 99 }], content);
    expect(rejected).toEqual([{ type: "commandRejected", reason: "noTarget" }]);
    monsterOf(state).dead = true;
    monsterOf(state).respawnAt = 999; // 视为已处理过的死亡
    expect(step(state, [{ type: "selectTarget", targetId: id }], content)).toEqual([
      { type: "commandRejected", reason: "noTarget" },
    ]);
  });

  it("cycleTarget（Tab）按距离从近到远切换，只选活着的", () => {
    const two = contentWith((raw) => {
      const map = raw.maps["arena"] as { layers: { objects?: unknown[] }[] };
      map.layers[1]!.objects!.push({
        id: 3,
        name: "dummy-2",
        type: "monster",
        point: true,
        x: 9.5 * 32,
        y: 7.5 * 32,
        properties: [{ name: "monsterId", type: "string", value: "dummy" }],
      });
      (raw.monsters["dummy"] as { aggroRange: number }).aggroRange = 0.1;
    });
    const state = newGame(two);
    const [near, far] = state.monsters;
    step(state, [{ type: "cycleTarget" }], two);
    expect(state.player.targetId).toBe(near!.id);
    step(state, [{ type: "cycleTarget" }], two);
    expect(state.player.targetId).toBe(far!.id);
    step(state, [{ type: "cycleTarget" }], two);
    expect(state.player.targetId).toBe(near!.id);
    near!.dead = true;
    near!.respawnAt = 999; // 视为已处理过的死亡
    step(state, [{ type: "cycleTarget" }], two);
    expect(state.player.targetId).toBe(far!.id);
    far!.dead = true;
    far!.respawnAt = 999;
    step(state, [{ type: "cycleTarget" }], two);
    expect(state.player.targetId).toBe(far!.id); // 没有活着的敌人，保持不变
  });
});

describe("canSave", () => {
  it("待机时可以存；怪物追击或战斗中、玩家死亡时不能存", () => {
    const state = newGame(content);
    expect(canSave(state)).toBe(true);
    monsterOf(state).ai = "chase";
    expect(canSave(state)).toBe(false);
    monsterOf(state).ai = "fight";
    expect(canSave(state)).toBe(false);
    monsterOf(state).ai = "leash";
    expect(canSave(state)).toBe(true);
    monsterOf(state).ai = "fight";
    monsterOf(state).dead = true;
    expect(canSave(state)).toBe(true);
    state.player.dead = true;
    expect(canSave(state)).toBe(false);
  });
});

describe("确定性（验收：同种子同指令序列跑 1000 tick，JSON.stringify 相同）", () => {
  /** 一段固定的指令脚本：选目标、放技能、移动、取消，覆盖战斗里的主要分支。 */
  function script(state: GameState, tick: number): Command[] {
    const id = state.monsters[0]?.id ?? 0;
    const table: Record<number, Command[]> = {
      0: [
        { type: "selectTarget", targetId: id },
        { type: "useSkill", skillId: "kindle" },
      ],
      20: [{ type: "useSkill", skillId: "frost-bolt" }],
      45: [{ type: "move", dir: { x: -1, y: 0 } }],
      47: [{ type: "move", dir: null }],
      100: [{ type: "useSkill", skillId: "mist-bolt" }],
      110: [{ type: "cancelCast" }],
      150: [{ type: "useSkill", skillId: "frost-bolt" }],
      200: [{ type: "useSkill", skillId: "frost-bolt" }],
      260: [{ type: "cycleTarget" }, { type: "useSkill", skillId: "mist-bolt" }],
      400: [{ type: "move", dir: { x: 0, y: 1 } }],
      430: [
        { type: "move", dir: null },
        { type: "useSkill", skillId: "kindle" },
      ],
      600: [{ type: "useSkill", skillId: "frost-bolt" }],
      700: [{ type: "move", dir: { x: 1, y: -1 } }],
    };
    return table[tick] ?? [];
  }

  function play(seed: number, ticks: number): GameState {
    const real = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
    const state = createNewGame(real, {
      mapId: "landing-beach",
      classId: "mist-mage",
      name: "测试",
      seed,
      level: 4,
    });
    for (let i = 0; i < ticks; i++) step(state, script(state, state.tick), real);
    return state;
  }

  it("真实内容、1000 tick：两次结果逐字节相同", () => {
    const a = play(42, 1000);
    const b = play(42, 1000);
    expect(a.tick).toBe(1000);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("脚本确实打起来了（不是对空状态比较）", () => {
    const state = play(42, 1000);
    expect(state.rng.state).not.toBe(state.rng.seed); // 用过随机数
    const monster = state.monsters[0]!;
    expect(monster.hp < monster.maxHp || state.player.xp > 0).toBe(true);
  });

  it("状态序列化后再解析，与原状态深度相等（无函数、Map、Set、undefined）", () => {
    const state = play(7, 600);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });
});

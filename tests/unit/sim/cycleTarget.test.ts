import { describe, expect, it } from "vitest";
import { buildContentDb, type RawContent } from "../../../src/content";
import { createNewGame, step, type GameState, type SimEvent } from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { contentWith, newGame } from "../helpers";

/**
 * M1-30：Tab（cycleTarget）选中最近的、活着的敌人，包括与玩家相邻或同格的怪；
 * 连按在多个敌人之间循环；目标死亡后 Tab 换到下一只活着的。
 */

/** 最小内容集里放三只 dummy（不主动攻击，位置在测试里直接摆）。 */
const three = contentWith((raw: RawContent) => {
  const map = raw.maps["arena"] as { layers: { objects?: unknown[] }[] };
  for (const [id, x, y] of [
    [3, 9.5, 7.5],
    [4, 9.5, 2.5],
  ] as const) {
    map.layers[1]!.objects!.push({
      id,
      name: `dummy-${id}`,
      type: "monster",
      point: true,
      x: x * 32,
      y: y * 32,
      properties: [{ name: "monsterId", type: "string", value: "dummy" }],
    });
  }
  (raw.monsters["dummy"] as { aggroRange: number }).aggroRange = 0.1;
});

function tab(state: GameState): SimEvent[] {
  return step(state, [{ type: "cycleTarget" }], three);
}

/** 把三只怪摆在玩家 (2.5, 4.5) 右边，距离分别是 dists[i]。返回怪物列表（id 升序）。 */
function placed(dists: readonly number[]): GameState {
  const state = newGame(three);
  expect(state.monsters).toHaveLength(3);
  state.monsters.forEach((m, i) => {
    m.pos = { x: state.player.pos.x + (dists[i] ?? 0), y: state.player.pos.y };
  });
  return state;
}

describe("cycleTarget（Tab）", () => {
  it("与玩家同格（距离 0）的怪会被选中", () => {
    const state = placed([3, 0, 5]);
    tab(state);
    expect(state.player.targetId).toBe(state.monsters[1]!.id);
  });

  it("与玩家相邻的怪会被选中，排在更远的怪前面", () => {
    const state = placed([4, 6, 0.7]);
    tab(state);
    expect(state.player.targetId).toBe(state.monsters[2]!.id);
  });

  it("多个敌人：从近到远依次切换，到头后回到最近的；同距离按 id", () => {
    const state = placed([2, 0.5, 1]);
    const [a, b, c] = state.monsters;
    const seen: (number | null)[] = [];
    for (let i = 0; i < 4; i++) {
      tab(state);
      seen.push(state.player.targetId);
    }
    expect(seen).toEqual([b!.id, c!.id, a!.id, b!.id]);

    const tie = placed([1, 1, 3]);
    tab(tie);
    expect(tie.player.targetId).toBe(tie.monsters[0]!.id);
    tab(tie);
    expect(tie.player.targetId).toBe(tie.monsters[1]!.id);
  });

  it("连按 Tab 只要还有活着的敌人就不会落到空选", () => {
    const state = placed([0, 0.7, 4]);
    for (let i = 0; i < 9; i++) {
      tab(state);
      expect(state.player.targetId).not.toBeNull();
    }
  });

  it("目标死亡后，再按 Tab 换到最近的活着的敌人，不会选回死怪", () => {
    const state = placed([0, 1, 3]);
    const [near, mid] = state.monsters;
    tab(state);
    expect(state.player.targetId).toBe(near!.id);
    near!.hp = 0;
    near!.dead = true;
    step(state, [], three); // 死亡系统处理：清掉玩家目标
    expect(state.player.targetId).toBeNull();
    tab(state);
    expect(state.player.targetId).toBe(mid!.id);
    // 再按一圈也不会选到还没重生的死怪
    for (let i = 0; i < 4; i++) {
      tab(state);
      expect(state.player.targetId).not.toBe(near!.id);
    }
  });

  it("选中后技能直接可放，不报“请先选中一个目标”", () => {
    const state = placed([0, 0.7, 4]);
    tab(state);
    const events = step(state, [{ type: "useSkill", skillId: "bolt" }], three);
    expect(events.filter((e) => e.type === "commandRejected")).toEqual([]);
    expect(state.player.cast?.skillId).toBe("bolt");
  });
});

describe("cycleTarget：真实内容（灯塔湾，三个职业）", () => {
  const real = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
  const firstSkill = (classId: string): string => real.getClass(classId).skills[0]!.skillId;

  for (const classId of Object.keys(real.classes).sort()) {
    for (const [label, dx] of [
      ["同格", 0],
      ["相邻", 0.7],
    ] as const) {
      it(`${classId}：与潮裔爬行者${label}时 Tab 选中它，1 号技能可直接放`, () => {
        const state = createNewGame(real, {
          mapId: "lighthouse-bay",
          classId,
          name: "测试",
          seed: 1,
          level: 4,
        });
        const crawler = state.monsters.find((m) => m.defId === "tide-crawler")!;
        state.player.pos = { x: crawler.pos.x - dx, y: crawler.pos.y };
        step(state, [{ type: "cycleTarget" }], real);
        expect(state.player.targetId).toBe(crawler.id);
        const events = step(state, [{ type: "useSkill", skillId: firstSkill(classId) }], real);
        expect(
          events.filter((e) => e.type === "commandRejected" && e.reason === "noTarget"),
        ).toEqual([]);
      });
    }
  }
});

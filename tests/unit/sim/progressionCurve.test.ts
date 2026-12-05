import { describe, expect, it } from "vitest";
import { buildContentDb, type ContentDb, type RawContent } from "../../../src/content";
import {
  createNewGame,
  playerStats,
  step,
  xpForKill,
  type GameState,
  type SimEvent,
} from "../../../src/sim";
import { addXp } from "../../../src/sim/systems/progression";
import { loadContentFromFs } from "../../../tools/content/loadFs";

/** M1-10：用 content/ 里的真实经验曲线和三个职业的技能表验证升级与解锁。 */

const rawReal = (): RawContent => loadContentFromFs(new URL("../../../content/", import.meta.url));
const real = buildContentDb(rawReal());
const CLASSES = ["mist-mage", "tide-warden", "tide-hunter"] as const;
const MAP = "landing-beach";

function newPlayer(content: ContentDb, classId: string, level: number, xp = 0): GameState {
  return createNewGame(content, { mapId: MAP, classId, name: "旅人", seed: 1, level, xp });
}

const levelUps = (events: readonly SimEvent[]) =>
  events.filter((e): e is Extract<SimEvent, { type: "levelUp" }> => e.type === "levelUp");

describe("经验曲线（content/balance/global.json）", () => {
  const { maxLevel, xpToNext } = real.balance;

  it("10 级上限，曲线有 9 段且逐级递增", () => {
    expect(maxLevel).toBe(10);
    expect(xpToNext).toHaveLength(9);
    for (let i = 1; i < xpToNext.length; i++) {
      expect(xpToNext[i]!, `第 ${i + 1} 段`).toBeGreaterThan(xpToNext[i - 1]!);
    }
  });

  it("每一级都在攒够曲线上的经验时才升级：差 1 点不升，补上这 1 点就升", () => {
    const state = newPlayer(real, "mist-mage", 1);
    for (let level = 1; level < maxLevel; level++) {
      const need = xpToNext[level - 1]!;
      const events: SimEvent[] = [];
      addXp(state, real, need - 1, events);
      expect(state.player.level, `${level} 级差 1 点`).toBe(level);
      expect(state.player.xp).toBe(need - 1);
      expect(levelUps(events)).toEqual([]);

      addXp(state, real, 1, events);
      expect(state.player.level).toBe(level + 1);
      expect(state.player.xp).toBe(0);
      expect(levelUps(events)).toHaveLength(1);
      expect(events).toContainEqual({ type: "saveRequested", reason: "levelUp" });
    }
  });

  it("从 1 级到 10 级总共需要的经验等于曲线之和；之后不再增加经验", () => {
    const total = xpToNext.reduce((a, b) => a + b, 0);
    const state = newPlayer(real, "tide-warden", 1);
    addXp(state, real, total - 1, []);
    expect(state.player.level).toBe(9);
    addXp(state, real, 1, []);
    expect(state.player.level).toBe(10);
    expect(state.player.xp).toBe(0);

    const events: SimEvent[] = [];
    addXp(state, real, 5000, events);
    expect(state.player.level).toBe(10);
    expect(state.player.xp).toBe(0);
    expect(events).toEqual([]);
  });

  it("满级后打怪：拿不到经验，也不再产生 levelUp", () => {
    const state = newPlayer(real, "mist-mage", maxLevel);
    const monster = state.monsters[0]!;
    monster.hp = 0;
    monster.dead = true;
    const events = step(state, [], real);
    expect(events).toContainEqual({ type: "death", entityId: monster.id });
    expect(state.player.level).toBe(maxLevel);
    expect(state.player.xp).toBe(0);
    expect(levelUps(events)).toEqual([]);
  });
});

describe("升级解锁技能（三个职业，2、4、6、8 级）", () => {
  for (const classId of CLASSES) {
    it(`${classId}：逐级升到 10 级，2、4、6、8 级各解锁一个技能并产生 levelUp`, () => {
      const cls = real.getClass(classId);
      const state = newPlayer(real, classId, 1);
      const events: SimEvent[] = [];
      for (let level = 1; level < real.balance.maxLevel; level++) {
        addXp(state, real, real.balance.xpToNext[level - 1]!, events);
      }
      const ups = levelUps(events);
      expect(ups.map((e) => e.level)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);

      const unlockedAt = Object.fromEntries(ups.map((e) => [e.level, e.unlockedSkills]));
      const expected = (level: number): string[] =>
        cls.skills.filter((s) => s.unlockLevel === level).map((s) => s.skillId);
      for (const level of [2, 4, 6, 8]) {
        expect(unlockedAt[level], `${level} 级`).toEqual(expected(level));
        expect(unlockedAt[level]).toHaveLength(1);
      }
      for (const level of [3, 5, 7, 9, 10]) expect(unlockedAt[level], `${level} 级`).toEqual([]);
    });

    it(`${classId}：新解锁的技能升级后立即能用，升级前用不了`, () => {
      const cls = real.getClass(classId);
      for (const entry of cls.skills.filter((s) => s.unlockLevel > 1)) {
        const before = newPlayer(real, classId, entry.unlockLevel - 1);
        before.monsters[0]!.pos = { x: 11.5, y: 5.5 }; // 远离玩家，怪物保持待机
        const rejected = step(before, [{ type: "useSkill", skillId: entry.skillId }], real);
        expect(rejected, entry.skillId).toContainEqual({
          type: "commandRejected",
          reason: "notUnlocked",
          skillId: entry.skillId,
        });

        addXp(before, real, real.balance.xpToNext[entry.unlockLevel - 2]!, []);
        expect(before.player.level).toBe(entry.unlockLevel);
        const after = step(before, [{ type: "useSkill", skillId: entry.skillId }], real);
        expect(
          after.some(
            (e) =>
              e.type === "commandRejected" &&
              e.reason === "notUnlocked" &&
              e.skillId === entry.skillId,
          ),
          entry.skillId,
        ).toBe(false);
      }
    });

    it(`${classId}：升级时属性按 perLevel 成长，最大生命的增量补到当前生命上`, () => {
      const cls = real.getClass(classId);
      const state = newPlayer(real, classId, 3);
      state.player.hp = 20;
      addXp(state, real, real.balance.xpToNext[2]!, []);
      expect(state.player.level).toBe(4);
      expect(state.player.maxHp).toBe(playerStats(real, classId, 4).maxHp);
      expect(state.player.hp).toBe(20 + cls.perLevel.maxHp);
      expect(playerStats(real, classId, 4).power - playerStats(real, classId, 3).power).toBe(
        cls.perLevel.power,
      );
    });
  }
});

describe("等级差经验缩放", () => {
  const reward = real.getMonster("tide-crawler").xpReward;

  it("怪物等级比玩家低越多，经验越少（直到 0）", () => {
    for (let playerLevel = 2; playerLevel <= 10; playerLevel++) {
      const xp = Array.from({ length: playerLevel }, (_, i) =>
        xpForKill(real, playerLevel, playerLevel - i, reward),
      );
      expect(xp[0]).toBe(reward); // 同级拿全额
      for (let i = 1; i < xp.length; i++) {
        if (xp[i - 1]! > 0)
          expect(xp[i]!, `玩家 ${playerLevel} 级，怪低 ${i} 级`).toBeLessThan(xp[i - 1]!);
        else expect(xp[i]).toBe(0);
      }
    }
  });

  it("实际击杀：同一种怪，等级越低给的经验越少", () => {
    const gained = (monsterLevel: number): number => {
      const raw = rawReal();
      (raw.monsters["tide-crawler"] as { level: number }).level = monsterLevel;
      const content = buildContentDb(raw);
      const state = newPlayer(content, "mist-mage", 8);
      const monster = state.monsters[0]!;
      monster.hp = 0;
      monster.dead = true;
      step(state, [], content);
      return state.player.xp;
    };
    const byLevel = [8, 7, 6, 5, 4, 3, 2, 1].map(gained);
    for (let i = 1; i < byLevel.length; i++) {
      expect(byLevel[i]!, `怪物 ${8 - i} 级`).toBeLessThan(byLevel[i - 1]!);
    }
    expect(byLevel[0]).toBe(reward);
  });
});

import { describe, expect, it } from "vitest";
import { addThreat, topThreat } from "../../../src/sim/threat";
import { fixtureContent, monsterOf, newGame } from "../helpers";

describe("threat: 仇恨表", () => {
  const monster = () => monsterOf(newGame(fixtureContent()));

  it("按 value 降序；同值按 sourceId 升序", () => {
    const m = monster();
    addThreat(m, 5, 10);
    addThreat(m, 3, 10);
    addThreat(m, 9, 30);
    expect(m.threat.map((t) => t.sourceId)).toEqual([9, 3, 5]);
    expect(topThreat(m)).toBe(9);
  });

  it("同一来源的仇恨累加并重新排序（两名战斗者的场景，M3 的前置）", () => {
    const m = monster();
    addThreat(m, 1, 20);
    addThreat(m, 2, 15);
    expect(topThreat(m)).toBe(1);
    addThreat(m, 2, 10);
    expect(topThreat(m)).toBe(2);
    expect(m.threat).toEqual([
      { sourceId: 2, value: 25 },
      { sourceId: 1, value: 20 },
    ]);
  });

  it("空表没有最高者", () => {
    expect(topThreat(monster())).toBeNull();
  });
});

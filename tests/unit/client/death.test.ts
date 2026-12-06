import { describe, expect, it } from "vitest";
import { buildContentDb } from "../../../src/content";
import { deathNotice } from "../../../src/client/ui/death";
import { createNewGame, step } from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";

const content = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));

function game() {
  const state = createNewGame(content, {
    mapId: "lighthouse-bay",
    classId: "mist-mage",
    name: "潮生",
    seed: 1,
  });
  state.monsters = [];
  return state;
}

describe("deathNotice（M1-22）", () => {
  it("活着时没有提示", () => {
    expect(deathNotice(content, game())).toBeNull();
  });

  it("倒下时提示被击败、复活倒计时（整秒向上取整）和无惩罚", () => {
    const state = game();
    state.player.hp = 0;
    state.player.dead = true;
    // 还没处理死亡（respawnAt 为 null）：按完整复活时间算
    const seconds = Math.ceil(content.balance.playerRespawnTicks / 20);
    expect(deathNotice(content, state)).toBe(
      `你被击败了\n${seconds} 秒后在最近的安全区满血复活，经验、背包和金币不受影响`,
    );
    step(state, [], content);
    expect(state.player.respawnAt).not.toBeNull();
    state.tick = state.player.respawnAt! - 21;
    expect(deathNotice(content, state)).toContain("\n2 秒后");
    state.tick = state.player.respawnAt! - 20;
    expect(deathNotice(content, state)).toContain("\n1 秒后");
  });
});

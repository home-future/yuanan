/**
 * 无界面数值模拟入口（ADR 0006）。
 * 骨架只演示：读 content/，用 src/sim 的同一套规则，让角色向右走 3 秒，打印结果。
 * 数值断言（击杀时间等）在战斗规则加入后写在这里。
 */
import { buildContentDb } from "../../src/content";
import { createNewGame, step, TICKS_PER_SECOND } from "../../src/sim";
import { loadContentFromFs } from "../content/loadFs";

const content = buildContentDb(loadContentFromFs(new URL("../../content/", import.meta.url)));
const state = createNewGame(content, { mapId: "training-yard", seed: 1 });

const start = { ...state.player.pos };
step(state, [{ type: "move", dir: { x: 1, y: 0 } }], content);
for (let i = 1; i < TICKS_PER_SECOND * 3; i++) step(state, [], content);

console.log(`tick=${state.tick}`);
console.log(
  `玩家位置：(${start.x}, ${start.y}) -> (${state.player.pos.x.toFixed(2)}, ${state.player.pos.y.toFixed(2)})`,
);
console.log(
  `怪物：${state.monsters.map((m) => `${m.defId}#${m.id} hp=${m.hp}/${m.maxHp}`).join(", ")}`,
);

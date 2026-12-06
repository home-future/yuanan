import type { ContentDb } from "../../../src/content";
import type { Command, GameState } from "../../../src/sim";

/** 机器人：只读状态，返回要提交的指令。无随机，按优先级列表决定（程序设计 §7.1）。 */
export interface Bot {
  classId: string;
  /**
   * 远程职业开怪的距离（格）：起点沿"怪 -> 随机起点"的方向挪到离怪这么远，模拟玩家在射程边缘开怪。
   * 不填（近战）就用随机起点。远程机器人站桩不走位，开怪距离差 1.5 格，怪就多走到身边打 1–2 下，
   * 连打 3 只的掉血会因此分成两档。
   */
  openingRangeTiles?: number;
  decide(state: Readonly<GameState>, content: ContentDb): Command[];
}

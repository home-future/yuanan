import type { ContentDb } from "../../../src/content";
import type { Command, GameState } from "../../../src/sim";

/** 机器人：只读状态，返回要提交的指令。无随机，按优先级列表决定（程序设计 §7.1）。 */
export interface Bot {
  classId: string;
  decide(state: Readonly<GameState>, content: ContentDb): Command[];
}

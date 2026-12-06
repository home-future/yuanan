import { mistMageBot } from "./mistMage";
import { tideHunterBot } from "./tideHunter";
import { tideWardenBot } from "./tideWarden";
import type { Bot } from "./types";

/** M1 三个职业的机器人，顺序与报告里的列一致。 */
export const BOTS: readonly Bot[] = [tideWardenBot, mistMageBot, tideHunterBot];

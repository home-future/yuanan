import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildContentDb, type ContentDb, type RawContent } from "../../src/content";
import { createNewGame, step, type Command, type GameState, type SimEvent } from "../../src/sim";

const fixtureRoot = new URL("../fixtures/content/", import.meta.url);

function readKind(kind: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith(".json"))
        out[basename(name, ".json")] = JSON.parse(readFileSync(full, "utf8"));
    }
  };
  const root = fileURLToPath(new URL(`${kind}/`, fixtureRoot));
  if (existsSync(root)) walk(root);
  return out;
}

/**
 * 最小内容集（程序设计 §8 约定）：1 个职业（caster）、4 个技能（bolt、zap、ignite 给玩家，bite 给怪物）、
 * 1 个状态、1 只怪（dummy）、1 张 12×9 的地图（中间有一堵竖墙）。
 * 数值断言只在 tools/sim 里，这里的数值只为让单元测试好算。
 */
export function fixtureRaw(): RawContent {
  return {
    maps: readKind("maps"),
    monsters: readKind("monsters"),
    classes: readKind("classes"),
    skills: readKind("skills"),
    statuses: readKind("statuses"),
    traps: readKind("traps"),
    balance: readKind("balance"),
    strings: readKind("strings"),
  };
}

export function fixtureContent(): ContentDb {
  return buildContentDb(fixtureRaw());
}

/** 在最小内容集上改一点再建库，用来构造特殊技能或怪物。 */
export function contentWith(mutate: (raw: RawContent) => void): ContentDb {
  const raw = structuredClone(fixtureRaw());
  mutate(raw);
  return buildContentDb(raw);
}

export const MAP = "arena";
export const CLASS = "caster";

/** 一局新游戏：玩家 (2.5, 4.5)，怪物 dummy 在 (4.5, 4.5)，距离 2。 */
export function newGame(
  content: ContentDb,
  options: { level?: number; xp?: number; seed?: number } = {},
): GameState {
  return createNewGame(content, {
    mapId: MAP,
    classId: CLASS,
    name: "测试",
    seed: options.seed ?? 1,
    level: options.level ?? 3,
    xp: options.xp ?? 0,
  });
}

/** 推进 n 个 tick；第一个 tick 提交 commands。返回全部事件。 */
export function run(
  state: GameState,
  content: ContentDb,
  ticks: number,
  commands: Command[] = [],
): SimEvent[] {
  const events: SimEvent[] = [];
  events.push(...step(state, commands, content));
  for (let i = 1; i < ticks; i++) events.push(...step(state, [], content));
  return events;
}

export function monsterOf(state: GameState) {
  const monster = state.monsters[0];
  if (!monster) throw new Error("没有怪物");
  return monster;
}

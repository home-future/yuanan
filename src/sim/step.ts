import type { ContentDb } from "../content";
import { createRng } from "./rng";
import { commandsSystem } from "./systems/commands";
import { moveSystem } from "./systems/movement";
import type { Command, GameState, MonsterState, SimEvent } from "./types";

const PLAYER_ID = 1;

export function createNewGame(
  content: ContentDb,
  params: { mapId: string; seed: number },
): GameState {
  const map = content.getMap(params.mapId);
  let nextEntityId = PLAYER_ID + 1;

  const monsters: MonsterState[] = map.monsterSpawns.map((spawn) => {
    const def = content.getMonster(spawn.monsterId);
    return {
      id: nextEntityId++,
      defId: def.id,
      spawnId: spawn.spawnId,
      pos: { x: spawn.pos.x, y: spawn.pos.y },
      home: { x: spawn.pos.x, y: spawn.pos.y },
      facing: { x: 0, y: 1 },
      hp: def.maxHp,
      maxHp: def.maxHp,
      dead: false,
    };
  });

  return {
    tick: 0,
    rng: createRng(params.seed),
    nextEntityId,
    mapId: map.id,
    player: {
      id: PLAYER_ID,
      pos: { x: map.playerSpawn.x, y: map.playerSpawn.y },
      facing: { x: 0, y: 1 },
      hp: 100,
      maxHp: 100,
      dead: false,
      moveDir: null,
    },
    monsters,
  };
}

/**
 * 主循环入口：每次推进一个 tick（50 ms）。就地修改 state 并返回事件（程序设计 §2.4、§3.3）。
 * 时间推进由调用方控制，接口里没有 dt，也不读系统时钟。
 */
export function step(
  state: GameState,
  commands: readonly Command[],
  content: ContentDb,
): SimEvent[] {
  const events: SimEvent[] = [];
  const map = content.getMap(state.mapId);

  commandsSystem(state, commands, events); // 1. 指令
  moveSystem(state, map); // 2. 移动与碰撞
  // 3-8（施法、AI、状态、资源、死亡、刷新）在后续切片加入。

  state.tick += 1;
  return events;
}

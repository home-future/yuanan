import type { ContentDb } from "../content";
import { createNewGame, type GameState } from "../sim";
import { SaveError } from "./errors";
import { LATEST_SCHEMA_VERSION, type SaveFile } from "./schema";

/** 只取存档字段；战斗状态不存（程序设计 §5.1）。 */
export function toSaveFile(state: GameState, now: Date): SaveFile {
  return {
    schemaVersion: LATEST_SCHEMA_VERSION,
    savedAt: now.toISOString(),
    character: {
      classId: state.player.classId,
      name: state.player.name,
      level: state.player.level,
      xp: state.player.xp,
    },
  };
}

/**
 * 读档后用内容重建世界：怪物回到刷新点满血，玩家出现在出生点。
 * 存档里引用的职业已不在内容里时抛 SaveError("corrupt")，由界面提示，不崩溃。
 */
export function fromSaveFile(
  file: SaveFile,
  content: ContentDb,
  params: { mapId: string; seed: number },
): GameState {
  if (!(file.character.classId in content.classes)) {
    throw new SaveError("corrupt", `存档里的职业 "${file.character.classId}" 在当前内容里不存在`);
  }
  const { maxLevel, xpToNext } = content.balance;
  const level = Math.min(file.character.level, maxLevel);
  // 经验不超过本级所需（手改过大的值会被压回去），满级经验恒为 0
  const need = xpToNext[level - 1];
  const xp = level >= maxLevel || need === undefined ? 0 : Math.min(file.character.xp, need - 1);
  return createNewGame(content, {
    mapId: params.mapId,
    classId: file.character.classId,
    name: file.character.name,
    seed: params.seed,
    level,
    xp,
  });
}

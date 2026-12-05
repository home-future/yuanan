import { createContentDb, type ContentDb } from "./ContentDb";
import { mapSchema, monsterSchema, type MapData, type MonsterDef } from "./schema";

/** 未校验的内容：外层键是内容类别，内层键是文件名（不含扩展名）。 */
export interface RawContent {
  maps: Record<string, unknown>;
  monsters: Record<string, unknown>;
}

export type ValidationResult =
  { ok: true; db: ContentDb; errors: [] } | { ok: false; db: null; errors: string[] };

function parseKind<T>(
  kind: string,
  schema: {
    safeParse(
      v: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  },
  raw: Record<string, unknown>,
  errors: string[],
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [file, value] of Object.entries(raw)) {
    const result = schema.safeParse(value);
    if (!result.success) {
      for (const issue of result.error.issues) {
        const where = issue.path.length > 0 ? issue.path.join(".") : "(根)";
        errors.push(`${kind}/${file}.json: ${where}: ${issue.message}`);
      }
      continue;
    }
    const id = (result.data as { id: string }).id;
    if (id !== file) {
      errors.push(`${kind}/${file}.json: 文件名与 id 不一致（id 是 "${id}"）`);
      continue;
    }
    out[id] = result.data;
  }
  return out;
}

/** Schema 校验、文件名与 id 一致、引用完整性。重复 id 由调用方按文件名键保证唯一，这里再检查跨文件重复。 */
export function validateContent(raw: RawContent): ValidationResult {
  const errors: string[] = [];
  const maps = parseKind<MapData>("maps", mapSchema, raw.maps, errors);
  const monsters = parseKind<MonsterDef>("monsters", monsterSchema, raw.monsters, errors);

  for (const map of Object.values(maps)) {
    const spawnIds = new Set<string>();
    for (const spawn of map.monsterSpawns) {
      if (spawnIds.has(spawn.spawnId)) {
        errors.push(`maps/${map.id}.json: 重复的 spawnId "${spawn.spawnId}"`);
      }
      spawnIds.add(spawn.spawnId);
      if (!(spawn.monsterId in monsters)) {
        errors.push(
          `maps/${map.id}.json: 刷新点 "${spawn.spawnId}" 引用了不存在的怪物 "${spawn.monsterId}"`,
        );
      }
      if (isSolid(map, spawn.pos.x, spawn.pos.y)) {
        errors.push(`maps/${map.id}.json: 刷新点 "${spawn.spawnId}" 落在不可走格上`);
      }
    }
    if (isSolid(map, map.playerSpawn.x, map.playerSpawn.y)) {
      errors.push(`maps/${map.id}.json: playerSpawn 落在不可走格上`);
    }
  }

  if (errors.length > 0) return { ok: false, db: null, errors };
  return { ok: true, db: createContentDb(maps, monsters), errors: [] };
}

function isSolid(map: MapData, x: number, y: number): boolean {
  const row = map.tiles[Math.floor(y)];
  const cell = row?.[Math.floor(x)];
  return cell !== "."; // 越界也算不可走
}

/** 校验失败时抛出，消息里列出全部问题。 */
export function buildContentDb(raw: RawContent): ContentDb {
  const result = validateContent(raw);
  if (!result.ok) {
    throw new Error(`内容校验失败：\n${result.errors.map((e) => `  - ${e}`).join("\n")}`);
  }
  return result.db;
}

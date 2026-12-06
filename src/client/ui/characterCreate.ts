import type { ContentDb } from "../../content";
import { LATEST_SCHEMA_VERSION, NAME_MAX_LENGTH, nameLength, type SaveFile } from "../../save";
import { INVENTORY_SIZE } from "../../sim";
import { MAP_ID } from "../layout";

/**
 * 创建角色界面（CharacterCreate 场景）的数据与规则，不碰 DOM，单元测试直接测。
 * 职业列表来自内容数据：内容里有几个职业就列几个。
 */

export interface ClassOption {
  id: string;
  name: string;
}

/** 内容里已有的职业，按 id 排序，保证每次打开顺序一样。 */
export function classOptions(content: ContentDb): ClassOption[] {
  return Object.values(content.classes)
    .map((cls) => ({ id: cls.id, name: content.text(cls.nameKey) }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export type NameCheck =
  | { ok: true; name: string; length: number }
  | { ok: false; problem: "empty" | "tooLong"; length: number };

/** 去掉首尾空白后检查：不能为空，不能超过 NAME_MAX_LENGTH 个字符（按码点计，与存档 Schema 一致）。 */
export function checkName(input: string): NameCheck {
  const name = input.trim();
  const length = nameLength(name);
  if (length === 0) return { ok: false, problem: "empty", length };
  if (length > NAME_MAX_LENGTH) return { ok: false, problem: "tooLong", length };
  return { ok: true, name, length };
}

/** 名字不合法时的提示文字；合法时为 null。 */
export function nameHint(content: ContentDb, check: NameCheck): string | null {
  if (check.ok) return null;
  return content
    .text(`ui.create.name.${check.problem}`)
    .replace("{max}", String(NAME_MAX_LENGTH))
    .replace("{length}", String(check.length));
}

/** 新角色的存档。确认创建后才生成并写入；在那之前旧档不动。 */
export function newCharacterSave(
  content: ContentDb,
  params: { classId: string; name: string; level: number },
  now: Date,
): SaveFile {
  const check = checkName(params.name);
  if (!check.ok) throw new Error(`名字不合法：${check.problem}`);
  // getClass 对未知职业抛错，不会写出读不回来的存档
  const cls = content.getClass(params.classId);
  return {
    schemaVersion: LATEST_SCHEMA_VERSION,
    savedAt: now.toISOString(),
    character: { classId: cls.id, name: check.name, level: params.level, xp: 0, equipment: {} },
    inventory: { gold: 0, slots: Array.from({ length: INVENTORY_SIZE }, () => null) },
    quests: { active: [], completed: [] },
    // 位置和随机数状态在进入世界后的第一次存档时写入；读档时 null 表示出生点、新种子
    world: { mapId: MAP_ID, pos: null, flags: [], rngState: null },
  };
}

/** 启动页上\"继续\"按钮的文字：名字、职业、等级。存档里的职业已不在内容里时只显示名字和等级。 */
export function existingCharacterLabel(content: ContentDb, save: SaveFile): string {
  const { classId, name, level } = save.character;
  const cls = content.classes[classId];
  const className = cls ? content.text(cls.nameKey) : classId;
  return content
    .text("ui.create.continue")
    .replace("{name}", name)
    .replace("{class}", className)
    .replace("{level}", String(level));
}

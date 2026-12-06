import { z } from "zod";
import { createContentDb, type ContentDb } from "./ContentDb";
import {
  QUALITIES,
  SLOTS,
  balanceSchema,
  classSchema,
  itemSchema,
  mapSchema,
  monsterSchema,
  skillSchema,
  statusSchema,
  trapSchema,
  type Balance,
  type ClassDef,
  type ItemDef,
  type MapData,
  type MonsterDef,
  type SkillDef,
  type StatusDef,
  type TrapDef,
} from "./schema";
import { convertTiledMap } from "./tiled";

/**
 * 未校验的内容：外层键是内容类别，内层键是文件名（不含扩展名）。
 * maps 里放 Tiled 导出的 JSON，balance 只有 "global"，strings 只有 "zh-CN"。
 */
export interface RawContent {
  maps: Record<string, unknown>;
  monsters: Record<string, unknown>;
  classes: Record<string, unknown>;
  skills: Record<string, unknown>;
  statuses: Record<string, unknown>;
  traps: Record<string, unknown>;
  items: Record<string, unknown>;
  balance: Record<string, unknown>;
  strings: Record<string, unknown>;
}

export type ValidationResult =
  { ok: true; db: ContentDb; errors: [] } | { ok: false; db: null; errors: string[] };

interface Parser<T> {
  safeParse(
    v: unknown,
  ):
    | { success: true; data: T }
    | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
}

function parseKind<T extends { id: string }>(
  kind: string,
  schema: Parser<T>,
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
    if (result.data.id !== file) {
      errors.push(`${kind}/${file}.json: 文件名与 id 不一致（id 是 "${result.data.id}"）`);
      continue;
    }
    out[result.data.id] = result.data;
  }
  return out;
}

function parseMaps(raw: Record<string, unknown>, errors: string[]): Record<string, MapData> {
  const converted: Record<string, unknown> = {};
  for (const [file, value] of Object.entries(raw)) {
    const result = convertTiledMap(file, value);
    if (!result.ok) {
      for (const e of result.errors) errors.push(`maps/${file}.json: ${e}`);
      continue;
    }
    converted[file] = result.map;
  }
  return parseKind<MapData>("maps", mapSchema, converted, errors);
}

function isSolid(map: MapData, x: number, y: number): boolean {
  const cell = map.tiles[Math.floor(y)]?.[Math.floor(x)];
  return cell !== "."; // 越界也算不可走
}

/** 从出生点出发，四邻域洪水填充能走到哪些格。 */
function reachableTiles(map: MapData): Set<string> {
  const seen = new Set<string>();
  const start = [Math.floor(map.playerSpawn.x), Math.floor(map.playerSpawn.y)] as const;
  const queue: (readonly [number, number])[] = [start];
  seen.add(`${start[0]},${start[1]}`);
  while (queue.length > 0) {
    const [x, y] = queue.shift() as readonly [number, number];
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      const key = `${nx},${ny}`;
      if (seen.has(key) || isSolid(map, nx, ny)) continue;
      seen.add(key);
      queue.push([nx, ny]);
    }
  }
  return seen;
}

function checkMaps(
  maps: Record<string, MapData>,
  monsters: Record<string, MonsterDef>,
  errors: string[],
): void {
  for (const map of Object.values(maps)) {
    const spawnIds = new Set<string>();
    if (isSolid(map, map.playerSpawn.x, map.playerSpawn.y)) {
      errors.push(`maps/${map.id}.json: playerSpawn 落在不可走格上`);
    }
    const reachable = reachableTiles(map);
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
      } else if (!reachable.has(`${Math.floor(spawn.pos.x)},${Math.floor(spawn.pos.y)}`)) {
        errors.push(`maps/${map.id}.json: 刷新点 "${spawn.spawnId}" 从玩家出生点走不到`);
      }
    }
  }
}

function checkSkills(
  skills: Record<string, SkillDef>,
  statuses: Record<string, StatusDef>,
  traps: Record<string, TrapDef>,
  strings: Record<string, string>,
  errors: string[],
): void {
  for (const skill of Object.values(skills)) {
    const where = `skills/${skill.id}.json`;
    if (!(skill.nameKey in strings)) errors.push(`${where}: 文字键 "${skill.nameKey}" 不存在`);
    for (const effect of skill.effects) {
      if (effect.kind === "applyStatus" && !(effect.statusId in statuses)) {
        errors.push(`${where}: 引用了不存在的状态 "${effect.statusId}"`);
      }
      if (effect.kind === "taunt" && skill.target !== "enemy") {
        errors.push(`${where}: 嘲讽效果只能用在 target 为 "enemy" 的技能上`);
      }
      if (effect.kind === "placeTrap" && !(effect.trapId in traps)) {
        errors.push(`${where}: 引用了不存在的陷阱 "${effect.trapId}"`);
      }
      // 瞬移和放陷阱都以施法者自己为中心结算
      if ((effect.kind === "blink" || effect.kind === "placeTrap") && skill.target !== "self") {
        errors.push(`${where}: ${effect.kind} 效果只能用在 target 为 "self" 的技能上`);
      }
    }
    if (skill.target === "enemy" && skill.range <= 0) {
      errors.push(`${where}: 对敌技能的 range 必须大于 0`);
    }
    if (skill.passive) {
      if (skill.target !== "self") errors.push(`${where}: 被动技能的 target 必须是 "self"`);
      if (skill.castTicks !== 0) errors.push(`${where}: 被动技能的 castTicks 必须是 0`);
      if (skill.cost !== null) errors.push(`${where}: 被动技能不能有消耗`);
      // 受击触发时只允许不会再造成伤害的效果，避免受击 → 伤害 → 受击的循环
      for (const effect of skill.effects) {
        if (effect.kind !== "gainResource" && effect.kind !== "mitigation") {
          errors.push(
            `${where}: 被动技能只能有 gainResource 或 mitigation 效果（有 ${effect.kind}）`,
          );
        }
      }
    }
  }
}

function checkTraps(
  traps: Record<string, TrapDef>,
  statuses: Record<string, StatusDef>,
  strings: Record<string, string>,
  errors: string[],
): void {
  for (const trap of Object.values(traps)) {
    const where = `traps/${trap.id}.json`;
    if (!(trap.nameKey in strings)) errors.push(`${where}: 文字键 "${trap.nameKey}" 不存在`);
    for (const effect of trap.effects) {
      if (effect.kind === "applyStatus" && !(effect.statusId in statuses)) {
        errors.push(`${where}: 引用了不存在的状态 "${effect.statusId}"`);
      }
    }
  }
}

/** 技能消耗、获得的资源要和职业资源一致。 */
function checkResourceKinds(where: string, skill: SkillDef, kind: string, errors: string[]): void {
  if (skill.cost && skill.cost.kind !== kind) {
    errors.push(`${where}: 技能 "${skill.id}" 消耗 ${skill.cost.kind}，职业资源是 ${kind}`);
  }
  if (skill.gain && skill.gain.kind !== kind) {
    errors.push(`${where}: 技能 "${skill.id}" 获得 ${skill.gain.kind}，职业资源是 ${kind}`);
  }
  for (const effect of skill.effects) {
    if (effect.kind === "gainResource" && effect.resource !== kind) {
      errors.push(`${where}: 技能 "${skill.id}" 获得 ${effect.resource}，职业资源是 ${kind}`);
    }
  }
}

function checkClasses(
  classes: Record<string, ClassDef>,
  skills: Record<string, SkillDef>,
  strings: Record<string, string>,
  errors: string[],
): void {
  for (const cls of Object.values(classes)) {
    const where = `classes/${cls.id}.json`;
    if (!(cls.nameKey in strings)) errors.push(`${where}: 文字键 "${cls.nameKey}" 不存在`);
    const seen = new Set<string>();
    for (const entry of cls.skills) {
      const skill = skills[entry.skillId];
      if (!skill) {
        errors.push(`${where}: 引用了不存在的技能 "${entry.skillId}"`);
        continue;
      }
      if (seen.has(entry.skillId)) errors.push(`${where}: 技能 "${entry.skillId}" 重复`);
      seen.add(entry.skillId);
      if (skill.passive) {
        errors.push(`${where}: 被动技能 "${skill.id}" 不能放进 skills，应写在 passive`);
      }
      checkResourceKinds(where, skill, cls.resource.kind, errors);
    }
    if (!cls.skills.some((s) => s.unlockLevel === 1)) {
      errors.push(`${where}: 没有 1 级可用的技能（基础攻击）`);
    }
    if (cls.passive) {
      const passive = skills[cls.passive.skillId];
      if (!passive) {
        errors.push(`${where}: 被动引用了不存在的技能 "${cls.passive.skillId}"`);
      } else if (!passive.passive) {
        errors.push(`${where}: 被动 "${passive.id}" 不是被动技能（缺少 passive 字段）`);
      } else {
        if (seen.has(passive.id)) errors.push(`${where}: 技能 "${passive.id}" 重复`);
        checkResourceKinds(where, passive, cls.resource.kind, errors);
      }
    }
  }
}

function checkMonsters(
  monsters: Record<string, MonsterDef>,
  skills: Record<string, SkillDef>,
  strings: Record<string, string>,
  errors: string[],
): void {
  for (const monster of Object.values(monsters)) {
    const where = `monsters/${monster.id}.json`;
    if (!(monster.nameKey in strings)) errors.push(`${where}: 文字键 "${monster.nameKey}" 不存在`);
    for (const entry of monster.skills) {
      const skill = skills[entry.skillId];
      if (!skill) {
        errors.push(`${where}: 引用了不存在的技能 "${entry.skillId}"`);
      } else if (skill.cost !== null) {
        errors.push(`${where}: 技能 "${skill.id}" 有资源消耗，怪物没有资源`);
      } else if (skill.passive) {
        errors.push(`${where}: 技能 "${skill.id}" 是被动技能，怪物不能使用`);
      }
    }
  }
}

const STAT_KEYS = ["maxHp", "power", "armor", "resist"] as const;

/**
 * 装备：文字键存在；品质越高属性越高（每项不低于低一档已有的品质，合计严格更高）。
 * 部位与品质是否齐全见 checkItemCoverage。
 */
function checkItems(
  items: Record<string, ItemDef>,
  strings: Record<string, string>,
  errors: string[],
): void {
  for (const item of Object.values(items)) {
    const where = `items/${item.id}.json`;
    if (!(item.nameKey in strings)) errors.push(`${where}: 文字键 "${item.nameKey}" 不存在`);
    let lower: { quality: string; total: number; stats: Record<string, number> } | null = null;
    for (const quality of QUALITIES) {
      const bonus = item.qualities[quality];
      if (!bonus) continue;
      const stats: Record<string, number> = {};
      let total = 0;
      for (const key of STAT_KEYS) {
        stats[key] = bonus[key] ?? 0;
        total += stats[key];
      }
      if (total <= 0) errors.push(`${where}: 品质 ${quality} 没有任何属性加成`);
      if (lower) {
        for (const key of STAT_KEYS) {
          if ((stats[key] ?? 0) < (lower.stats[key] ?? 0)) {
            errors.push(`${where}: 品质 ${quality} 的 ${key} 低于 ${lower.quality}`);
          }
        }
        if (total <= lower.total) {
          errors.push(`${where}: 品质 ${quality} 的属性合计不高于 ${lower.quality}`);
        }
      }
      lower = { quality, total, stats };
    }
  }
}

/**
 * GDD §6 的装备覆盖：5 个部位 × 3 个品质，每一格至少有一件装备定义提供。
 * 不放进 validateContent，这样测试用的最小内容集不必凑齐 15 格；pnpm content:check 把它当错误。
 */
export function checkItemCoverage(content: Pick<ContentDb, "items">): string[] {
  const errors: string[] = [];
  for (const slot of SLOTS) {
    for (const quality of QUALITIES) {
      const found = Object.values(content.items).some(
        (item) => item.slot === slot && item.qualities[quality] !== undefined,
      );
      if (!found) errors.push(`items: 部位 ${slot} 没有 ${quality} 品质的装备`);
    }
  }
  return errors;
}

/** Schema 校验、文件名与 id 一致、引用完整性、地图可达性。 */
export function validateContent(raw: RawContent): ValidationResult {
  const errors: string[] = [];
  const maps = parseMaps(raw.maps, errors);
  const monsters = parseKind<MonsterDef>("monsters", monsterSchema, raw.monsters, errors);
  const classes = parseKind<ClassDef>("classes", classSchema, raw.classes, errors);
  const skills = parseKind<SkillDef>("skills", skillSchema, raw.skills, errors);
  const statuses = parseKind<StatusDef>("statuses", statusSchema, raw.statuses, errors);
  const traps = parseKind<TrapDef>("traps", trapSchema, raw.traps, errors);
  const items = parseKind<ItemDef>("items", itemSchema, raw.items, errors);
  const balances = parseKind<Balance>("balance", balanceSchema, raw.balance, errors);

  const stringsRaw = raw.strings["zh-CN"];
  const stringsParsed = z.record(z.string(), z.string()).safeParse(stringsRaw);
  let strings: Record<string, string> = {};
  if (stringsParsed.success) strings = stringsParsed.data;
  else errors.push("strings/zh-CN.json: 缺失或不是 { 键: 文字 } 形式");

  const balance = balances["global"];
  if (!balance) {
    errors.push("balance/global.json: 缺失");
  } else if (balance.xpToNext.length !== balance.maxLevel - 1) {
    errors.push(
      `balance/global.json: xpToNext 应有 ${balance.maxLevel - 1} 项（maxLevel - 1），实际 ${balance.xpToNext.length}`,
    );
  }

  checkMaps(maps, monsters, errors);
  checkSkills(skills, statuses, traps, strings, errors);
  checkTraps(traps, statuses, strings, errors);
  checkClasses(classes, skills, strings, errors);
  checkMonsters(monsters, skills, strings, errors);
  checkItems(items, strings, errors);

  if (errors.length > 0 || !balance) return { ok: false, db: null, errors };
  return {
    ok: true,
    db: createContentDb({
      maps,
      monsters,
      classes,
      skills,
      statuses,
      traps,
      items,
      balance,
      strings,
    }),
    errors: [],
  };
}

/** 校验失败时抛出，消息里列出全部问题。 */
export function buildContentDb(raw: RawContent): ContentDb {
  const result = validateContent(raw);
  if (!result.ok) {
    throw new Error(`内容校验失败：\n${result.errors.map((e) => `  - ${e}`).join("\n")}`);
  }
  return result.db;
}

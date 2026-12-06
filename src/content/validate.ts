import { z } from "zod";
import { createContentDb, type ContentDb } from "./ContentDb";
import { safeZoneRespawnPoint } from "./safeZones";
import {
  QUALITIES,
  SLOTS,
  balanceSchema,
  classSchema,
  itemSchema,
  lootTableSchema,
  mapSchema,
  monsterSchema,
  npcSchema,
  questSchema,
  skillSchema,
  statusSchema,
  trapSchema,
  type Balance,
  type ClassDef,
  type ItemDef,
  type LootTableDef,
  type MapData,
  type MonsterDef,
  type NpcDef,
  type QuestDef,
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
  /** 掉落表（content/loot/）。 */
  loot: Record<string, unknown>;
  /** NPC（content/npcs/，M1-14）。 */
  npcs: Record<string, unknown>;
  /** 任务（content/quests/<任务线>/，M1-15）。 */
  quests: Record<string, unknown>;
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
  npcs: Record<string, NpcDef>,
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
    // 安全区（M1-22）：玩家在这里复活，复活点要可走且从出生点走得到
    map.safeZones.forEach((zone, i) => {
      const point = safeZoneRespawnPoint(map, zone);
      if (!point) {
        errors.push(`maps/${map.id}.json: 第 ${i + 1} 个安全区里没有可走格，无法复活`);
      } else if (!reachable.has(`${Math.floor(point.x)},${Math.floor(point.y)}`)) {
        errors.push(`maps/${map.id}.json: 第 ${i + 1} 个安全区的复活点从玩家出生点走不到`);
      }
    });
    // NPC 位置 -> NPC（程序设计 §4.2 第 3 条）；同一张地图上每个 NPC 只放一次
    const placed = new Set<string>();
    for (const placement of map.npcPlacements) {
      if (!(placement.npcId in npcs)) {
        errors.push(`maps/${map.id}.json: NPC 位置引用了不存在的 NPC "${placement.npcId}"`);
      }
      if (placed.has(placement.npcId)) {
        errors.push(`maps/${map.id}.json: NPC "${placement.npcId}" 放了不止一次`);
      }
      placed.add(placement.npcId);
    }
  }
}

/** NPC：名字、头衔和每段对话、每个选项的文字键都在字符串表里。对话结构由 Schema 检查。 */
function checkNpcs(
  npcs: Record<string, NpcDef>,
  strings: Record<string, string>,
  errors: string[],
): void {
  for (const npc of Object.values(npcs)) {
    const where = `npcs/${npc.id}.json`;
    const keys = [npc.nameKey, npc.titleKey];
    for (const node of npc.dialogue) {
      keys.push(node.textKey);
      for (const choice of node.choices) keys.push(choice.textKey);
    }
    for (const key of keys) {
      if (!(key in strings)) errors.push(`${where}: 文字键 "${key}" 不存在`);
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
  loot: Record<string, LootTableDef>,
  strings: Record<string, string>,
  errors: string[],
): void {
  for (const monster of Object.values(monsters)) {
    const where = `monsters/${monster.id}.json`;
    if (!(monster.nameKey in strings)) errors.push(`${where}: 文字键 "${monster.nameKey}" 不存在`);
    if (!(monster.lootTableId in loot)) {
      errors.push(`${where}: 引用了不存在的掉落表 "${monster.lootTableId}"`);
    }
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

/** 掉落表 → 物品：物品存在且有这个品质；有掉落概率时至少要有一项可抽。 */
function checkLoot(
  loot: Record<string, LootTableDef>,
  items: Record<string, ItemDef>,
  errors: string[],
): void {
  for (const table of Object.values(loot)) {
    const where = `loot/${table.id}.json`;
    if (table.dropChance > 0 && table.entries.length === 0) {
      errors.push(`${where}: dropChance 大于 0 但 entries 为空`);
    }
    for (const entry of table.entries) {
      const item = items[entry.itemId];
      if (!item) errors.push(`${where}: 引用了不存在的物品 "${entry.itemId}"`);
      else if (!item.qualities[entry.quality]) {
        errors.push(`${where}: 物品 "${entry.itemId}" 没有 ${entry.quality} 品质`);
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

/**
 * GDD §6 的怪物名册（M1-08）：至少 3 种普通怪、2 种精英怪；会重生的怪（非首领）在某张地图上有刷新点；
 * 精英怪的最大生命和威力都高于等级不高于它的每种普通怪；每种精英怪至少有一个读条技能（castTicks > 0），可被打断。
 * 等级 1–10 由 Schema 保证。与 checkItemCoverage 一样只给 pnpm content:check 用，最小内容集不必凑齐。
 */
export function checkMonsterRoster(
  content: Pick<ContentDb, "monsters" | "maps" | "skills">,
): string[] {
  const errors: string[] = [];
  const monsters = Object.values(content.monsters);
  const normals = monsters.filter((m) => m.tier === "normal");
  const elites = monsters.filter((m) => m.tier === "elite");
  if (normals.length < 3) errors.push(`monsters: 普通怪只有 ${normals.length} 种，应至少 3 种`);
  if (elites.length < 2) errors.push(`monsters: 精英怪只有 ${elites.length} 种，应至少 2 种`);
  const spawned = new Set(
    Object.values(content.maps).flatMap((map) => map.monsterSpawns.map((s) => s.monsterId)),
  );
  for (const monster of monsters) {
    if (monster.tier !== "boss" && !spawned.has(monster.id)) {
      errors.push(`monsters/${monster.id}.json: 没有任何地图的刷新点引用它`);
    }
  }
  for (const elite of elites) {
    const where = `monsters/${elite.id}.json`;
    for (const normal of normals.filter((n) => n.level <= elite.level)) {
      if (elite.stats.maxHp <= normal.stats.maxHp || elite.stats.power <= normal.stats.power) {
        errors.push(
          `${where}: 精英怪的 maxHp 和 power 应高于 ${elite.level} 级及以下的普通怪 "${normal.id}"`,
        );
      }
    }
    const casts = elite.skills.some((s) => (content.skills[s.skillId]?.castTicks ?? 0) > 0);
    if (!casts) errors.push(`${where}: 精英怪至少要有一个读条技能（castTicks > 0）`);
  }
  return errors;
}

/** GDD §6 / M1-14 要求的 NPC 数量。 */
export const NPC_COUNT = 8;

/**
 * GDD §6 的 NPC 名册（M1-14）：8 个 NPC，每个都在某张地图上有位置。
 * 与 checkMonsterRoster 一样只给 pnpm content:check 用，最小内容集不必凑齐。
 */
export function checkNpcRoster(content: Pick<ContentDb, "npcs" | "maps">): string[] {
  const errors: string[] = [];
  const npcs = Object.values(content.npcs);
  if (npcs.length !== NPC_COUNT) {
    errors.push(`npcs: 有 ${npcs.length} 个 NPC，GDD 要求 ${NPC_COUNT} 个`);
  }
  const placed = new Set(
    Object.values(content.maps).flatMap((map) => map.npcPlacements.map((p) => p.npcId)),
  );
  for (const npc of npcs) {
    if (!placed.has(npc.id)) errors.push(`npcs/${npc.id}.json: 没有任何地图的 NPC 位置引用它`);
  }
  return errors;
}

/** GDD §5、§6 的 M1 数量约束（程序设计 §4.2 第 4 条，M1-27 起是错误）。 */
export const GDD_COUNTS = {
  classes: 3,
  /** 每职业在这些等级各解锁一个主动技能（1 级的基础攻击不算在内）。 */
  activeUnlockLevels: [2, 4, 6, 8],
  monsters: { normal: 3, elite: 2, boss: 1 },
  quests: 12,
  questLines: 3,
  questTypes: ["kill", "collect", "escort", "talk"],
  npcs: NPC_COUNT,
} as const;

/**
 * 内容完整度（程序设计 §4.2 第 4 条）：3 个职业；每职业 4 个主动加 1 个被动，主动在 2、4、6、8 级解锁；
 * 6 种怪（3 普通、2 精英、1 首领）；12 个任务、3 条任务线、四种类型都出现；8 个 NPC；装备 5 个部位 × 3 个品质。
 * 只给 pnpm content:check 用（最小内容集不必凑齐），返回的每一条都是错误。
 */
export function checkContentCompleteness(
  content: Pick<ContentDb, "classes" | "monsters" | "quests" | "npcs" | "items">,
): string[] {
  const errors: string[] = [];
  const classes = Object.values(content.classes);
  if (classes.length !== GDD_COUNTS.classes) {
    errors.push(`classes: 有 ${classes.length} 个职业，GDD 要求 ${GDD_COUNTS.classes} 个`);
  }
  const wantLevels = GDD_COUNTS.activeUnlockLevels.join("、");
  for (const cls of classes) {
    const where = `classes/${cls.id}.json`;
    const actives = cls.skills.filter((s) => s.unlockLevel > 1);
    const levels = actives.map((s) => s.unlockLevel).sort((a, b) => a - b);
    if (levels.join("、") !== wantLevels) {
      errors.push(
        `${where}: 主动技能（1 级基础攻击之外）的解锁等级是 [${levels.join("、")}]，GDD 要求 ${GDD_COUNTS.activeUnlockLevels.length} 个，分别在 ${wantLevels} 级`,
      );
    }
    // 被动技能不能进技能栏、passive 必须指向带 passive 字段的技能，这两条由 validateContent 的 checkClasses 保证
    if (!cls.passive) errors.push(`${where}: 没有被动技能，GDD 要求 1 个`);
  }

  const monsters = Object.values(content.monsters);
  for (const tier of ["normal", "elite", "boss"] as const) {
    const n = monsters.filter((m) => m.tier === tier).length;
    const want = GDD_COUNTS.monsters[tier];
    if (n !== want) errors.push(`monsters: ${tier} 怪有 ${n} 种，GDD 要求 ${want} 种`);
  }

  const quests = Object.values(content.quests);
  if (quests.length !== GDD_COUNTS.quests) {
    errors.push(`quests: 有 ${quests.length} 个任务，GDD 要求 ${GDD_COUNTS.quests} 个`);
  }
  const lines = new Set(quests.map((q) => q.line));
  if (lines.size !== GDD_COUNTS.questLines) {
    errors.push(
      `quests: 有 ${lines.size} 条任务线（${[...lines].sort().join("、")}），GDD 要求 ${GDD_COUNTS.questLines} 条`,
    );
  }
  const types = new Set<string>(quests.map((q) => q.type));
  for (const type of GDD_COUNTS.questTypes) {
    if (!types.has(type)) errors.push(`quests: 没有 ${type} 类任务，GDD 要求四种类型都出现`);
  }

  const npcs = Object.keys(content.npcs).length;
  if (npcs !== GDD_COUNTS.npcs) {
    errors.push(`npcs: 有 ${npcs} 个 NPC，GDD 要求 ${GDD_COUNTS.npcs} 个`);
  }

  errors.push(...checkItemCoverage(content));
  return errors;
}

/**
 * 任务 → NPC、怪物、物品、前置任务（程序设计 §4.2 第 3 条），以及文字键。
 * 前置链无环、交付 NPC 在地图上等可达性检查（§4.2 第 5 条）在 checkQuestReachability。
 */
function checkQuests(
  quests: Record<string, QuestDef>,
  maps: Record<string, MapData>,
  npcs: Record<string, NpcDef>,
  monsters: Record<string, MonsterDef>,
  items: Record<string, ItemDef>,
  strings: Record<string, string>,
  errors: string[],
): void {
  for (const quest of Object.values(quests)) {
    const where = `quests/${quest.id}.json`;
    const keys = [
      quest.nameKey,
      quest.dialogueKeys.offer,
      quest.dialogueKeys.progress,
      quest.dialogueKeys.complete,
    ];
    for (const key of keys) {
      if (!(key in strings)) errors.push(`${where}: 文字键 "${key}" 不存在`);
    }
    for (const npcId of [quest.giverNpcId, quest.turnInNpcId]) {
      if (!(npcId in npcs)) errors.push(`${where}: 引用了不存在的 NPC "${npcId}"`);
    }
    for (const id of quest.requiresQuestIds) {
      if (!(id in quests)) errors.push(`${where}: 前置任务 "${id}" 不存在`);
    }
    for (const objective of quest.objectives) {
      if (objective.kind === "kill" && !(objective.monsterId in monsters)) {
        errors.push(`${where}: 击杀目标引用了不存在的怪物 "${objective.monsterId}"`);
      }
      if (objective.kind === "collect" && !(objective.itemId in items)) {
        errors.push(`${where}: 收集目标引用了不存在的物品 "${objective.itemId}"`);
      }
      if (objective.kind === "talk") {
        const npc = npcs[objective.npcId];
        if (!npc) errors.push(`${where}: 对话目标引用了不存在的 NPC "${objective.npcId}"`);
        else if (!npc.dialogue.some((n) => n.choices.some((c) => c.id === objective.choiceId))) {
          errors.push(
            `${where}: 对话目标的选项 "${objective.choiceId}" 不在 NPC "${objective.npcId}" 的对话里`,
          );
        }
      }
      if (objective.kind === "escort") {
        if (!(objective.npcId in npcs)) {
          errors.push(`${where}: 护送目标引用了不存在的 NPC "${objective.npcId}"`);
          continue;
        }
        // 目的地要在护送 NPC 所在的地图上、落在可走的格子里
        const home = Object.values(maps).find((m) =>
          m.npcPlacements.some((p) => p.npcId === objective.npcId),
        );
        const { x, y } = objective.destination;
        if (!home) {
          errors.push(`${where}: 护送的 NPC "${objective.npcId}" 不在任何地图上`);
        } else if (home.tiles[Math.floor(y)]?.[Math.floor(x)] !== ".") {
          errors.push(`${where}: 护送目的地 (${x}, ${y}) 在地图 ${home.id} 上不可走`);
        }
      }
    }
    for (const itemId of quest.rewards.itemIds) {
      if (!(itemId in items)) errors.push(`${where}: 奖励引用了不存在的物品 "${itemId}"`);
    }
  }
}

/**
 * 任务可达性（程序设计 §4.2 第 5 条，M1-17）：
 * - 前置链无环（每个环只报一次）；
 * - 交付 NPC 在某张地图上有位置；发布人和对话目标的 NPC 也要在地图上，否则任务接不到或做不完；
 * - 击杀目标的怪物在某张地图上有刷新点；
 * - 收集物品有来源：地图上某个刷新点的怪物的掉落表里有它，或者某张地图上有它的采集点。
 * 引用了不存在的 NPC、怪物、物品时由 checkQuests 报错，这里跳过，不重复报。
 */
function checkQuestReachability(
  quests: Record<string, QuestDef>,
  maps: Record<string, MapData>,
  npcs: Record<string, NpcDef>,
  monsters: Record<string, MonsterDef>,
  loot: Record<string, LootTableDef>,
  errors: string[],
): void {
  const mapList = Object.values(maps);
  const placedNpcs = new Set(mapList.flatMap((m) => m.npcPlacements.map((p) => p.npcId)));
  const spawnedMonsters = new Set(mapList.flatMap((m) => m.monsterSpawns.map((s) => s.monsterId)));
  const itemSources = new Set(mapList.flatMap((m) => m.gatherPoints.map((g) => g.itemId)));
  for (const monsterId of spawnedMonsters) {
    const table = loot[monsters[monsterId]?.lootTableId ?? ""];
    for (const entry of table?.entries ?? []) itemSources.add(entry.itemId);
  }

  // 前置链：三色深度优先，遇到灰色节点就是环
  const color = new Map<string, "gray" | "black">();
  const reported = new Set<string>();
  const visit = (id: string, path: string[]): void => {
    const quest = quests[id];
    if (!quest || color.get(id) === "black") return;
    if (color.get(id) === "gray") {
      const cycle = [...path.slice(path.indexOf(id)), id];
      const key = [...new Set(cycle)].sort().join(",");
      if (!reported.has(key)) {
        reported.add(key);
        errors.push(`quests/${id}.json: 前置任务成环（箭头指向前置任务）：${cycle.join(" → ")}`);
      }
      return;
    }
    color.set(id, "gray");
    for (const next of quest.requiresQuestIds) visit(next, [...path, id]);
    color.set(id, "black");
  };
  for (const id of Object.keys(quests).sort()) visit(id, []);

  for (const quest of Object.values(quests)) {
    const where = `quests/${quest.id}.json`;
    const needNpc = (npcId: string, role: string): void => {
      if (npcId in npcs && !placedNpcs.has(npcId)) {
        errors.push(`${where}: ${role} "${npcId}" 不在任何地图上`);
      }
    };
    needNpc(quest.turnInNpcId, "交付 NPC");
    needNpc(quest.giverNpcId, "发布 NPC");
    for (const objective of quest.objectives) {
      if (objective.kind === "talk") needNpc(objective.npcId, "对话目标 NPC");
      if (
        objective.kind === "kill" &&
        objective.monsterId in monsters &&
        !spawnedMonsters.has(objective.monsterId)
      ) {
        errors.push(`${where}: 击杀目标 "${objective.monsterId}" 在地图上没有刷新点`);
      }
      if (objective.kind === "collect" && !itemSources.has(objective.itemId)) {
        errors.push(
          `${where}: 收集物品 "${objective.itemId}" 没有来源（地图上的怪物不掉它，也没有它的采集点）`,
        );
      }
    }
  }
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
  const loot = parseKind<LootTableDef>("loot", lootTableSchema, raw.loot, errors);
  const npcs = parseKind<NpcDef>("npcs", npcSchema, raw.npcs, errors);
  const quests = parseKind<QuestDef>("quests", questSchema, raw.quests, errors);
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

  checkMaps(maps, monsters, npcs, errors);
  checkSkills(skills, statuses, traps, strings, errors);
  checkTraps(traps, statuses, strings, errors);
  checkClasses(classes, skills, strings, errors);
  checkMonsters(monsters, skills, loot, strings, errors);
  checkItems(items, strings, errors);
  checkLoot(loot, items, errors);
  checkNpcs(npcs, strings, errors);
  checkQuests(quests, maps, npcs, monsters, items, strings, errors);
  checkQuestReachability(quests, maps, npcs, monsters, loot, errors);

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
      loot,
      npcs,
      quests,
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

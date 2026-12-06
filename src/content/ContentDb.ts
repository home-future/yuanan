import type {
  Balance,
  ClassDef,
  ItemDef,
  LootTableDef,
  MapData,
  MonsterDef,
  NpcDef,
  QuestDef,
  SkillDef,
  StatusDef,
  TrapDef,
} from "./schema";

/** 校验后的内存内容库，只读，按 id 查询。 */
export interface ContentDb {
  readonly maps: Readonly<Record<string, MapData>>;
  readonly monsters: Readonly<Record<string, MonsterDef>>;
  readonly classes: Readonly<Record<string, ClassDef>>;
  readonly skills: Readonly<Record<string, SkillDef>>;
  readonly statuses: Readonly<Record<string, StatusDef>>;
  readonly traps: Readonly<Record<string, TrapDef>>;
  readonly items: Readonly<Record<string, ItemDef>>;
  readonly loot: Readonly<Record<string, LootTableDef>>;
  readonly npcs: Readonly<Record<string, NpcDef>>;
  readonly quests: Readonly<Record<string, QuestDef>>;
  readonly balance: Balance;
  readonly strings: Readonly<Record<string, string>>;
  getMap(id: string): MapData;
  getMonster(id: string): MonsterDef;
  getClass(id: string): ClassDef;
  getSkill(id: string): SkillDef;
  getStatus(id: string): StatusDef;
  getTrap(id: string): TrapDef;
  getItem(id: string): ItemDef;
  getLootTable(id: string): LootTableDef;
  getNpc(id: string): NpcDef;
  getQuest(id: string): QuestDef;
  /** 取界面文字；键不存在时返回键本身，不抛错（界面不该因为缺字白屏）。 */
  text(key: string): string;
}

export interface ContentTables {
  maps: Record<string, MapData>;
  monsters: Record<string, MonsterDef>;
  classes: Record<string, ClassDef>;
  skills: Record<string, SkillDef>;
  statuses: Record<string, StatusDef>;
  traps: Record<string, TrapDef>;
  items: Record<string, ItemDef>;
  loot: Record<string, LootTableDef>;
  npcs: Record<string, NpcDef>;
  quests: Record<string, QuestDef>;
  balance: Balance;
  strings: Record<string, string>;
}

function lookup<T>(table: Readonly<Record<string, T>>, kind: string, id: string): T {
  const found = table[id];
  if (!found) throw new Error(`未知${kind} id：${id}`);
  return found;
}

export function createContentDb(tables: ContentTables): ContentDb {
  return {
    ...tables,
    getMap: (id) => lookup(tables.maps, "地图", id),
    getMonster: (id) => lookup(tables.monsters, "怪物", id),
    getClass: (id) => lookup(tables.classes, "职业", id),
    getSkill: (id) => lookup(tables.skills, "技能", id),
    getStatus: (id) => lookup(tables.statuses, "状态", id),
    getTrap: (id) => lookup(tables.traps, "陷阱", id),
    getItem: (id) => lookup(tables.items, "物品", id),
    getLootTable: (id) => lookup(tables.loot, "掉落表", id),
    getNpc: (id) => lookup(tables.npcs, "NPC", id),
    getQuest: (id) => lookup(tables.quests, "任务", id),
    text: (key) => tables.strings[key] ?? key,
  };
}

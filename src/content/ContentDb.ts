import type { MapData, MonsterDef } from "./schema";

/** 校验后的内存内容库，只读，按 id 查询。 */
export interface ContentDb {
  readonly maps: Readonly<Record<string, MapData>>;
  readonly monsters: Readonly<Record<string, MonsterDef>>;
  getMap(id: string): MapData;
  getMonster(id: string): MonsterDef;
}

export function createContentDb(
  maps: Record<string, MapData>,
  monsters: Record<string, MonsterDef>,
): ContentDb {
  return {
    maps,
    monsters,
    getMap(id) {
      const map = maps[id];
      if (!map) throw new Error(`未知地图 id：${id}`);
      return map;
    },
    getMonster(id) {
      const monster = monsters[id];
      if (!monster) throw new Error(`未知怪物 id：${id}`);
      return monster;
    },
  };
}

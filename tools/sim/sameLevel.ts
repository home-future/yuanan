/**
 * "同级普通怪"（GDD §7、程序设计 §7.2）。M1 只有 3 种普通怪（等级见 content/monsters），
 * 1–10 级里大多数等级没有恰好同级的普通怪。模拟按下面的规则给每个等级准备一只：
 * - 有该等级的普通怪：直接用内容里的定义；
 * - 没有：取等级最接近的普通怪（一样近取低的）为模板，属性按 params.json 的
 *   sameLevelNormal.perLevel 每差一级加减，技能、射程、速度与模板相同。
 * 这些合成的定义只在模拟里用，不进游戏。模拟打怪时把所有怪的 xpReward 置 0，
 * 免得连打途中升级回血。
 */
import {
  createContentDb,
  type ContentDb,
  type MonsterDef,
  type StatBlock,
} from "../../src/content";

export interface SameLevelParams {
  perLevel: StatBlock;
}

export function sameLevelMonsterId(level: number): string {
  return `sim-normal-${level}`;
}

export function normalMonsters(content: ContentDb): MonsterDef[] {
  return Object.values(content.monsters)
    .filter((m) => m.tier === "normal")
    .sort((a, b) => a.level - b.level || a.id.localeCompare(b.id));
}

/** level 级的同级普通怪：真实定义或按模板外推。 */
export function sameLevelMonster(
  content: ContentDb,
  params: SameLevelParams,
  level: number,
): MonsterDef {
  const normals = normalMonsters(content);
  const exact = normals.find((m) => m.level === level);
  if (exact) return exact;
  const template = [...normals].sort(
    (a, b) => Math.abs(a.level - level) - Math.abs(b.level - level) || a.level - b.level,
  )[0];
  if (!template) throw new Error("内容里没有普通怪");
  const d = level - template.level;
  const grow = (key: keyof StatBlock): number =>
    Math.max(key === "maxHp" ? 1 : 0, Math.round(template.stats[key] + params.perLevel[key] * d));
  return {
    ...template,
    id: sameLevelMonsterId(level),
    level,
    stats: {
      maxHp: grow("maxHp"),
      power: grow("power"),
      armor: grow("armor"),
      resist: grow("resist"),
    },
  };
}

/** 打怪模拟用的内容库：加上合成的同级普通怪，所有怪的 xpReward 置 0。 */
export function fightContent(
  content: ContentDb,
  params: SameLevelParams,
  levels: readonly number[],
): ContentDb {
  const monsters: Record<string, MonsterDef> = {};
  for (const m of Object.values(content.monsters)) monsters[m.id] = { ...m, xpReward: 0 };
  for (const level of levels) {
    const m = sameLevelMonster(content, params, level);
    monsters[m.id] = { ...m, xpReward: 0 };
  }
  return createContentDb({ ...content, monsters });
}

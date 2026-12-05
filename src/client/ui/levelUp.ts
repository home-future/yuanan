import type { ContentDb } from "../../content";
import type { SimEvent } from "../../sim";

/** 升级提示：标题（升到几级）、新学会的技能（没有时 detail 为 null），以及要在技能栏上高亮的技能。 */
export interface LevelUpNotice {
  level: number;
  title: string;
  detail: string | null;
  skillIds: string[];
}

/**
 * 把一批事件里的 levelUp 合成一条提示。一次拿到大量经验可能连升几级，
 * 这时标题写最后到达的等级，技能列出这几级解锁的全部技能。没有 levelUp 时返回 null。纯函数，可单测。
 */
export function levelUpNotice(
  content: ContentDb,
  events: readonly SimEvent[],
): LevelUpNotice | null {
  const ups = events.filter(
    (e): e is Extract<SimEvent, { type: "levelUp" }> => e.type === "levelUp",
  );
  const last = ups[ups.length - 1];
  if (!last) return null;
  const skillIds = ups.flatMap((e) => e.unlockedSkills);
  const names = skillIds.map((id) => content.text(content.getSkill(id).nameKey));
  return {
    level: last.level,
    title: content.text("ui.levelUp").replace("{level}", String(last.level)),
    detail:
      names.length > 0
        ? content.text("ui.levelUp.learned").replace("{skills}", names.join("、"))
        : null,
    skillIds,
  };
}

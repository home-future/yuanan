import type { ContentDb, Effect, SkillDef } from "../../content";
import { getCombatant, isPlayer, statsOf } from "../combatants";
import { addThreat } from "../threat";
import type { Combatant, ContentId, EntityId, GameState, MonsterState, SimEvent } from "../types";

type School = "physical" | "frost" | "fire";

/**
 * 一次伤害（程序设计 §3.4 的 4.2 第 4 步）：
 * raw = base + powerCoef * 攻击者 power；按防御方的 armor（物理）或 resist（法术）减伤，
 * 取整，最低 1；扣血；怪物受伤则加仇恨、不在战斗就进入 fight；hp 到 0 标记 dead，死亡由 deaths 统一处理。
 */
export function dealDamage(
  state: GameState,
  content: ContentDb,
  params: {
    sourceId: EntityId;
    target: Combatant;
    school: School;
    base: number;
    powerCoef: number;
    threatMult?: number | undefined;
    skillId: ContentId | null;
  },
  events: SimEvent[],
): void {
  const { target } = params;
  if (target.dead) return;
  const source = getCombatant(state, params.sourceId);
  const power = source ? statsOf(state, content, source).power : 0;
  const raw = params.base + params.powerCoef * power;

  const defense = statsOf(state, content, target);
  const physical = params.school === "physical";
  const value = physical ? defense.armor : defense.resist;
  const k = physical ? content.balance.armorK : content.balance.resistK;
  const reduction = value / (value + k);
  const amount = Math.max(1, Math.round(raw * (1 - reduction)));

  target.hp = Math.max(0, target.hp - amount);
  events.push({
    type: "damage",
    sourceId: params.sourceId,
    targetId: target.id,
    amount,
    skillId: params.skillId,
  });

  if (!isPlayer(state, target)) {
    const monster = target as MonsterState;
    addThreat(monster, params.sourceId, amount * (params.threatMult ?? 1));
    if (monster.ai === "idle") monster.ai = "fight";
  }
  if (target.hp <= 0) target.dead = true;
}

/** 按顺序解释技能的效果清单（程序设计 §3.4 的 4.2 第 4 步）。 */
export function applyEffects(
  state: GameState,
  content: ContentDb,
  caster: Combatant,
  target: Combatant,
  skill: SkillDef,
  events: SimEvent[],
): void {
  for (const effect of skill.effects) applyEffect(state, content, caster, target, skill, effect, events);
}

function applyEffect(
  state: GameState,
  content: ContentDb,
  caster: Combatant,
  target: Combatant,
  skill: SkillDef,
  effect: Effect,
  events: SimEvent[],
): void {
  switch (effect.kind) {
    case "damage":
      dealDamage(
        state,
        content,
        {
          sourceId: caster.id,
          target,
          school: effect.school,
          base: effect.base,
          powerCoef: effect.powerCoef,
          threatMult: effect.threatMult,
          skillId: skill.id,
        },
        events,
      );
      break;

    case "applyStatus": {
      if (target.dead) break;
      const def = content.getStatus(effect.statusId);
      const expiresAt = state.tick + effect.durationTicks;
      // 同一来源同一状态：刷新持续时间，不叠层（M1）
      const existing = target.statuses.find(
        (s) => s.defId === def.id && s.sourceId === caster.id,
      );
      if (existing) {
        existing.expiresAt = expiresAt;
      } else {
        target.statuses.push({
          defId: def.id,
          sourceId: caster.id,
          appliedAt: state.tick,
          expiresAt,
          stacks: 1,
          nextTickAt: state.tick + def.tickTicks,
        });
      }
      // 上状态也算攻击：怪物从 idle 进入战斗并记仇恨
      if (!isPlayer(state, target)) {
        const monster = target as MonsterState;
        addThreat(monster, caster.id, 0);
        if (monster.ai === "idle") monster.ai = "fight";
      }
      break;
    }

    case "interrupt": {
      const cast = target.cast;
      if (!cast || target.dead) break;
      const interrupted = content.getSkill(cast.skillId);
      target.cast = null;
      const until = state.tick + interrupted.interruptLockoutTicks;
      target.cooldowns[cast.skillId] = Math.max(target.cooldowns[cast.skillId] ?? 0, until);
      events.push({
        type: "castInterrupted",
        entityId: target.id,
        skillId: cast.skillId,
        reason: "interrupted",
      });
      break;
    }
  }
}

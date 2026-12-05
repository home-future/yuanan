import type { ContentDb, SkillDef } from "../../content";
import { allCombatants, getCombatant, isHostile, isPlayerSide } from "../combatants";
import { distance, lineClear } from "../geometry";
import type {
  CastInterruptReason,
  Combatant,
  ContentId,
  EntityId,
  GameState,
  MonsterState,
  RejectReason,
  SimEvent,
} from "../types";
import { applyEffects } from "./effects";
import { gainResource } from "./resources";

/** 技能是否对这名施法者可用（已解锁 / 在怪物技能表里）。 */
function skillAvailable(
  state: GameState,
  content: ContentDb,
  caster: Combatant,
): (skillId: ContentId) => "ok" | "unknown" | "locked" {
  return (skillId) => {
    if (!(skillId in content.skills)) return "unknown";
    if (isPlayerSide(state, caster)) {
      const entry = content.getClass(caster.classId).skills.find((s) => s.skillId === skillId);
      if (!entry) return "unknown";
      return caster.level >= entry.unlockLevel ? "ok" : "locked";
    }
    const monster = caster as MonsterState;
    const known = content.getMonster(monster.defId).skills.some((s) => s.skillId === skillId);
    return known ? "ok" : "unknown";
  };
}

/**
 * 程序设计 §3.4 的 4.1：使用请求的校验。按顺序检查，第一个失败的原因被返回；全部通过返回 null。
 * 玩家指令和怪物 AI 走同一条路径，保证冷却规则一致。
 */
export function checkUseSkill(
  state: GameState,
  content: ContentDb,
  caster: Combatant,
  skillId: ContentId,
  targetId: EntityId | null,
): RejectReason | null {
  // 1. 施法者存活，且当前没有施法中
  if (caster.dead) return "dead";
  if (caster.cast) return "casting";

  // 2. 技能已解锁
  const availability = skillAvailable(state, content, caster)(skillId);
  if (availability === "unknown") return "invalid";
  if (availability === "locked") return "notUnlocked";
  const skill = content.getSkill(skillId);
  if (skill.passive) return "invalid";

  // 3. 技能自身冷却已过
  if (state.tick < (caster.cooldowns[skillId] ?? 0)) return "onCooldown";

  // 4. 公共冷却
  if (skill.triggersGcd && state.tick < caster.gcdUntil) return "onGcd";

  // 5. 资源足够
  if (skill.cost) {
    const resource = caster.resource;
    if (!resource || resource.kind !== skill.cost.kind || resource.value < skill.cost.amount) {
      return "noResource";
    }
  }

  // 6. 目标合法且在射程内，视线无阻挡。对自身的技能忽略选中的目标
  if (skill.target === "self") return null;
  const target = targetId === null ? undefined : getCombatant(state, targetId);
  if (!target || target.dead || !isHostile(state, caster, target)) return "noTarget";
  if (!targetReachable(state, content, caster, target, skill)) return "outOfRange";
  return null;
}

function targetReachable(
  state: GameState,
  content: ContentDb,
  caster: Combatant,
  target: Combatant,
  skill: SkillDef,
): boolean {
  if (distance(caster.pos, target.pos) > skill.range) return false;
  return lineClear(content.getMap(state.mapId), caster.pos, target.pos);
}

/** 4.1 第 7 步：通过校验后开始使用。调用方必须先用 checkUseSkill 校验。 */
export function beginSkill(
  state: GameState,
  content: ContentDb,
  caster: Combatant,
  skillId: ContentId,
  chosenTargetId: EntityId | null,
  events: SimEvent[],
): void {
  const skill = content.getSkill(skillId);
  if (skill.triggersGcd) caster.gcdUntil = state.tick + content.balance.gcdTicks;
  const targetId = skill.target === "self" ? caster.id : chosenTargetId;

  if (skill.castTicks === 0) {
    resolveSkill(state, content, caster, skillId, targetId, events);
    return;
  }
  // 资源在施法完成时扣除
  caster.cast = {
    skillId,
    targetId,
    startedAt: state.tick,
    endsAt: state.tick + skill.castTicks,
  };
  events.push({ type: "castStart", entityId: caster.id, skillId });
}

/** 4.2：结算，一次性、确定性。 */
export function resolveSkill(
  state: GameState,
  content: ContentDb,
  caster: Combatant,
  skillId: ContentId,
  targetId: EntityId | null,
  events: SimEvent[],
): void {
  const skill = content.getSkill(skillId);
  const wasCasting = caster.cast !== null;
  caster.cast = null;

  // 1. 再次检查目标仍存活且在射程内；没有目标、目标已死或出了射程都算施法失败，不扣资源，也不触发 2 秒打断冷却
  const target = targetId === null ? null : getCombatant(state, targetId);
  if (!target || target.dead || !targetReachable(state, content, caster, target, skill)) {
    events.push({ type: "castInterrupted", entityId: caster.id, skillId, reason: "targetLost" });
    return;
  }

  // 2. 扣除资源，应用 gain（例如潮卫的攻击生成怒意）
  if (skill.cost && caster.resource) {
    caster.resource.value = Math.max(0, caster.resource.value - skill.cost.amount);
  }
  if (skill.gain) gainResource(caster, skill.gain.kind, skill.gain.amount);

  // 3. 技能冷却
  if (skill.cooldownTicks > 0) caster.cooldowns[skillId] = state.tick + skill.cooldownTicks;

  if (wasCasting) events.push({ type: "castComplete", entityId: caster.id, skillId });

  // 4-6. 效果；受伤的怪进入战斗、目标死亡的标记都在 effects 里完成
  applyEffects(state, content, caster, target, skill, events);
}

/** 4.3：被移动打断。该技能进入 interruptLockoutTicks 冷却。 */
function interruptByMove(
  state: GameState,
  content: ContentDb,
  caster: Combatant,
  events: SimEvent[],
): void {
  const cast = caster.cast;
  if (!cast) return;
  const skill = content.getSkill(cast.skillId);
  caster.cast = null;
  const until = state.tick + skill.interruptLockoutTicks;
  caster.cooldowns[cast.skillId] = Math.max(caster.cooldowns[cast.skillId] ?? 0, until);
  events.push({
    type: "castInterrupted",
    entityId: caster.id,
    skillId: cast.skillId,
    reason: "moved",
  });
}

/** 主动取消：不触发冷却。 */
export function cancelCast(caster: Combatant, events: SimEvent[]): void {
  const cast = caster.cast;
  if (!cast) return;
  caster.cast = null;
  const reason: CastInterruptReason = "cancelled";
  events.push({ type: "castInterrupted", entityId: caster.id, skillId: cast.skillId, reason });
}

/**
 * step 第 3 步：对本 tick 移动过的施法者判定中断；推进施法条；到点则结算。
 * 移动判定先于完成判定：完成那个 tick 还在移动，也算被打断。
 */
export function castingSystem(
  state: GameState,
  content: ContentDb,
  movedIds: readonly EntityId[],
  events: SimEvent[],
): void {
  for (const caster of allCombatants(state)) {
    const cast = caster.cast;
    if (!cast) continue;
    if (caster.dead) {
      caster.cast = null;
      continue;
    }
    const skill = content.getSkill(cast.skillId);
    if (movedIds.includes(caster.id) && !skill.movableWhileCasting) {
      interruptByMove(state, content, caster, events);
      continue;
    }
    if (state.tick >= cast.endsAt) {
      resolveSkill(state, content, caster, cast.skillId, cast.targetId, events);
    }
  }
}

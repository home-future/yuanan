import type { ContentDb, Effect, SkillDef, TrapDef } from "../../content";
import { getCombatant, isMonster, isPlayerSide, statsOf } from "../combatants";
import { addThreat, currentTargetId, raiseThreatAboveTop } from "../threat";
import type {
  Combatant,
  ContentId,
  EntityId,
  GameState,
  MonsterState,
  PlayerState,
  SimEvent,
  Vec2,
} from "../types";
import { blink } from "./movement";
import { gainResource } from "./resources";

type School = "physical" | "frost" | "fire";

/**
 * 一次伤害（程序设计 §3.4 的 4.2 第 4 步）：
 * raw = base + powerCoef * 攻击者 power；按防御方的 armor（物理）或 resist（法术）减伤，
 * 再按防御方生效中的减伤（mitigation）降低，取整，最低 1；扣血；怪物受伤则加仇恨、不在战斗就进入 fight；
 * 玩家受伤则触发受击获得资源与受击被动；hp 到 0 标记 dead，死亡由 deaths 统一处理。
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
  const mitigation = mitigationPercent(state, target) / 100;
  const amount = Math.max(1, Math.round(raw * (1 - reduction) * (1 - mitigation)));

  target.hp = Math.max(0, target.hp - amount);
  events.push({
    type: "damage",
    sourceId: params.sourceId,
    targetId: target.id,
    amount,
    skillId: params.skillId,
  });

  if (isMonster(state, target)) {
    const monster = target as MonsterState;
    addThreat(monster, params.sourceId, amount * (params.threatMult ?? 1));
    if (monster.ai === "idle") monster.ai = "fight";
  }
  if (target.hp <= 0) target.dead = true;
  else if (isPlayerSide(state, target)) onDamageTaken(state, content, target, events);
}

/** 生效中的减伤百分比：取最大的一个，不叠加。到期的由 status 系统移除，这里也按 tick 过滤。 */
export function mitigationPercent(state: GameState, c: Combatant): number {
  let best = 0;
  for (const m of c.mitigations) {
    if (state.tick < m.expiresAt && m.percent > best) best = m.percent;
  }
  return Math.min(100, best);
}

/** 玩家受到一次伤害后：职业的受击资源（潮卫的怒意），以及已解锁的受击被动。 */
function onDamageTaken(
  state: GameState,
  content: ContentDb,
  player: PlayerState,
  events: SimEvent[],
): void {
  const cls = content.getClass(player.classId);
  const onHit = cls.resource.gainOnDamageTaken ?? 0;
  if (onHit > 0) gainResource(player, cls.resource.kind, onHit);

  const passive = cls.passive;
  if (!passive || player.level < passive.unlockLevel) return;
  const skill = content.getSkill(passive.skillId);
  if (skill.passive?.trigger !== "damageTaken") return;
  if (state.tick < (player.cooldowns[skill.id] ?? 0)) return;
  if (skill.cooldownTicks > 0) player.cooldowns[skill.id] = state.tick + skill.cooldownTicks;
  // content:check 保证被动只有 gainResource / mitigation，不会再造成伤害
  applyEffects(state, content, player, player, skill, events);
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
  for (const effect of skill.effects)
    applyEffect(state, content, caster, target, skill.id, effect, events);
}

/** 陷阱被触发：以放陷阱的人为来源，对触发者结算陷阱的效果。伤害事件带放陷阱的技能 id。 */
export function applyTrapEffects(
  state: GameState,
  content: ContentDb,
  owner: Combatant,
  target: Combatant,
  skillId: ContentId,
  trap: TrapDef,
  events: SimEvent[],
): void {
  for (const effect of trap.effects)
    applyEffect(state, content, owner, target, skillId, effect, events);
}

/** 后跃的方向：背离当前目标；没有活着的目标（或与目标重合）时沿朝向的反方向。 */
function awayFromTarget(state: GameState, caster: Combatant): Vec2 {
  const targetId = isPlayerSide(state, caster)
    ? caster.targetId
    : currentTargetId(state, caster as MonsterState);
  const target = targetId === null ? undefined : getCombatant(state, targetId);
  if (target && !target.dead && target.id !== caster.id) {
    const dir = { x: caster.pos.x - target.pos.x, y: caster.pos.y - target.pos.y };
    if (Math.hypot(dir.x, dir.y) > 1e-6) return dir;
  }
  return { x: -caster.facing.x, y: -caster.facing.y };
}

function applyEffect(
  state: GameState,
  content: ContentDb,
  caster: Combatant,
  target: Combatant,
  skillId: ContentId,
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
          skillId,
        },
        events,
      );
      break;

    case "applyStatus": {
      if (target.dead) break;
      const def = content.getStatus(effect.statusId);
      const expiresAt = state.tick + effect.durationTicks;
      // 同一来源同一状态：刷新持续时间，不叠层（M1）
      const existing = target.statuses.find((s) => s.defId === def.id && s.sourceId === caster.id);
      if (existing) {
        existing.expiresAt = expiresAt;
      } else {
        target.statuses.push({
          defId: def.id,
          sourceId: caster.id,
          appliedAt: state.tick,
          expiresAt,
          stacks: 1,
          nextTickAt: def.kind === "dot" ? state.tick + def.tickTicks : null,
        });
      }
      // 上状态也算攻击：怪物从 idle 进入战斗并记仇恨
      if (isMonster(state, target)) {
        const monster = target as MonsterState;
        addThreat(monster, caster.id, 0);
        if (monster.ai === "idle") monster.ai = "fight";
      }
      break;
    }

    case "taunt": {
      if (target.dead || !isMonster(state, target)) break;
      const monster = target as MonsterState;
      if (monster.ai === "leash") break; // 回归中的怪不吃嘲讽
      monster.forcedTargetId = caster.id;
      monster.forcedTargetUntil = state.tick + effect.holdTicks;
      raiseThreatAboveTop(monster, caster.id);
      if (monster.ai === "idle") monster.ai = "fight";
      break;
    }

    case "gainResource":
      gainResource(caster, effect.resource, effect.amount);
      break;

    case "mitigation": {
      if (caster.dead) break;
      const expiresAt = state.tick + effect.durationTicks;
      // 同一技能再次生效：刷新持续时间与百分比
      const existing = caster.mitigations.find((m) => m.skillId === skillId);
      if (existing) {
        existing.expiresAt = expiresAt;
        existing.percent = effect.percent;
      } else {
        caster.mitigations.push({ skillId, percent: effect.percent, expiresAt });
      }
      break;
    }

    case "blink": {
      if (caster.dead) break;
      if (effect.direction === "awayFromTarget") {
        const dir = awayFromTarget(state, caster);
        blink(state, content, caster, dir, effect.distance);
        // 向后跳：落地后仍面朝原来的目标方向
        const len = Math.hypot(dir.x, dir.y);
        if (len > 0) caster.facing = { x: -dir.x / len, y: -dir.y / len };
      } else {
        blink(state, content, caster, caster.facing, effect.distance);
      }
      break;
    }

    case "placeTrap": {
      if (caster.dead) break;
      const def = content.getTrap(effect.trapId);
      // 同一施法者的同种陷阱最多 maxActive 个，超出时移除最早放下的
      const mine = state.groundObjects.filter(
        (o) => o.kind === "trap" && o.ownerId === caster.id && o.trapId === def.id,
      );
      const excess = mine.length + 1 - def.maxActive;
      if (excess > 0) {
        const drop = new Set(mine.slice(0, excess).map((o) => o.id));
        state.groundObjects = state.groundObjects.filter((o) => !drop.has(o.id));
      }
      state.groundObjects.push({
        kind: "trap",
        id: state.nextEntityId++,
        trapId: def.id,
        skillId,
        ownerId: caster.id,
        pos: { x: caster.pos.x, y: caster.pos.y },
        placedAt: state.tick,
        expiresAt: state.tick + def.durationTicks,
      });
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

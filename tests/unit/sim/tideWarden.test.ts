import { describe, expect, it } from "vitest";
import { buildContentDb, type ContentDb } from "../../../src/content";
import {
  createNewGame,
  currentTargetId,
  step,
  type Command,
  type GameState,
} from "../../../src/sim";
import { checkUseSkill } from "../../../src/sim/systems/casting";
import { dealDamage } from "../../../src/sim/systems/effects";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { addThreat, topThreat } from "../../../src/sim/threat";
import { addAlly, run } from "../helpers";

/**
 * 潮卫（M1-03）：怒意、坚守、嘲讽，用真实内容数据验证。
 * 数值写在断言里的都直接从内容读，改平衡数值不会让这些测试失效。
 */
const content: ContentDb = buildContentDb(
  loadContentFromFs(new URL("../../../content/", import.meta.url)),
);
const MAP = "landing-beach";
const CLASS = "tide-warden";

function newWarden(level: number, seed = 1): GameState {
  return createNewGame(content, { mapId: MAP, classId: CLASS, name: "潮卫", seed, level });
}

function monster(state: GameState) {
  const m = state.monsters[0];
  if (!m) throw new Error("没有怪物");
  return m;
}

/** 把潮卫放到怪物正左边 1.2 格（近战射程内，不与怪物碰撞盒重叠）。 */
function besideMonster(state: GameState): void {
  const m = monster(state);
  state.player.pos = { x: m.pos.x - 1.2, y: m.pos.y };
  state.player.targetId = m.id;
}

/** 让怪物在测试期间不出手，只看潮卫自己的怒意变化。 */
function pacify(state: GameState): void {
  const m = monster(state);
  for (const s of content.getMonster(m.defId).skills) m.cooldowns[s.skillId] = 1_000_000;
}

function rage(state: GameState): number {
  const r = state.player.resource;
  if (!r || r.kind !== "rage") throw new Error("潮卫的资源应是怒意");
  return r.value;
}

/** 一次怪物普攻打在潮卫身上（走 dealDamage，和规则层的路径一样）。 */
function hitWarden(state: GameState, base = 10): number {
  const events: Parameters<typeof dealDamage>[3] = [];
  dealDamage(
    state,
    content,
    {
      sourceId: monster(state).id,
      target: state.player,
      school: "physical",
      base,
      powerCoef: 0,
      skillId: "tide-claw",
    },
    events,
  );
  const e = events.find((x) => x.type === "damage");
  return e && e.type === "damage" ? e.amount : 0;
}

describe("潮卫: 内容", () => {
  it("1 个基础攻击、4 个主动技能（2、4、6、8 级解锁）、1 个被动", () => {
    const cls = content.getClass(CLASS);
    expect(cls.resource.kind).toBe("rage");
    expect(cls.skills.map((s) => s.unlockLevel)).toEqual([1, 2, 4, 6, 8]);
    expect(cls.skills.map((s) => s.skillId)).toEqual([
      "tide-strike",
      "shield-bash",
      "taunt",
      "breaking-wave",
      "hold-fast",
    ]);
    for (const s of cls.skills) expect(content.getSkill(s.skillId).passive).toBeUndefined();
    expect(cls.passive).toBeDefined();
    expect(content.getSkill(cls.passive?.skillId ?? "").passive).toEqual({
      trigger: "damageTaken",
    });
  });

  it("被动不能主动使用", () => {
    const state = newWarden(10);
    const passive = content.getClass(CLASS).passive?.skillId ?? "";
    expect(checkUseSkill(state, content, state.player, passive, null)).toBe("invalid");
  });
});

describe("潮卫: 怒意", () => {
  it("新角色怒意从 0 开始，不随时间恢复", () => {
    const state = newWarden(4);
    expect(rage(state)).toBe(0);
    run(state, content, 100);
    expect(rage(state)).toBe(0);
  });

  it("攻击增加怒意：基础攻击结算时获得 gain", () => {
    const state = newWarden(4);
    besideMonster(state);
    pacify(state);
    const gain = content.getSkill("tide-strike").gain?.amount ?? 0;
    expect(gain).toBeGreaterThan(0);
    const events = step(state, [{ type: "useSkill", skillId: "tide-strike" }], content);
    expect(events.some((e) => e.type === "damage" && e.skillId === "tide-strike")).toBe(true);
    expect(rage(state)).toBe(gain);
  });

  it("受击增加怒意：职业受击怒意 + 已解锁的被动（被动有内置冷却）", () => {
    const cls = content.getClass(CLASS);
    const onHit = cls.resource.gainOnDamageTaken ?? 0;
    const passive = content.getSkill(cls.passive?.skillId ?? "");
    const passiveGain = passive.effects.find((e) => e.kind === "gainResource");
    const extra = passiveGain?.kind === "gainResource" ? passiveGain.amount : 0;
    expect(onHit).toBeGreaterThan(0);
    expect(extra).toBeGreaterThan(0);
    expect(passive.cooldownTicks).toBeGreaterThan(0);

    const state = newWarden(4);
    expect(hitWarden(state)).toBeGreaterThan(0);
    expect(rage(state)).toBe(onHit + extra);
    // 同一 tick 再挨一下：被动在冷却中，只有职业受击怒意
    hitWarden(state);
    expect(rage(state)).toBe(onHit * 2 + extra);
    // 冷却过后被动再次触发
    state.tick += passive.cooldownTicks;
    hitWarden(state);
    expect(rage(state)).toBe(onHit * 3 + extra * 2);
  });

  it("被动未解锁时只有职业受击怒意", () => {
    const passive = content.getClass(CLASS).passive;
    if (!passive || passive.unlockLevel <= 1) return; // 1 级就解锁时无法构造未解锁
    const state = newWarden(passive.unlockLevel - 1);
    hitWarden(state);
    expect(rage(state)).toBe(content.getClass(CLASS).resource.gainOnDamageTaken);
  });

  it("攻击和受击获得的怒意都不超过上限", () => {
    const state = newWarden(4);
    const r = state.player.resource;
    if (!r) throw new Error("没有资源");
    besideMonster(state);
    pacify(state);
    r.value = r.max - 1;
    step(state, [{ type: "useSkill", skillId: "tide-strike" }], content);
    expect(r.value).toBe(r.max);
    hitWarden(state);
    expect(r.value).toBe(r.max);
  });

  it("怒意不足时盾击被拒并返回 noResource，不扣资源", () => {
    const state = newWarden(4);
    besideMonster(state);
    pacify(state);
    const events = step(state, [{ type: "useSkill", skillId: "shield-bash" }], content);
    expect(events).toContainEqual({
      type: "commandRejected",
      reason: "noResource",
      skillId: "shield-bash",
    });
    expect(rage(state)).toBe(0);
  });

  it("盾击消耗怒意并打断怪物施法", () => {
    const state = newWarden(4);
    besideMonster(state);
    const m = monster(state);
    pacify(state);
    state.player.resource = { kind: "rage", value: 50, max: 100 };
    m.ai = "fight";
    m.cast = { skillId: "brine-spit", targetId: state.player.id, startedAt: 0, endsAt: 30 };
    const events = step(state, [{ type: "useSkill", skillId: "shield-bash" }], content);
    expect(rage(state)).toBe(50 - (content.getSkill("shield-bash").cost?.amount ?? 0));
    expect(events).toContainEqual({
      type: "castInterrupted",
      entityId: m.id,
      skillId: "brine-spit",
      reason: "interrupted",
    });
  });
});

describe("潮卫: 坚守（mitigation）", () => {
  const holdFast = content.getSkill("hold-fast");
  const effect = holdFast.effects.find((e) => e.kind === "mitigation");
  if (!effect || effect.kind !== "mitigation") throw new Error("坚守应有 mitigation 效果");

  it("对自身使用，不需要目标", () => {
    const state = newWarden(8);
    state.player.targetId = null;
    const events = step(state, [{ type: "useSkill", skillId: "hold-fast" }], content);
    expect(events.filter((e) => e.type === "commandRejected")).toEqual([]);
    expect(state.player.mitigations).toEqual([
      { skillId: "hold-fast", percent: effect.percent, expiresAt: effect.durationTicks },
    ]);
  });

  it("8 级前未解锁", () => {
    const state = newWarden(7);
    const events = step(state, [{ type: "useSkill", skillId: "hold-fast" }], content);
    expect(events).toContainEqual({
      type: "commandRejected",
      reason: "notUnlocked",
      skillId: "hold-fast",
    });
  });

  it("生效期间受到的伤害按配置比例降低，到期后恢复", () => {
    const base = 100;
    const plain = newWarden(8);
    const unmitigated = hitWarden(plain, base);

    const state = newWarden(8);
    step(state, [{ type: "useSkill", skillId: "hold-fast" }], content);
    const mitigated = hitWarden(state, base);
    // 规则层对未取整的伤害一次取整，这里从已取整的值推算，允许差 1
    const expected = Math.max(1, Math.round(unmitigated * (1 - effect.percent / 100)));
    expect(Math.abs(mitigated - expected)).toBeLessThanOrEqual(1);
    expect(mitigated).toBeLessThan(unmitigated);

    // 持续 durationTicks：tick 0 到 durationTicks - 1 减伤，之后恢复，到期的实例被移除
    run(state, content, effect.durationTicks - 2);
    expect(state.tick).toBe(effect.durationTicks - 1);
    expect(hitWarden(state, base)).toBe(mitigated);
    run(state, content, 1);
    expect(hitWarden(state, base)).toBe(unmitigated);
    run(state, content, 1);
    expect(state.player.mitigations).toEqual([]);
  });
});

describe("潮卫: 嘲讽", () => {
  const taunt = content.getSkill("taunt");
  const effect = taunt.effects.find((e) => e.kind === "taunt");
  const hold = effect?.kind === "taunt" ? effect.holdTicks : 0;

  it("嘲讽持续 60 tick（GDD §7：3 秒）", () => {
    expect(hold).toBe(60);
  });

  it("嘲讽使目标怪在 60 tick 内强制攻击潮卫，到期后按仇恨表选目标（第二个战斗者）", () => {
    const state = newWarden(4);
    besideMonster(state);
    const m = monster(state);
    // 第二个战斗者：怪物另一侧的雾术师盟友，仇恨远高于潮卫
    const ally = addAlly(state, content, {
      pos: { x: m.pos.x + 1.2, y: m.pos.y },
      classId: "mist-mage",
    });
    m.ai = "fight";
    addThreat(m, state.player.id, 10);
    addThreat(m, ally.id, 1000);
    expect(currentTargetId(state, m)).toBe(ally.id);

    const t0 = state.tick;
    step(state, [{ type: "useSkill", skillId: "taunt" }], content);
    expect(m.forcedTargetId).toBe(state.player.id);
    expect(m.forcedTargetUntil).toBe(t0 + hold);
    expect(m.threat[0]).toEqual({ sourceId: state.player.id, value: 1001 });

    const hits = { warden: 0, ally: 0 };
    const count = (events: ReturnType<typeof step>) => {
      for (const e of events) {
        if (e.type !== "damage" || e.sourceId !== m.id) continue;
        if (e.targetId === state.player.id) hits.warden++;
        if (e.targetId === ally.id) hits.ally++;
      }
    };
    while (state.tick < t0 + hold) {
      expect(currentTargetId(state, m)).toBe(state.player.id);
      // 嘲讽期间盟友的仇恨再次反超，也不改变目标
      if (state.tick === t0 + 30) addThreat(m, ally.id, 5000);
      count(step(state, [], content));
      expect(m.ai).not.toBe("leash");
    }
    expect(hits.warden).toBeGreaterThan(0);
    expect(hits.ally).toBe(0);

    // 到期：目标回到仇恨最高者（盟友），怪物改打盟友
    expect(state.tick).toBe(t0 + hold);
    expect(topThreat(m)).toBe(ally.id);
    expect(currentTargetId(state, m)).toBe(ally.id);
    hits.warden = 0;
    count(run(state, content, 60));
    expect(hits.ally).toBeGreaterThan(0);
    expect(hits.warden).toBe(0);
  });

  it("嘲讽把潮卫的仇恨抬到当前最高值以上", () => {
    const state = newWarden(4);
    besideMonster(state);
    const m = monster(state);
    m.ai = "fight";
    m.threat = [
      { sourceId: 99, value: 500 },
      { sourceId: state.player.id, value: 10 },
    ];
    step(state, [{ type: "useSkill", skillId: "taunt" }], content);
    expect(m.threat[0]).toEqual({ sourceId: state.player.id, value: 501 });
  });

  it("从远处嘲讽会把未进入战斗的怪拉过来", () => {
    const state = newWarden(4);
    const m = monster(state);
    const start = { ...m.pos };
    state.player.targetId = m.id;
    expect(m.ai).toBe("idle");
    step(state, [{ type: "useSkill", skillId: "taunt" }], content);
    run(state, content, 20);
    expect(m.pos).not.toEqual(start);
  });
});

describe("潮卫: 技能的 threatMult", () => {
  /** 潮卫带伤害、threatMult 大于 1 的技能（从内容读，至少要有一个）。 */
  const threatSkills = Object.values(content.skills).flatMap((skill) => {
    const unlocked = content.getClass(CLASS).skills.some((s) => s.skillId === skill.id);
    return unlocked
      ? skill.effects.flatMap((e) =>
          e.kind === "damage" && (e.threatMult ?? 1) > 1 ? [{ skill, effect: e }] : [],
        )
      : [];
  });

  it("潮卫有 threatMult 大于 1 的伤害技能", () => {
    expect(threatSkills.length).toBeGreaterThan(0);
  });

  for (const { skill, effect } of threatSkills) {
    it(`${skill.id}（threatMult ${effect.threatMult}）：同等伤害下，仇恨高于无倍率的伤害`, () => {
      const state = newWarden(4);
      const m = monster(state);
      // 同职业同等级的盟友：属性相同，同样的参数打出同样的伤害
      const ally = addAlly(state, content, { pos: { x: m.pos.x + 1.2, y: m.pos.y } });
      const hit = (sourceId: number, threatMult: number | undefined): number => {
        const events: Parameters<typeof dealDamage>[3] = [];
        dealDamage(
          state,
          content,
          {
            sourceId,
            target: m,
            school: effect.school,
            base: effect.base,
            powerCoef: effect.powerCoef,
            threatMult,
            skillId: skill.id,
          },
          events,
        );
        const e = events.find((x) => x.type === "damage");
        return e?.type === "damage" ? e.amount : 0;
      };
      const wardenDamage = hit(state.player.id, effect.threatMult);
      const allyDamage = hit(ally.id, undefined);
      expect(wardenDamage).toBeGreaterThan(0);
      expect(wardenDamage).toBe(allyDamage);

      const threatOf = (id: number) => m.threat.find((t) => t.sourceId === id)?.value ?? 0;
      expect(threatOf(state.player.id)).toBeCloseTo(wardenDamage * (effect.threatMult ?? 1));
      expect(threatOf(ally.id)).toBe(allyDamage);
      expect(threatOf(state.player.id)).toBeGreaterThan(threatOf(ally.id));
      expect(currentTargetId(state, m)).toBe(state.player.id);
    });
  }

  it("实际使用潮击：怪物的仇恨增加 伤害 × threatMult", () => {
    const state = newWarden(4);
    besideMonster(state);
    const m = monster(state);
    const mult = threatSkills.find((t) => t.skill.id === "tide-strike")?.effect.threatMult ?? 1;
    expect(mult).toBeGreaterThan(1);
    const events = step(state, [{ type: "useSkill", skillId: "tide-strike" }], content);
    const dmg = events.find(
      (e) => e.type === "damage" && e.sourceId === state.player.id && e.targetId === m.id,
    );
    const amount = dmg?.type === "damage" ? dmg.amount : 0;
    expect(amount).toBeGreaterThan(0);
    expect(m.threat).toEqual([{ sourceId: state.player.id, value: amount * mult }]);
  });
});

/** 4 级潮卫机器人：远处先嘲讽把怪拉过来，近战按 碎浪 > 盾击 > 潮击 的优先级出手。 */
function wardenCommands(state: GameState): Command[] {
  const m = monster(state);
  if (state.player.targetId !== m.id) return [{ type: "selectTarget", targetId: m.id }];
  for (const skillId of ["breaking-wave", "shield-bash", "tide-strike", "taunt"]) {
    if (checkUseSkill(state, content, state.player, skillId, m.id) === null) {
      return [{ type: "useSkill", skillId }];
    }
  }
  return [];
}

describe("潮卫: 打死一只普通怪", () => {
  it("4 级潮卫从出生点打死同级普通怪，不会死（20 个种子）", () => {
    const killSeconds: number[] = [];
    for (let seed = 1; seed <= 20; seed++) {
      const state = newWarden(4, seed);
      const m = monster(state);
      expect(content.getMonster(m.defId).tier).toBe("normal");
      let killedAt: number | null = null;
      for (let i = 0; i < 20 * 60 && killedAt === null; i++) {
        const events = step(state, wardenCommands(state), content);
        if (events.some((e) => e.type === "death" && e.entityId === m.id)) killedAt = state.tick;
        expect(state.player.dead).toBe(false);
      }
      expect(killedAt).not.toBeNull();
      killSeconds.push((killedAt ?? 0) / 20);
    }
    // 不做数值断言（击杀时间断言属于 M1-19 的 tools/sim），只确认在合理范围内能打完
    expect(Math.max(...killSeconds)).toBeLessThan(30);
  });
});

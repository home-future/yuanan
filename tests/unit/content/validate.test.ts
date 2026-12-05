import { describe, expect, it } from "vitest";
import { buildContentDb, validateContent, type RawContent } from "../../../src/content";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { fixtureRaw } from "../helpers";

function errorsOf(mutate: (raw: RawContent) => void): string[] {
  const raw = structuredClone(fixtureRaw());
  mutate(raw);
  const result = validateContent(raw);
  expect(result.ok).toBe(false);
  return result.errors;
}

type Obj = Record<string, unknown>;

describe("内容校验: 通过", () => {
  it("最小内容集通过", () => {
    const result = validateContent(fixtureRaw());
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("真实内容通过（与 pnpm content:check 同一份检查）", () => {
    const raw = loadContentFromFs(new URL("../../../content/", import.meta.url));
    const result = validateContent(raw);
    expect(result.errors).toEqual([]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const map = result.db.getMap("landing-beach");
      expect(map.monsterSpawns.length).toBeGreaterThan(0);
      expect(result.db.getClass("mist-mage").skills).toHaveLength(3);
    }
  });

  it("text() 取文字，键不存在时返回键本身而不是抛错", () => {
    const result = validateContent(fixtureRaw());
    if (!result.ok) throw new Error("应通过");
    expect(result.db.text("skill.bolt.name")).toBe("弹");
    expect(result.db.text("ui.nope")).toBe("ui.nope");
  });
});

describe("内容校验: 坏数据必须报错", () => {
  it("缺字段", () => {
    const errors = errorsOf((raw) => {
      delete (raw.monsters["dummy"] as Obj)["xpReward"];
    });
    expect(errors.some((e) => e.includes("monsters/dummy.json") && e.includes("xpReward"))).toBe(
      true,
    );
  });

  it("未知字段", () => {
    const errors = errorsOf((raw) => {
      (raw.skills["bolt"] as Obj)["script"] = "alert(1)";
    });
    expect(errors.some((e) => e.includes("skills/bolt.json") && e.includes("script"))).toBe(true);
  });

  it("文件名与 id 不一致", () => {
    const errors = errorsOf((raw) => {
      raw.monsters["other-name"] = raw.monsters["dummy"];
    });
    expect(errors.some((e) => e.includes("文件名与 id 不一致"))).toBe(true);
  });

  it("悬空引用：地图刷新点引用不存在的怪物", () => {
    const errors = errorsOf((raw) => {
      const layers = (raw.maps["arena"] as { layers: { objects?: Obj[] }[] }).layers;
      layers[1]!.objects![1]!["properties"] = [
        { name: "monsterId", type: "string", value: "no-such-monster" },
      ];
    });
    expect(errors.some((e) => e.includes("no-such-monster"))).toBe(true);
  });

  it("悬空引用：职业引用不存在的技能", () => {
    const errors = errorsOf((raw) => {
      (raw.classes["caster"] as { skills: Obj[] }).skills.push({
        skillId: "no-skill",
        unlockLevel: 5,
      });
    });
    expect(errors.some((e) => e.includes("classes/caster.json") && e.includes("no-skill"))).toBe(
      true,
    );
  });

  it("悬空引用：怪物引用不存在的技能", () => {
    const errors = errorsOf((raw) => {
      (raw.monsters["dummy"] as { skills: Obj[] }).skills = [{ skillId: "no-skill", weight: 1 }];
    });
    expect(errors.some((e) => e.includes("monsters/dummy.json") && e.includes("no-skill"))).toBe(
      true,
    );
  });

  it("悬空引用：技能引用不存在的状态", () => {
    const errors = errorsOf((raw) => {
      (raw.skills["ignite"] as { effects: Obj[] }).effects = [
        { kind: "applyStatus", statusId: "no-status", durationTicks: 10 },
      ];
    });
    expect(errors.some((e) => e.includes("skills/ignite.json") && e.includes("no-status"))).toBe(
      true,
    );
  });

  it("悬空引用：文字键不在 strings/zh-CN.json 里", () => {
    const errors = errorsOf((raw) => {
      (raw.skills["bolt"] as Obj)["nameKey"] = "skill.missing.name";
    });
    expect(errors.some((e) => e.includes("skill.missing.name"))).toBe(true);
  });

  it("没有 1 级基础攻击的职业", () => {
    const errors = errorsOf((raw) => {
      const skills = (raw.classes["caster"] as { skills: { unlockLevel: number }[] }).skills;
      skills[0]!.unlockLevel = 2;
    });
    expect(errors.some((e) => e.includes("1 级"))).toBe(true);
  });

  it("技能消耗的资源与职业资源不符", () => {
    const errors = errorsOf((raw) => {
      (raw.skills["bolt"] as { cost: { kind: string } }).cost.kind = "rage";
    });
    expect(errors.some((e) => e.includes("消耗 rage"))).toBe(true);
  });

  it("怪物技能带资源消耗", () => {
    const errors = errorsOf((raw) => {
      (raw.skills["bite"] as Obj)["cost"] = { kind: "mana", amount: 1 };
    });
    expect(errors.some((e) => e.includes("怪物没有资源"))).toBe(true);
  });

  it("xpToNext 长度必须是 maxLevel - 1", () => {
    const errors = errorsOf((raw) => {
      (raw.balance["global"] as { xpToNext: number[] }).xpToNext.pop();
    });
    expect(errors.some((e) => e.includes("xpToNext"))).toBe(true);
  });

  it("缺 balance/global.json 或 strings/zh-CN.json", () => {
    expect(
      errorsOf((raw) => void delete raw.balance["global"]).some((e) =>
        e.includes("balance/global.json"),
      ),
    ).toBe(true);
    expect(
      errorsOf((raw) => void delete raw.strings["zh-CN"]).some((e) => e.includes("zh-CN")),
    ).toBe(true);
  });

  it("重复的 spawnId", () => {
    const errors = errorsOf((raw) => {
      const objects = (raw.maps["arena"] as { layers: { objects?: Obj[] }[] }).layers[1]!.objects!;
      objects.push(structuredClone(objects[1]!));
    });
    expect(errors.some((e) => e.includes("重复的 spawnId"))).toBe(true);
  });

  it("出生点落在墙上", () => {
    const errors = errorsOf((raw) => {
      const objects = (raw.maps["arena"] as { layers: { objects?: Obj[] }[] }).layers[1]!.objects!;
      objects[0]!["x"] = 0.5 * 32;
      objects[0]!["y"] = 0.5 * 32;
    });
    expect(errors.some((e) => e.includes("playerSpawn"))).toBe(true);
  });

  it("刷新点落在墙上，或被墙围住走不到", () => {
    const onWall = errorsOf((raw) => {
      const objects = (raw.maps["arena"] as { layers: { objects?: Obj[] }[] }).layers[1]!.objects!;
      objects[1]!["x"] = 6.5 * 32;
      objects[1]!["y"] = 4.5 * 32;
    });
    expect(onWall.some((e) => e.includes("落在不可走格上"))).toBe(true);

    const sealed = errorsOf((raw) => {
      // 在 (10.5, 4.5) 周围围一圈墙，刷新点放进去
      const map = raw.maps["arena"] as {
        width: number;
        layers: { data?: number[]; objects?: Obj[] }[];
      };
      const data = map.layers[0]!.data!;
      for (const [x, y] of [
        [9, 3],
        [10, 3],
        [11, 3],
        [9, 4],
        [11, 4],
        [9, 5],
        [10, 5],
        [11, 5],
      ] as const) {
        data[y * map.width + x] = 2;
      }
      const spawn = map.layers[1]!.objects![1]!;
      spawn["x"] = 10.5 * 32;
      spawn["y"] = 4.5 * 32;
    });
    expect(sealed.some((e) => e.includes("走不到"))).toBe(true);
  });

  it("buildContentDb 失败时抛出并列出问题", () => {
    const raw = structuredClone(fixtureRaw());
    raw.monsters = {};
    expect(() => buildContentDb(raw)).toThrow(/内容校验失败/);
  });
});

describe("内容校验: 被动、自身技能与资源（M1-03）", () => {
  const passiveSkill = {
    id: "calm",
    nameKey: "skill.bolt.name",
    iconId: "icon.test",
    castTicks: 0,
    cooldownTicks: 0,
    triggersGcd: false,
    cost: null,
    range: 0,
    target: "self",
    movableWhileCasting: false,
    interruptLockoutTicks: 0,
    passive: { trigger: "damageTaken" },
    effects: [{ kind: "gainResource", resource: "mana", amount: 1 }],
  };

  it("带 passive 的职业与被动技能通过", () => {
    const raw = structuredClone(fixtureRaw());
    raw.skills["calm"] = structuredClone(passiveSkill);
    (raw.classes["caster"] as Obj)["passive"] = { skillId: "calm", unlockLevel: 2 };
    expect(validateContent(raw).errors).toEqual([]);
  });

  it("被动引用了没有 passive 字段的技能", () => {
    const errors = errorsOf((raw) => {
      (raw.classes["caster"] as Obj)["passive"] = { skillId: "zap", unlockLevel: 2 };
    });
    expect(errors.some((e) => e.includes('被动 "zap" 不是被动技能'))).toBe(true);
  });

  it("被动技能不能放进 skills", () => {
    const errors = errorsOf((raw) => {
      raw.skills["calm"] = structuredClone(passiveSkill);
      ((raw.classes["caster"] as Obj)["skills"] as unknown[]).push({
        skillId: "calm",
        unlockLevel: 4,
      });
    });
    expect(errors.some((e) => e.includes('被动技能 "calm" 不能放进 skills'))).toBe(true);
  });

  it("被动技能只能有 gainResource / mitigation 效果，且必须对自身", () => {
    const errors = errorsOf((raw) => {
      raw.skills["calm"] = {
        ...structuredClone(passiveSkill),
        target: "enemy",
        range: 1,
        effects: [{ kind: "damage", school: "physical", base: 1, powerCoef: 0 }],
      };
    });
    expect(errors.some((e) => e.includes('被动技能的 target 必须是 "self"'))).toBe(true);
    expect(errors.some((e) => e.includes("被动技能只能有 gainResource 或 mitigation"))).toBe(true);
  });

  it("对敌技能 range 必须大于 0；嘲讽只能用在对敌技能上", () => {
    const errors = errorsOf((raw) => {
      (raw.skills["zap"] as Obj)["range"] = 0;
      raw.skills["calm"] = {
        ...structuredClone(passiveSkill),
        passive: undefined,
        effects: [{ kind: "taunt", holdTicks: 60 }],
      };
      delete (raw.skills["calm"] as Obj)["passive"];
    });
    expect(errors.some((e) => e.includes("zap.json: 对敌技能的 range 必须大于 0"))).toBe(true);
    expect(errors.some((e) => e.includes("嘲讽效果只能用在"))).toBe(true);
  });

  it("技能获得的资源要和职业资源一致", () => {
    const errors = errorsOf((raw) => {
      (raw.skills["bolt"] as Obj)["gain"] = { kind: "rage", amount: 5 };
    });
    expect(errors.some((e) => e.includes('技能 "bolt" 获得 rage，职业资源是 mana'))).toBe(true);
  });

  it("怪物不能使用被动技能", () => {
    const errors = errorsOf((raw) => {
      raw.skills["calm"] = structuredClone(passiveSkill);
      ((raw.monsters["dummy"] as Obj)["skills"] as unknown[]).push({ skillId: "calm", weight: 1 });
    });
    expect(errors.some((e) => e.includes('技能 "calm" 是被动技能，怪物不能使用'))).toBe(true);
  });

  it("真实内容里的潮卫：1 个基础攻击 + 4 个主动（2、4、6、8 级）+ 1 个被动", () => {
    const db = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
    const cls = db.getClass("tide-warden");
    expect(cls.skills.filter((s) => s.unlockLevel === 1)).toHaveLength(1);
    expect(cls.skills.filter((s) => s.unlockLevel > 1).map((s) => s.unlockLevel)).toEqual([
      2, 4, 6, 8,
    ]);
    expect(cls.passive && db.getSkill(cls.passive.skillId).passive).toBeTruthy();
  });
});

describe("内容校验: 陷阱、瞬移与定身（M1-04）", () => {
  const trapSkill = {
    id: "snare",
    nameKey: "skill.bolt.name",
    iconId: "icon.bolt",
    castTicks: 0,
    cooldownTicks: 0,
    triggersGcd: true,
    cost: null,
    range: 0,
    target: "self",
    movableWhileCasting: false,
    interruptLockoutTicks: 40,
    effects: [{ kind: "placeTrap", trapId: "wire" }],
  };
  const trap = {
    id: "wire",
    nameKey: "skill.bolt.name",
    triggerRadius: 1,
    durationTicks: 100,
    maxActive: 1,
    effects: [
      { kind: "damage", school: "physical", base: 1, powerCoef: 0 },
      { kind: "applyStatus", statusId: "held", durationTicks: 20 },
    ],
  };
  const root = { id: "held", nameKey: "skill.bolt.name", kind: "root" };

  function withTrap(raw: RawContent): void {
    raw.skills["snare"] = structuredClone(trapSkill);
    raw.traps["wire"] = structuredClone(trap);
    raw.statuses["held"] = structuredClone(root);
  }

  it("陷阱、定身状态与放陷阱的技能通过", () => {
    const raw = structuredClone(fixtureRaw());
    withTrap(raw);
    const result = validateContent(raw);
    expect(result.errors).toEqual([]);
  });

  it("placeTrap 引用了不存在的陷阱", () => {
    const errors = errorsOf((raw) => {
      withTrap(raw);
      delete raw.traps["wire"];
    });
    expect(errors.some((e) => e.includes('引用了不存在的陷阱 "wire"'))).toBe(true);
  });

  it("陷阱引用了不存在的状态；陷阱效果只能是伤害和上状态", () => {
    const missing = errorsOf((raw) => {
      withTrap(raw);
      delete raw.statuses["held"];
    });
    expect(missing.some((e) => e.startsWith("traps/wire.json") && e.includes('"held"'))).toBe(true);
    const badKind = errorsOf((raw) => {
      withTrap(raw);
      ((raw.traps["wire"] as Obj)["effects"] as unknown[]).push({ kind: "taunt", holdTicks: 5 });
    });
    expect(badKind.some((e) => e.startsWith("traps/wire.json"))).toBe(true);
  });

  it("blink、placeTrap 只能用在对自身的技能上", () => {
    const errors = errorsOf((raw) => {
      (raw.skills["bolt"] as Obj)["effects"] = [
        { kind: "blink", distance: 3, direction: "awayFromTarget" },
      ];
    });
    expect(errors.some((e) => e.includes('blink 效果只能用在 target 为 "self" 的技能上'))).toBe(
      true,
    );
  });

  it("真实内容里的潮猎：1 个基础攻击 + 4 个主动（2、4、6、8 级）+ 1 个被动", () => {
    const db = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
    const cls = db.getClass("tide-hunter");
    expect(cls.skills.filter((s) => s.unlockLevel === 1)).toHaveLength(1);
    expect(cls.skills.filter((s) => s.unlockLevel > 1).map((s) => s.unlockLevel)).toEqual([
      2, 4, 6, 8,
    ]);
    expect(cls.passive && db.getSkill(cls.passive.skillId).passive).toBeTruthy();
  });
});

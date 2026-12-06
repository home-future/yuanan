import { describe, expect, it } from "vitest";
import {
  QUALITIES,
  SLOTS,
  buildContentDb,
  checkItemCoverage,
  validateContent,
  validatePresentation,
  type ContentDb,
  type ItemDef,
  type RawContent,
} from "../../../src/content";
import {
  createNewGame,
  equipItem,
  itemStats,
  playerStats,
  step,
  unequipItem,
  type GameState,
  type ItemInstance,
  type Quality,
} from "../../../src/sim";
import { addXp } from "../../../src/sim/systems/progression";
import { loadContentFromFs, loadPresentationFromFs } from "../../../tools/content/loadFs";
import { fixtureRaw } from "../helpers";

const contentRoot = new URL("../../../content/", import.meta.url);
const assetsRoot = new URL("../../../assets/", import.meta.url);
const real: ContentDb = buildContentDb(loadContentFromFs(contentRoot));

function newGame(classId = "tide-warden", level = 4): GameState {
  return createNewGame(real, { mapId: "landing-beach", classId, name: "测试", seed: 1, level });
}

/** 每件装备每个品质的属性合计。 */
function total(item: ItemInstance): number {
  const s = itemStats(real, item);
  return s.maxHp + s.power + s.armor + s.resist;
}

/**
 * 三个品质都有的装备。采集物（M1-19 的 driftwood、sea-kelp）只有普通品质，不参与按品质比较的检查。
 */
const gearItems = Object.values(real.items).filter((i) =>
  QUALITIES.every((q) => i.qualities[q] !== undefined),
);

function itemOfSlot(slot: string): ItemDef {
  const def = gearItems.find((i) => i.slot === slot);
  if (!def) throw new Error(`没有 ${slot} 装备`);
  return def;
}

describe("装备数据（真实内容）", () => {
  it("5 个部位 × 3 个品质都有装备定义，覆盖检查无错误", () => {
    expect(checkItemCoverage(real)).toEqual([]);
    for (const slot of SLOTS) {
      for (const quality of QUALITIES) {
        const found = Object.values(real.items).some(
          (i) => i.slot === slot && i.qualities[quality] !== undefined,
        );
        expect(found, `${slot} ${quality}`).toBe(true);
      }
    }
  });

  it("每件装备的图标都在图集里", () => {
    const view = validatePresentation(loadPresentationFromFs(contentRoot, assetsRoot), real);
    expect(view.errors).toEqual([]);
    if (!view.ok) return;
    for (const item of Object.values(real.items)) {
      expect(view.db.frameAtlas[item.iconId], item.iconId).toBe("items");
    }
  });

  it("稀有品质属性高于精良，精良高于普通（每项不低、合计更高）", () => {
    for (const def of gearItems) {
      const [common, fine, rare] = (["common", "fine", "rare"] as const).map((quality) =>
        itemStats(real, { defId: def.id, quality }),
      );
      if (!common || !fine || !rare) throw new Error(`${def.id} 缺品质`);
      for (const key of ["maxHp", "power", "armor", "resist"] as const) {
        expect(fine[key]).toBeGreaterThanOrEqual(common[key]);
        expect(rare[key]).toBeGreaterThanOrEqual(fine[key]);
      }
      expect(total({ defId: def.id, quality: "fine" })).toBeGreaterThan(
        total({ defId: def.id, quality: "common" }),
      );
      expect(total({ defId: def.id, quality: "rare" })).toBeGreaterThan(
        total({ defId: def.id, quality: "fine" }),
      );
    }
  });

  it("穿同一件装备，稀有给的属性高于精良，精良高于普通", () => {
    const def = itemOfSlot("chest");
    const armors: number[] = [];
    const hps: number[] = [];
    for (const quality of ["common", "fine", "rare"] as Quality[]) {
      const state = newGame();
      equipItem(state.player, real, "chest", { defId: def.id, quality });
      hps.push(state.player.maxHp);
      armors.push(playerStats(real, "tide-warden", 4, state.player.equipment).armor);
    }
    expect(hps[1]).toBeGreaterThan(hps[0] ?? Infinity);
    expect(hps[2]).toBeGreaterThan(hps[1] ?? Infinity);
    expect(armors[1]).toBeGreaterThan(armors[0] ?? Infinity);
    expect(armors[2]).toBeGreaterThan(armors[1] ?? Infinity);
  });
});

describe("穿戴与卸下", () => {
  it("穿上后 maxHp、power、armor 按装备加成增加，卸下后恢复", () => {
    const state = newGame();
    const p = state.player;
    const base = playerStats(real, p.classId, p.level);
    expect(p.maxHp).toBe(base.maxHp);

    const gear: Record<string, ItemInstance> = {};
    for (const slot of SLOTS) {
      gear[slot] = { defId: itemOfSlot(slot).id, quality: "rare" };
    }
    let expected = { ...base };
    for (const slot of SLOTS) {
      const item = gear[slot] as ItemInstance;
      const result = equipItem(p, real, slot, item);
      expect(result).toEqual({ ok: true, replaced: null });
      const bonus = itemStats(real, item);
      expected = {
        maxHp: expected.maxHp + bonus.maxHp,
        power: expected.power + bonus.power,
        armor: expected.armor + bonus.armor,
        resist: expected.resist + bonus.resist,
      };
      expect(playerStats(real, p.classId, p.level, p.equipment)).toEqual(expected);
      expect(p.maxHp).toBe(expected.maxHp);
    }
    // 满血穿戴后仍是满血
    expect(p.hp).toBe(p.maxHp);

    const weapon = unequipItem(p, real, "weapon");
    expect(weapon).toEqual(gear["weapon"]);
    expect(p.equipment.weapon).toBeUndefined();
    const weaponBonus = itemStats(real, weapon as ItemInstance);
    expect(playerStats(real, p.classId, p.level, p.equipment).power).toBe(
      expected.power - weaponBonus.power,
    );

    for (const slot of SLOTS) unequipItem(p, real, slot);
    expect(p.equipment).toEqual({});
    expect(playerStats(real, p.classId, p.level, p.equipment)).toEqual(base);
    expect(p.maxHp).toBe(base.maxHp);
    expect(p.hp).toBe(p.maxHp);
  });

  it("同部位换装：返回被替换的装备，属性按新装备算", () => {
    const state = newGame();
    const p = state.player;
    const def = itemOfSlot("head");
    equipItem(p, real, "head", { defId: def.id, quality: "common" });
    const result = equipItem(p, real, "head", { defId: def.id, quality: "rare" });
    expect(result).toEqual({ ok: true, replaced: { defId: def.id, quality: "common" } });
    const expected =
      playerStats(real, p.classId, p.level).maxHp +
      itemStats(real, { defId: def.id, quality: "rare" }).maxHp;
    expect(p.maxHp).toBe(expected);
  });

  it("卸下空槽返回 null，不改状态", () => {
    const state = newGame();
    const before = JSON.stringify(state);
    expect(unequipItem(state.player, real, "legs")).toBeNull();
    expect(JSON.stringify(state)).toBe(before);
  });

  it("残血时穿脱按比例缩放当前生命，反复穿脱不会回血", () => {
    const state = newGame();
    const p = state.player;
    p.hp = Math.round(p.maxHp / 2);
    const startHp = p.hp;
    const vest: ItemInstance = { defId: itemOfSlot("chest").id, quality: "rare" };
    for (let i = 0; i < 10; i++) {
      equipItem(p, real, "chest", vest);
      expect(p.hp).toBeLessThan(p.maxHp);
      unequipItem(p, real, "chest");
    }
    expect(p.hp).toBeLessThanOrEqual(startHp);
    expect(p.hp).toBeGreaterThanOrEqual(startHp - 1);
  });

  it("装备的 power 进入伤害结算：穿武器后同一技能伤害更高", () => {
    const damageWith = (weapon: ItemInstance | null): number => {
      const state = newGame("tide-warden", 4);
      if (weapon) equipItem(state.player, real, "weapon", weapon);
      const monster = state.monsters[0];
      if (!monster) throw new Error("没有怪物");
      monster.pos = { x: state.player.pos.x + 1, y: state.player.pos.y };
      // 只看第一次潮击的伤害事件
      const events = step(
        state,
        [
          { type: "selectTarget", targetId: monster.id },
          { type: "useSkill", skillId: "tide-strike", targetId: monster.id },
        ],
        real,
      );
      const hit = events.find((e) => e.type === "damage" && e.targetId === monster.id);
      if (!hit || hit.type !== "damage") throw new Error("没有打出伤害");
      return hit.amount;
    };
    const bare = damageWith(null);
    const armed = damageWith({ defId: itemOfSlot("weapon").id, quality: "rare" });
    expect(armed).toBeGreaterThan(bare);
  });

  it("升级时重算的 maxHp 保留装备加成", () => {
    const state = newGame("mist-mage", 4);
    const p = state.player;
    const charm: ItemInstance = { defId: itemOfSlot("trinket").id, quality: "rare" };
    equipItem(p, real, "trinket", charm);
    addXp(state, real, real.balance.xpToNext[p.level - 1] ?? 0, []);
    expect(p.level).toBe(5);
    expect(p.maxHp).toBe(playerStats(real, p.classId, 5).maxHp + itemStats(real, charm).maxHp);
  });
});

describe("部位不匹配时拒绝", () => {
  it("把每件装备放进其他 4 个部位都被拒绝（wrongSlot），状态不变", () => {
    for (const def of gearItems) {
      for (const slot of SLOTS) {
        if (slot === def.slot) continue;
        const state = newGame();
        const before = JSON.stringify(state);
        const result = equipItem(state.player, real, slot, { defId: def.id, quality: "rare" });
        expect(result).toEqual({ ok: false, reason: "wrongSlot" });
        expect(JSON.stringify(state)).toBe(before);
      }
    }
  });

  it("未知装备、定义里没有的品质被拒绝（invalid）；倒下时被拒绝（dead）", () => {
    const state = newGame();
    expect(
      equipItem(state.player, real, "weapon", { defId: "no-such-item", quality: "common" }),
    ).toEqual({ ok: false, reason: "invalid" });
    const content = contentWithItem({
      id: "plain-ring",
      nameKey: "item.plain-ring.name",
      slot: "trinket",
      iconId: "icon.plain-ring",
      qualities: { common: { resist: 1 } },
    });
    const s2 = createNewGame(content, { mapId: "arena", classId: "caster", name: "测试", seed: 1 });
    expect(
      equipItem(s2.player, content, "trinket", { defId: "plain-ring", quality: "rare" }),
    ).toEqual({ ok: false, reason: "invalid" });
    s2.player.dead = true;
    expect(
      equipItem(s2.player, content, "trinket", { defId: "plain-ring", quality: "common" }),
    ).toEqual({ ok: false, reason: "dead" });
    expect(s2.player.equipment).toEqual({});
  });
});

function withItem(raw: RawContent, item: Record<string, unknown>): void {
  raw.items[item["id"] as string] = item;
  const strings = raw.strings["zh-CN"] as Record<string, string>;
  strings[item["nameKey"] as string] = "测试装备";
}

function contentWithItem(item: ItemDef): ContentDb {
  const raw = structuredClone(fixtureRaw());
  withItem(raw, item);
  return buildContentDb(raw);
}

describe("装备内容校验", () => {
  const ok = {
    id: "test-blade",
    nameKey: "item.test-blade.name",
    slot: "weapon",
    iconId: "icon.test-blade",
    qualities: { common: { power: 1 }, fine: { power: 2 }, rare: { power: 3 } },
  };
  const errorsOf = (item: Record<string, unknown>, noString = false): string[] => {
    const raw = structuredClone(fixtureRaw());
    withItem(raw, item);
    if (noString) delete (raw.strings["zh-CN"] as Record<string, string>)[ok.nameKey];
    const result = validateContent(raw);
    return result.errors;
  };

  it("合法装备通过", () => {
    expect(errorsOf(ok)).toEqual([]);
  });

  it("高品质某项属性低于低品质时报错", () => {
    const errors = errorsOf({
      ...ok,
      qualities: { common: { power: 2, armor: 1 }, fine: { power: 4 }, rare: { power: 5 } },
    });
    expect(errors.join("\n")).toContain("品质 fine 的 armor 低于 common");
  });

  it("高品质合计不高于低品质时报错", () => {
    const errors = errorsOf({
      ...ok,
      qualities: { common: { power: 2 }, fine: { power: 2 }, rare: { power: 3 } },
    });
    expect(errors.join("\n")).toContain("品质 fine 的属性合计不高于 common");
  });

  it("未知部位、没有品质、文字键缺失、文件名与 id 不一致时报错", () => {
    expect(errorsOf({ ...ok, slot: "feet" }).join("\n")).toContain("items/test-blade.json: slot");
    expect(errorsOf({ ...ok, qualities: {} }).join("\n")).toContain("至少要有一个品质");
    expect(errorsOf(ok, true).join("\n")).toContain('文字键 "item.test-blade.name" 不存在');
    const raw = structuredClone(fixtureRaw());
    raw.items["other-name"] = ok;
    expect(validateContent(raw).errors.join("\n")).toContain("文件名与 id 不一致");
  });

  it("覆盖检查：缺部位或缺品质时列出每一格", () => {
    const content = contentWithItem({
      id: "test-blade",
      nameKey: "item.test-blade.name",
      slot: "weapon",
      iconId: "icon.test-blade",
      qualities: { common: { power: 1 }, rare: { power: 3 } },
    });
    const errors = checkItemCoverage(content);
    expect(errors).toContain("items: 部位 weapon 没有 fine 品质的装备");
    expect(errors).not.toContain("items: 部位 weapon 没有 common 品质的装备");
    expect(errors).toContain("items: 部位 head 没有 common 品质的装备");
    expect(errors).toHaveLength(SLOTS.length * QUALITIES.length - 2);
  });

  it("图标不在任何图集里时表现层校验报错", () => {
    const raw = loadContentFromFs(contentRoot);
    const blade = raw.items["reef-blade"] as Record<string, unknown>;
    blade["iconId"] = "icon.missing";
    const db = buildContentDb(raw);
    const view = validatePresentation(loadPresentationFromFs(contentRoot, assetsRoot), db);
    expect(view.errors).toContain('items/reef-blade.json: 图标 "icon.missing" 不在任何图集里');
  });
});

describe("穿脱装备的指令（M1-13）", () => {
  const blade: ItemInstance = { defId: "reef-blade", quality: "rare" };

  it("equip：背包里的装备穿到它的部位，那一格变空，属性随之变化", () => {
    const state = newGame();
    const p = state.player;
    const before = playerStats(real, p.classId, p.level, p.equipment);
    p.inventory[3] = blade;
    const events = step(state, [{ type: "equip", inventoryIndex: 3 }], real);
    expect(events.filter((e) => e.type === "commandRejected")).toEqual([]);
    expect(p.equipment.weapon).toEqual(blade);
    expect(p.inventory[3]).toBeNull();
    expect(playerStats(real, p.classId, p.level, p.equipment).power).toBe(
      before.power + itemStats(real, blade).power,
    );
  });

  it("equip：同部位已有装备时，换下来的放回同一格（背包满也能换）", () => {
    const state = newGame();
    const p = state.player;
    const old: ItemInstance = { defId: "reef-blade", quality: "common" };
    equipItem(p, real, "weapon", old);
    for (let i = 0; i < p.inventory.length; i++) {
      p.inventory[i] = { defId: "shell-helm", quality: "common" };
    }
    p.inventory[7] = blade;
    step(state, [{ type: "equip", inventoryIndex: 7 }], real);
    expect(p.equipment.weapon).toEqual(blade);
    expect(p.inventory[7]).toEqual(old);
  });

  it("equip：空格、越界、未知物品、倒下时被拒绝，状态不变", () => {
    const state = newGame();
    state.player.inventory[1] = { defId: "no-such-item", quality: "common" };
    const reject = (index: number): unknown[] => {
      // 只比背包和装备：倒下的情况下同一步里死亡处理会改生命与复活时间
      const gear = (): string =>
        JSON.stringify([state.player.inventory, state.player.equipment, state.player.maxHp]);
      const before = gear();
      const events = step(state, [{ type: "equip", inventoryIndex: index }], real);
      expect(gear()).toBe(before);
      return events.filter((e) => e.type === "commandRejected");
    };
    expect(reject(0)).toEqual([{ type: "commandRejected", reason: "invalid" }]);
    expect(reject(20)).toEqual([{ type: "commandRejected", reason: "invalid" }]);
    expect(reject(1.5)).toEqual([{ type: "commandRejected", reason: "invalid" }]);
    expect(reject(1)).toEqual([{ type: "commandRejected", reason: "invalid" }]);
    state.player.inventory[2] = blade;
    state.player.dead = true;
    expect(reject(2)).toEqual([{ type: "commandRejected", reason: "dead" }]);
  });

  it("unequip：装备放进背包第一个空格，属性恢复", () => {
    const state = newGame();
    const p = state.player;
    const base = playerStats(real, p.classId, p.level);
    p.inventory[0] = { defId: "shell-helm", quality: "fine" };
    equipItem(p, real, "weapon", blade);
    const events = step(state, [{ type: "unequip", slot: "weapon" }], real);
    expect(events.filter((e) => e.type === "commandRejected")).toEqual([]);
    expect(p.equipment.weapon).toBeUndefined();
    expect(p.inventory[1]).toEqual(blade);
    expect(playerStats(real, p.classId, p.level, p.equipment)).toEqual(base);
    expect(p.maxHp).toBe(base.maxHp);
  });

  it("unequip：背包满时拒绝（inventoryFull），装备留在身上；空槽被拒绝（invalid）", () => {
    const state = newGame();
    const p = state.player;
    equipItem(p, real, "weapon", blade);
    for (let i = 0; i < p.inventory.length; i++) {
      p.inventory[i] = { defId: "shell-helm", quality: "common" };
    }
    const before = JSON.stringify(p);
    let events = step(state, [{ type: "unequip", slot: "weapon" }], real);
    expect(events.filter((e) => e.type === "commandRejected")).toEqual([
      { type: "commandRejected", reason: "inventoryFull" },
    ]);
    expect(JSON.stringify(p)).toBe(before);
    p.inventory[0] = null;
    events = step(state, [{ type: "unequip", slot: "legs" }], real);
    expect(events.filter((e) => e.type === "commandRejected")).toEqual([
      { type: "commandRejected", reason: "invalid" },
    ]);
    // 不是部位的键（包括对象原型上的属性名）也是 invalid
    events = step(state, [{ type: "unequip", slot: "toString" as never }], real);
    expect(events.filter((e) => e.type === "commandRejected")).toEqual([
      { type: "commandRejected", reason: "invalid" },
    ]);
  });
});

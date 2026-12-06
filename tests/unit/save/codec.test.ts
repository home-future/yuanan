import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildContentDb, inSafeZone } from "../../../src/content";
import {
  SaveError,
  fromSaveFile,
  migrate,
  saveFileSchema,
  toSaveFile,
  type SaveFile,
} from "../../../src/save";
import {
  createNewGame,
  nextFloat,
  playerStats,
  step,
  type GameState,
  type ItemInstance,
} from "../../../src/sim";
import { loadContentFromFs } from "../../../tools/content/loadFs";
import { contentWith, fixtureContent } from "../helpers";

/**
 * M1-23 完整存档的编解码（程序设计 §5、§8 的 save 一行）：
 * 往返在存档字段上相等；战斗状态不存；内容 id 缺失时按 codec.ts 的规则替换或丢弃并记日志；读档位置。
 * 物品、任务、安全区用真实内容（灯塔湾）。
 */

const real = buildContentDb(loadContentFromFs(new URL("../../../content/", import.meta.url)));
const MAP = "lighthouse-bay";
const NOW = new Date("2026-12-06T12:00:00.000Z");
const v2Sample = JSON.parse(
  readFileSync(new URL("../../fixtures/saves/v2.json", import.meta.url), "utf8"),
) as SaveFile;

function load(file: SaveFile, seed = 7): { state: GameState; warnings: string[] } {
  const warnings: string[] = [];
  const state = fromSaveFile(file, real, { mapId: MAP, seed, warn: (m) => warnings.push(m) });
  return { state, warnings };
}

/** 存档字段：程序设计 §5.1 列出的、要往返保持不变的部分。 */
function saveFields(state: GameState) {
  const p = state.player;
  return {
    classId: p.classId,
    name: p.name,
    level: p.level,
    xp: p.xp,
    equipment: p.equipment,
    inventory: p.inventory,
    gold: p.gold,
    quests: state.quests,
    mapId: state.mapId,
    pos: p.pos,
    flags: state.world.flags,
    rngState: state.rng.state,
  };
}

function emptySlots(): (ItemInstance | null)[] {
  return Array.from({ length: 20 }, () => null);
}

/** 一局玩过一阵的灯塔湾：穿了装备、背包有东西、做过任务、打过首领、站在镇里（不在出生点）。 */
function playedGame(): GameState {
  const state = createNewGame(real, {
    mapId: MAP,
    classId: "mist-mage",
    name: "潮生",
    seed: 42,
    level: 5,
    xp: 100,
    worldFlags: ["boss.rust-anchor.defeated"],
  });
  const p = state.player;
  p.equipment = {
    weapon: { defId: "reef-blade", quality: "rare" },
    head: { defId: "shell-helm", quality: "fine" },
    trinket: { defId: "lighthouse-charm", quality: "common" },
  };
  p.maxHp = playerStats(real, p.classId, p.level, p.equipment).maxHp;
  p.hp = p.maxHp;
  p.inventory[0] = { defId: "kelp-vest", quality: "fine" };
  p.inventory[3] = { defId: "sea-kelp", quality: "common" };
  p.inventory[19] = { defId: "driftwood", quality: "common" };
  p.gold = 87;
  state.quests = {
    active: [
      { questId: "gate-crawlers", progress: { objectiveIndex: 0, count: 1 } },
      { questId: "net-floats", progress: { objectiveIndex: 1, count: 0 } },
    ],
    completed: ["harbor-message"],
  };
  state.world.flags.push("dialogue.keeper.met");
  for (let i = 0; i < 5; i++) nextFloat(state.rng);
  p.pos = { x: 17.5, y: 15.5 };
  return state;
}

describe("toSaveFile / fromSaveFile 往返", () => {
  it("fromSaveFile(toSaveFile(s)) 在存档字段上与原状态相等", () => {
    const state = playedGame();
    const map = real.getMap(MAP);
    // 前提：位置在安全区里的可走格上（读档时留在原处）
    expect(inSafeZone(map, state.player.pos)).toBe(true);
    expect(map.tiles[15]?.[17]).toBe(".");

    const file = toSaveFile(state, NOW);
    expect(saveFileSchema.safeParse(file).success).toBe(true);
    // 经过 JSON 和 migrate，和真的写进 localStorage 再读出来一样
    const reread = migrate(JSON.parse(JSON.stringify(file)));
    const { state: loaded, warnings } = load(reread);

    expect(warnings).toEqual([]);
    expect(saveFields(loaded)).toEqual(saveFields(state));
    expect(toSaveFile(loaded, NOW)).toEqual(file);
  });

  it("写出的文件结构符合程序设计 §5.2", () => {
    const file = toSaveFile(playedGame(), NOW);
    expect(file.schemaVersion).toBe(2);
    expect(file.savedAt).toBe("2026-12-06T12:00:00.000Z");
    expect(file.character).toEqual({
      classId: "mist-mage",
      name: "潮生",
      level: 5,
      xp: 100,
      equipment: {
        weapon: { defId: "reef-blade", quality: "rare" },
        head: { defId: "shell-helm", quality: "fine" },
        trinket: { defId: "lighthouse-charm", quality: "common" },
      },
    });
    expect(file.inventory.gold).toBe(87);
    expect(file.inventory.slots).toHaveLength(20);
    expect(file.inventory.slots[0]).toEqual({ defId: "kelp-vest", quality: "fine" });
    expect(file.inventory.slots[1]).toBeNull();
    expect(file.world).toMatchObject({
      mapId: MAP,
      pos: { x: 17.5, y: 15.5 },
      flags: ["boss.rust-anchor.defeated", "dialogue.keeper.met"],
    });
    expect(typeof file.world.rngState).toBe("number");
  });

  it("战斗状态不存：读档后满血、没有冷却和状态，怪物回到刷新点，已击杀的首领不再出现", () => {
    const state = playedGame();
    state.player.hp = 3;
    state.player.cooldowns = { "frost-bolt": 999 };
    state.player.gcdUntil = 50;
    const monster = state.monsters[0]!;
    monster.hp = 1;
    monster.pos = { x: monster.pos.x + 1, y: monster.pos.y };
    const text = JSON.stringify(toSaveFile(state, NOW));
    for (const word of ["cooldown", "gcd", "hp", "threat", "monsters", "statuses"]) {
      expect(text).not.toContain(word);
    }

    const { state: loaded } = load(toSaveFile(state, NOW));
    expect(loaded.player.hp).toBe(loaded.player.maxHp);
    // 生命上限含装备加成
    expect(loaded.player.maxHp).toBe(
      playerStats(real, "mist-mage", 5, state.player.equipment).maxHp,
    );
    expect(loaded.player.cooldowns).toEqual({});
    expect(loaded.player.gcdUntil).toBe(0);
    const reloaded = loaded.monsters.find((m) => m.spawnId === monster.spawnId)!;
    expect(reloaded.hp).toBe(reloaded.maxHp);
    expect(reloaded.pos).toEqual(reloaded.home);
    expect(loaded.monsters.some((m) => m.defId === "rust-anchor")).toBe(false);
  });

  it("随机数状态接着存档时的值走：读档后的随机序列与存档前的一致", () => {
    const state = playedGame();
    const { state: loaded } = load(toSaveFile(state, NOW), 999);
    expect(nextFloat(loaded.rng)).toBe(nextFloat(state.rng));
  });

  it("存档没有随机数状态（v1 迁移来的、新角色）：用调用方给的种子", () => {
    const file: SaveFile = { ...v2Sample, world: { ...v2Sample.world, rngState: null } };
    const a = load(file, 5).state;
    const b = load(file, 5).state;
    const c = load(file, 6).state;
    expect(a.rng).toEqual(b.rng);
    expect(a.rng).not.toEqual(c.rng);
  });

  it("读档后进行中的任务照常推进：护送对象在下一步重新生成", () => {
    const file: SaveFile = {
      ...v2Sample,
      character: { ...v2Sample.character, level: 4 },
      quests: {
        active: [{ questId: "escort-scout", progress: { objectiveIndex: 0, count: 0 } }],
        completed: [],
      },
    };
    const { state } = load(file);
    expect(state.escorts).toEqual([]);
    step(state, [], real);
    expect(state.escorts.map((e) => e.questId)).toEqual(["escort-scout"]);
  });
});

describe("存档引用了已不存在的内容 id：不崩溃，按规则替换或丢弃并记日志", () => {
  it("物品：定义不存在的丢弃；品质不存在的换成最接近的品质；部位改了的放回背包", () => {
    const slots = emptySlots();
    slots[0] = { defId: "gone-pearl", quality: "rare" }; // 已删除的物品
    slots[1] = { defId: "driftwood", quality: "rare" }; // 浮木只有 common
    slots[2] = { defId: "sea-kelp", quality: "common" };
    const file: SaveFile = {
      ...v2Sample,
      character: {
        ...v2Sample.character,
        equipment: {
          weapon: { defId: "kelp-vest", quality: "fine" }, // 部位已是 chest
          head: { defId: "gone-crown", quality: "common" }, // 已删除
          trinket: { defId: "driftwood", quality: "fine" }, // 品质不存在
        },
      },
      inventory: { gold: 10, slots },
    };
    const { state, warnings } = load(file);
    const p = state.player;
    expect(p.equipment).toEqual({ trinket: { defId: "driftwood", quality: "common" } });
    expect(p.inventory[0]).toEqual({ defId: "kelp-vest", quality: "fine" }); // 退下的装备放进第一个空格
    expect(p.inventory[1]).toEqual({ defId: "driftwood", quality: "common" });
    expect(p.inventory[2]).toEqual({ defId: "sea-kelp", quality: "common" });
    expect(p.inventory.filter((i) => i !== null)).toHaveLength(3);
    expect(p.maxHp).toBe(playerStats(real, p.classId, p.level, p.equipment).maxHp);

    expect(warnings).toHaveLength(5);
    expect(warnings.join("\n")).toContain("gone-pearl");
    expect(warnings.join("\n")).toContain("gone-crown");
    expect(warnings.some((w) => w.includes("kelp-vest") && w.includes("放回背包"))).toBe(true);
    expect(warnings.filter((w) => w.includes("driftwood") && w.includes("common"))).toHaveLength(2);
  });

  it("品质往低找不到时往高找", () => {
    const db = contentWith((raw) => {
      raw.items = {
        "fine-ring": {
          id: "fine-ring",
          nameKey: "item.fine-ring.name",
          slot: "trinket",
          iconId: "icon.fine-ring",
          qualities: { fine: { power: 1 }, rare: { power: 2 } },
        },
      };
      (raw.strings["zh-CN"] as Record<string, string>)["item.fine-ring.name"] = "细环";
    });
    const slots = emptySlots();
    slots[0] = { defId: "fine-ring", quality: "common" };
    const file: SaveFile = {
      ...v2Sample,
      character: { ...v2Sample.character, classId: "caster", equipment: {} },
      inventory: { gold: 0, slots },
      quests: { active: [], completed: [] },
    };
    const state = fromSaveFile(file, db, { mapId: "arena", seed: 1, warn: () => {} });
    expect(state.player.inventory[0]).toEqual({ defId: "fine-ring", quality: "fine" });
  });

  it("退下的装备没有空格可放：丢弃并记日志", () => {
    const slots = emptySlots().map(() => ({ defId: "sea-kelp", quality: "common" as const }));
    const file: SaveFile = {
      ...v2Sample,
      character: {
        ...v2Sample.character,
        equipment: { head: { defId: "reef-blade", quality: "common" } },
      },
      inventory: { gold: 0, slots },
    };
    const { state, warnings } = load(file);
    expect(state.player.equipment).toEqual({});
    expect(state.player.inventory.every((i) => i?.defId === "sea-kelp")).toBe(true);
    expect(warnings.some((w) => w.includes("背包已满") && w.includes("reef-blade"))).toBe(true);
  });

  it("任务：不存在的丢弃，重复的去掉，已完成的不再算进行中，超出范围的进度压回", () => {
    const file: SaveFile = {
      ...v2Sample,
      quests: {
        active: [
          { questId: "gone-quest", progress: { objectiveIndex: 0, count: 0 } },
          { questId: "gate-crawlers", progress: { objectiveIndex: 0, count: 9 } }, // 只要 2 次
          { questId: "gate-crawlers", progress: { objectiveIndex: 0, count: 0 } }, // 重复
          { questId: "harbor-message", progress: { objectiveIndex: 0, count: 0 } }, // 已完成
          { questId: "kelp-salve", progress: { objectiveIndex: 5, count: 3 } }, // 只有 1 个目标
        ],
        completed: ["harbor-message", "old-quest", "harbor-message"],
      },
    };
    const { state, warnings } = load(file);
    expect(state.quests).toEqual({
      active: [
        { questId: "gate-crawlers", progress: { objectiveIndex: 0, count: 1 } },
        { questId: "kelp-salve", progress: { objectiveIndex: 1, count: 0 } },
      ],
      completed: ["harbor-message"],
    });
    expect(warnings.join("\n")).toContain("gone-quest");
    expect(warnings.join("\n")).toContain("old-quest");
    expect(warnings).toHaveLength(6);
  });

  it("日志默认写到 console.warn", () => {
    const file: SaveFile = {
      ...v2Sample,
      quests: { active: [], completed: ["old-quest"] },
    };
    const original = console.warn;
    const seen: unknown[][] = [];
    console.warn = (...args: unknown[]) => void seen.push(args);
    try {
      fromSaveFile(file, real, { mapId: MAP, seed: 1 });
    } finally {
      console.warn = original;
    }
    expect(seen).toHaveLength(1);
    expect(String(seen[0]?.[0])).toContain("old-quest");
  });

  it("职业不存在：没有可替换的职业，抛 SaveError(corrupt)，由界面提示", () => {
    const file: SaveFile = { ...v2Sample, character: { ...v2Sample.character, classId: "gone" } };
    expect(() => load(file)).toThrow(SaveError);
    try {
      load(file);
    } catch (e) {
      expect((e as SaveError).kind).toBe("corrupt");
    }
  });
});

describe("读档位置", () => {
  const map = real.getMap(MAP);

  it("不在安全区：放到最近的安全区", () => {
    const file: SaveFile = { ...v2Sample, world: { ...v2Sample.world, pos: { x: 30.5, y: 15.5 } } };
    const { state } = load(file);
    expect(inSafeZone(map, state.player.pos)).toBe(true);
  });

  it("没有记录位置、或记的是别的地图：出生点", () => {
    const none: SaveFile = { ...v2Sample, world: { ...v2Sample.world, pos: null } };
    expect(load(none).state.player.pos).toEqual(map.playerSpawn);
    const other: SaveFile = {
      ...v2Sample,
      world: { ...v2Sample.world, mapId: "landing-beach", pos: { x: 17.5, y: 15.5 } },
    };
    const { state, warnings } = load(other);
    expect(state.player.pos).toEqual(map.playerSpawn);
    expect(warnings).toHaveLength(1);
  });

  it("地图没有安全区：可走格留在原处，墙里回出生点", () => {
    const content = fixtureContent();
    const arena = content.getMap("arena");
    const base: SaveFile = {
      ...v2Sample,
      character: { ...v2Sample.character, classId: "caster", equipment: {} },
      inventory: { gold: 0, slots: emptySlots() },
      quests: { active: [], completed: [] },
      world: { mapId: "arena", pos: { x: 4.5, y: 3.5 }, flags: [], rngState: 1 },
    };
    const opts = { mapId: "arena", seed: 1 };
    expect(fromSaveFile(base, content, opts).player.pos).toEqual({ x: 4.5, y: 3.5 });
    const wall: SaveFile = { ...base, world: { ...base.world, pos: { x: 0.5, y: 0.5 } } };
    expect(arena.tiles[0]?.[0]).not.toBe(".");
    expect(fromSaveFile(wall, content, opts).player.pos).toEqual(arena.playerSpawn);
  });
});

describe("等级与经验（M1-01 起的规则）", () => {
  const content = fixtureContent();
  const base: SaveFile = {
    ...v2Sample,
    character: { classId: "caster", name: "旅人", level: 3, xp: 20, equipment: {} },
    inventory: { gold: 0, slots: emptySlots() },
    quests: { active: [], completed: [] },
    world: { mapId: "arena", pos: null, flags: [], rngState: null },
  };
  const opts = { mapId: "arena", seed: 1, warn: () => {} };

  it("经验超过本级所需（手改过）：压回合法范围；满级经验归零", () => {
    const over: SaveFile = { ...base, character: { ...base.character, xp: 9999 } };
    expect(fromSaveFile(over, content, opts).player.xp).toBe(149);
    const max: SaveFile = { ...base, character: { ...base.character, level: 10, xp: 500 } };
    expect(fromSaveFile(max, content, opts).player.xp).toBe(0);
  });

  it("存档等级高于当前内容的满级：压到满级", () => {
    const low = contentWith((raw) => {
      const balance = raw.balance["global"] as { maxLevel: number; xpToNext: number[] };
      balance.maxLevel = 5;
      balance.xpToNext = [50, 100, 150, 200];
    });
    const file: SaveFile = { ...base, character: { ...base.character, level: 9, xp: 3 } };
    const state = fromSaveFile(file, low, opts);
    expect(state.player.level).toBe(5);
    expect(state.player.xp).toBe(0);
  });
});

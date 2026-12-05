import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LocalStorageSaveStore,
  SAVE_KEY,
  SAVE_KEY_BAK,
  SAVE_KEY_CORRUPT,
  SAVE_KEY_TMP,
  SaveError,
  applyMigrations,
  fromSaveFile,
  migrate,
  saveFileSchema,
  toSaveFile,
  type Migration,
  type SaveFile,
} from "../../../src/save";
import { step } from "../../../src/sim";
import { contentWith, fixtureContent, monsterOf, newGame } from "../helpers";
import { MemoryStorage } from "./memoryStorage";

const content = fixtureContent();
const v1Sample = JSON.parse(
  readFileSync(new URL("../../fixtures/saves/v1.json", import.meta.url), "utf8"),
) as SaveFile;
const NOW = new Date("2026-12-05T12:00:00.000Z");

function kindOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    if (e instanceof SaveError) return e.kind;
    throw e;
  }
  return "no-error";
}

describe("migrate", () => {
  it("当前版本的样本原样通过", () => {
    expect(migrate(structuredClone(v1Sample))).toEqual(v1Sample);
  });

  it("版本高于代码已知的最高版本：拒绝加载（newer）", () => {
    expect(kindOf(() => migrate({ ...v1Sample, schemaVersion: 2 }))).toBe("newer");
    expect(kindOf(() => migrate({ ...v1Sample, schemaVersion: 999 }))).toBe("newer");
  });

  it("不是对象、缺版本号、版本不是正整数：corrupt", () => {
    for (const raw of [
      null,
      5,
      "text",
      [],
      {},
      { schemaVersion: "1" },
      { schemaVersion: 0 },
      { schemaVersion: 1.5 },
    ]) {
      expect(kindOf(() => migrate(raw))).toBe("corrupt");
    }
  });

  it("内容不符合 Schema：corrupt，并说明哪一项不对", () => {
    const bad = [
      { ...v1Sample, character: { ...v1Sample.character, level: 99 } },
      { ...v1Sample, character: { ...v1Sample.character, level: "four" } },
      { ...v1Sample, character: { ...v1Sample.character, xp: -1 } },
      { ...v1Sample, character: { ...v1Sample.character, name: "" } },
      { ...v1Sample, character: { ...v1Sample.character, extra: 1 } },
      { ...v1Sample, savedAt: "yesterday" },
      { schemaVersion: 1, savedAt: v1Sample.savedAt },
    ];
    for (const raw of bad) expect(kindOf(() => migrate(raw))).toBe("corrupt");
    try {
      migrate({ ...v1Sample, character: { ...v1Sample.character, level: 99 } });
    } catch (e) {
      expect((e as Error).message).toContain("character.level");
    }
  });

  it("多步迁移按 from -> to 依次执行（假的 1 -> 2 -> 3 链条）", () => {
    const chain: Migration[] = [
      { from: 2, to: 3, run: (raw) => ({ ...(raw as object), schemaVersion: 3, c: true }) },
      { from: 1, to: 2, run: (raw) => ({ ...(raw as object), schemaVersion: 2, b: true }) },
    ];
    expect(applyMigrations({ schemaVersion: 1, a: true }, 1, 3, chain)).toEqual({
      schemaVersion: 3,
      a: true,
      b: true,
      c: true,
    });
    // 已经是目标版本：不迁移
    expect(applyMigrations({ schemaVersion: 3 }, 3, 3, chain)).toEqual({ schemaVersion: 3 });
  });

  it("缺少某一步迁移：corrupt", () => {
    const gap: Migration[] = [
      { from: 1, to: 2, run: (raw) => ({ ...(raw as object), schemaVersion: 2 }) },
    ];
    expect(kindOf(() => applyMigrations({ schemaVersion: 1 }, 1, 3, gap))).toBe("corrupt");
  });

  it("迁移函数没有写出新的 schemaVersion：corrupt", () => {
    const stuck: Migration[] = [{ from: 1, to: 2, run: (raw) => raw }];
    expect(kindOf(() => applyMigrations({ schemaVersion: 1 }, 1, 2, stuck))).toBe("corrupt");
  });

  it("migrate 用迁移表走到最新版后再做 Schema 校验", () => {
    // 迁移表为空、文件已是最新版：直接校验；校验不过就是 corrupt
    expect(kindOf(() => migrate({ schemaVersion: 1 }, []))).toBe("corrupt");
  });
});

describe("codec: toSaveFile / fromSaveFile", () => {
  it("往返：存档字段相等，战斗状态不存", () => {
    const state = newGame(content, { level: 3, xp: 20 });
    state.player.targetId = monsterOf(state).id;
    step(state, [{ type: "useSkill", skillId: "zap" }], content); // 产生冷却、仇恨、怪物受伤
    const file = toSaveFile(state, NOW);
    expect(file).toEqual({
      schemaVersion: 1,
      savedAt: "2026-12-05T12:00:00.000Z",
      character: { classId: "caster", name: "测试", level: 3, xp: 20 },
    });
    expect(saveFileSchema.safeParse(file).success).toBe(true);
    expect(JSON.stringify(file)).not.toContain("cooldown");

    const loaded = fromSaveFile(file, content, { mapId: "arena", seed: 5 });
    expect(loaded.player.level).toBe(3);
    expect(loaded.player.xp).toBe(20);
    expect(loaded.player.name).toBe("测试");
    expect(toSaveFile(loaded, NOW)).toEqual(file);
    // 世界重建：怪物回到刷新点满血，玩家在出生点，没有冷却
    expect(monsterOf(loaded).hp).toBe(100);
    expect(loaded.player.cooldowns).toEqual({});
    expect(loaded.player.pos).toEqual({ x: 2.5, y: 4.5 });
  });

  it("存档里的职业在内容里已不存在：SaveError，不崩溃", () => {
    const file: SaveFile = { ...v1Sample, character: { ...v1Sample.character, classId: "gone" } };
    expect(kindOf(() => fromSaveFile(file, content, { mapId: "arena", seed: 1 }))).toBe("corrupt");
  });

  it("经验超过本级所需（手改过）：压回合法范围；满级经验归零", () => {
    const over: SaveFile = {
      ...v1Sample,
      character: { ...v1Sample.character, level: 3, xp: 9999 },
    };
    expect(fromSaveFile(over, content, { mapId: "arena", seed: 1 }).player.xp).toBe(149);
    const max: SaveFile = { ...v1Sample, character: { ...v1Sample.character, level: 10, xp: 500 } };
    expect(fromSaveFile(max, content, { mapId: "arena", seed: 1 }).player.xp).toBe(0);
  });

  it("存档等级高于当前内容的满级：压到满级", () => {
    const low = contentWith((raw) => {
      const balance = raw.balance["global"] as { maxLevel: number; xpToNext: number[] };
      balance.maxLevel = 5;
      balance.xpToNext = [50, 100, 150, 200];
    });
    const file: SaveFile = { ...v1Sample, character: { ...v1Sample.character, level: 9, xp: 3 } };
    const state = fromSaveFile(file, low, { mapId: "arena", seed: 1 });
    expect(state.player.level).toBe(5);
    expect(state.player.xp).toBe(0);
  });
});

describe("LocalStorageSaveStore", () => {
  const file = v1Sample;

  it("没有存档：load 返回 null", async () => {
    expect(await new LocalStorageSaveStore(new MemoryStorage()).load()).toBeNull();
  });

  it("存了再读：往返相等；写完不留临时键", async () => {
    const storage = new MemoryStorage();
    const store = new LocalStorageSaveStore(storage);
    await store.save(file);
    expect(storage.data.has(SAVE_KEY_TMP)).toBe(false);
    expect(await store.load()).toEqual(file);
    expect(SAVE_KEY).toBe("yuanan.save.v1");
  });

  it("第二次保存时，上一份留作 .bak", async () => {
    const storage = new MemoryStorage();
    const store = new LocalStorageSaveStore(storage);
    await store.save(file);
    const second: SaveFile = { ...file, character: { ...file.character, level: 4 } };
    await store.save(second);
    expect(JSON.parse(storage.data.get(SAVE_KEY_BAK)!)).toEqual(file);
    expect((await store.load())?.character.level).toBe(4);
  });

  it("配额满（写临时键失败）：旧档原封不动，抛 storage 错误", async () => {
    const storage = new MemoryStorage();
    const store = new LocalStorageSaveStore(storage);
    await store.save(file);
    const before = storage.data.get(SAVE_KEY);
    storage.failKeys.add(SAVE_KEY_TMP);
    await expect(
      store.save({ ...file, character: { ...file.character, level: 9 } }),
    ).rejects.toMatchObject({
      kind: "storage",
    });
    expect(storage.data.get(SAVE_KEY)).toBe(before);
  });

  it("配额满（写主键失败）：旧档原封不动，临时键被清掉", async () => {
    const storage = new MemoryStorage();
    const store = new LocalStorageSaveStore(storage);
    await store.save(file);
    const before = storage.data.get(SAVE_KEY);
    storage.failKeys.add(SAVE_KEY);
    await expect(
      store.save({ ...file, character: { ...file.character, level: 9 } }),
    ).rejects.toBeInstanceOf(SaveError);
    expect(storage.data.get(SAVE_KEY)).toBe(before);
    expect(storage.data.has(SAVE_KEY_TMP)).toBe(false);
  });

  it("读回校验失败的内容不会写入主键", async () => {
    const storage = new MemoryStorage();
    const store = new LocalStorageSaveStore(storage);
    const invalid = { ...file, character: { ...file.character, level: 99 } } as SaveFile;
    await expect(store.save(invalid)).rejects.toMatchObject({ kind: "storage" });
    expect(storage.data.has(SAVE_KEY)).toBe(false);
  });

  it("存档损坏（不是 JSON）：保留原文到 .corrupt，主键不删，抛 corrupt 并带原文", async () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_KEY, "{not json");
    const store = new LocalStorageSaveStore(storage);
    await expect(store.load()).rejects.toMatchObject({ kind: "corrupt", raw: "{not json" });
    expect(storage.data.get(SAVE_KEY_CORRUPT)).toBe("{not json");
    expect(storage.data.get(SAVE_KEY)).toBe("{not json");
  });

  it("存档损坏（JSON 合法但内容不对）：同样保留原文", async () => {
    const storage = new MemoryStorage();
    const text = JSON.stringify({ ...file, character: { ...file.character, level: 99 } });
    storage.setItem(SAVE_KEY, text);
    await expect(new LocalStorageSaveStore(storage).load()).rejects.toMatchObject({
      kind: "corrupt",
    });
    expect(storage.data.get(SAVE_KEY_CORRUPT)).toBe(text);
  });

  it("存档来自更新版本：抛 newer，原文留在主键里，不动也不复制成损坏", async () => {
    const storage = new MemoryStorage();
    const text = JSON.stringify({ ...file, schemaVersion: 2, future: true });
    storage.setItem(SAVE_KEY, text);
    await expect(new LocalStorageSaveStore(storage).load()).rejects.toMatchObject({
      kind: "newer",
      raw: text,
    });
    expect(storage.data.get(SAVE_KEY)).toBe(text);
    expect(storage.data.has(SAVE_KEY_CORRUPT)).toBe(false);
  });

  it("另存损坏原文时配额也满了：仍然报告 corrupt，不崩溃", async () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_KEY, "garbage");
    storage.failKeys.add(SAVE_KEY_CORRUPT);
    await expect(new LocalStorageSaveStore(storage).load()).rejects.toMatchObject({
      kind: "corrupt",
    });
  });

  it("浏览器存储读取抛错：storage 错误", async () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {},
      removeItem: () => {},
    };
    await expect(new LocalStorageSaveStore(broken).load()).rejects.toMatchObject({
      kind: "storage",
    });
  });

  it("clear 删除主档、临时档、备份，保留 .corrupt", async () => {
    const storage = new MemoryStorage();
    storage.setItem(SAVE_KEY, "a");
    storage.setItem(SAVE_KEY_TMP, "b");
    storage.setItem(SAVE_KEY_BAK, "c");
    storage.setItem(SAVE_KEY_CORRUPT, "d");
    await new LocalStorageSaveStore(storage).clear();
    expect([...storage.data.keys()]).toEqual([SAVE_KEY_CORRUPT]);
  });
});

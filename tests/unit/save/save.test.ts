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
  migrate,
  type Migration,
  type SaveFile,
} from "../../../src/save";
import { MemoryStorage } from "./memoryStorage";

function sample(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../../fixtures/saves/${name}`, import.meta.url), "utf8"));
}
/** 旧版本（M1-01）的样本。 */
const v1Raw = sample("v1.json") as Record<string, unknown>;
/** 当前版本的样本。 */
const v2Sample = sample("v2.json") as SaveFile;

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
    expect(migrate(structuredClone(v2Sample))).toEqual(v2Sample);
  });

  it("v1 样本迁移到 v2：角色保留，其余按新角色补齐", () => {
    expect(migrate(structuredClone(v1Raw))).toEqual({
      schemaVersion: 2,
      savedAt: "2026-12-05T10:00:00.000Z",
      character: { classId: "caster", name: "旅人", level: 3, xp: 20, equipment: {} },
      inventory: { gold: 0, slots: Array.from({ length: 20 }, () => null) },
      quests: { active: [], completed: [] },
      world: { mapId: "lighthouse-bay", pos: null, flags: [], rngState: null },
    });
  });

  it("v1 样本内容不对：迁移后仍按 corrupt 报告", () => {
    const character = v1Raw["character"] as Record<string, unknown>;
    expect(kindOf(() => migrate({ ...v1Raw, character: { ...character, level: 99 } }))).toBe(
      "corrupt",
    );
    expect(kindOf(() => migrate({ schemaVersion: 1, savedAt: v1Raw["savedAt"] }))).toBe("corrupt");
  });

  it("版本高于代码已知的最高版本：拒绝加载（newer）", () => {
    expect(kindOf(() => migrate({ ...v2Sample, schemaVersion: 3 }))).toBe("newer");
    expect(kindOf(() => migrate({ ...v2Sample, schemaVersion: 999 }))).toBe("newer");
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
    const s = v2Sample;
    const bad = [
      { ...s, character: { ...s.character, level: 99 } },
      { ...s, character: { ...s.character, level: "four" } },
      { ...s, character: { ...s.character, xp: -1 } },
      { ...s, character: { ...s.character, name: "" } },
      { ...s, character: { ...s.character, extra: 1 } },
      { ...s, character: { ...s.character, equipment: { cape: s.character.equipment.weapon } } },
      { ...s, inventory: { ...s.inventory, slots: s.inventory.slots.slice(0, 19) } },
      { ...s, inventory: { ...s.inventory, gold: -5 } },
      {
        ...s,
        inventory: {
          ...s.inventory,
          slots: [{ defId: "x", quality: "epic" }, ...s.inventory.slots.slice(1)],
        },
      },
      {
        ...s,
        quests: {
          ...s.quests,
          active: [{ questId: "a", progress: { objectiveIndex: -1, count: 0 } }],
        },
      },
      { ...s, world: { ...s.world, pos: { x: "1", y: 2 } } },
      { ...s, world: { ...s.world, rngState: 1.5 } },
      { ...s, savedAt: "yesterday" },
      { schemaVersion: 2, savedAt: s.savedAt },
    ];
    for (const raw of bad) expect(kindOf(() => migrate(raw))).toBe("corrupt");
    try {
      migrate({ ...s, character: { ...s.character, level: 99 } });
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
    expect(kindOf(() => migrate({ schemaVersion: 2 }, []))).toBe("corrupt");
  });
});

describe("LocalStorageSaveStore", () => {
  const file = v2Sample;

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
    const text = JSON.stringify({ ...file, schemaVersion: 3, future: true });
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

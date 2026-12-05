import { SaveError } from "./errors";
import { migrate } from "./migrate";
import type { SaveFile } from "./schema";
import type { SaveStore } from "./SaveStore";

/** localStorage 的最小接口，测试里用内存版替身。 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 键里的 v1 是存储布局版本，不是文件内容版本（程序设计 §5.3）。 */
export const SAVE_KEY = "yuanan.save.v1";
export const SAVE_KEY_TMP = `${SAVE_KEY}.tmp`;
export const SAVE_KEY_BAK = `${SAVE_KEY}.bak`;
export const SAVE_KEY_CORRUPT = `${SAVE_KEY}.corrupt`;

export class LocalStorageSaveStore implements SaveStore {
  constructor(private readonly storage: StorageLike) {}

  load(): Promise<SaveFile | null> {
    return Promise.resolve().then(() => this.loadSync());
  }

  private loadSync(): SaveFile | null {
    let raw: string | null;
    try {
      raw = this.storage.getItem(SAVE_KEY);
    } catch (e) {
      throw new SaveError("storage", `无法读取浏览器存储：${String(e)}`);
    }
    if (raw === null) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.keepCorrupt(raw);
      throw new SaveError("corrupt", "存档不是有效的 JSON", raw);
    }
    try {
      return migrate(parsed);
    } catch (e) {
      if (e instanceof SaveError) {
        // 损坏的存档另存一份；过新的存档原样留在主键里，不动
        if (e.kind === "corrupt") this.keepCorrupt(raw);
        throw new SaveError(e.kind, e.message, raw);
      }
      throw e;
    }
  }

  /** 先写临时键并读回校验，通过后才动主键；主键的上一份留作 .bak。配额满时旧档不受影响。 */
  save(file: SaveFile): Promise<void> {
    return Promise.resolve().then(() => this.saveSync(file));
  }

  private saveSync(file: SaveFile): void {
    const text = JSON.stringify(file);
    try {
      this.storage.setItem(SAVE_KEY_TMP, text);
      const readBack = this.storage.getItem(SAVE_KEY_TMP);
      if (readBack !== text) throw new Error("读回的内容与写入的不一致");
      migrate(JSON.parse(readBack) as unknown);

      const previous = this.storage.getItem(SAVE_KEY);
      if (previous !== null) this.storage.setItem(SAVE_KEY_BAK, previous);
      this.storage.setItem(SAVE_KEY, text);
      this.storage.removeItem(SAVE_KEY_TMP);
    } catch (e) {
      try {
        this.storage.removeItem(SAVE_KEY_TMP);
      } catch {
        // 清理失败不影响报告原始错误
      }
      throw new SaveError("storage", `写入存档失败：${String(e)}`);
    }
  }

  clear(): Promise<void> {
    return Promise.resolve().then(() => {
      this.storage.removeItem(SAVE_KEY);
      this.storage.removeItem(SAVE_KEY_TMP);
      this.storage.removeItem(SAVE_KEY_BAK);
    });
  }

  private keepCorrupt(raw: string): void {
    try {
      this.storage.setItem(SAVE_KEY_CORRUPT, raw);
    } catch {
      // 另存失败（配额）不应掩盖"存档损坏"这个主要问题；主键里的原文仍在
    }
  }
}

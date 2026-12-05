import type { StorageLike } from "../../../src/save";

/** 内存版 Storage 替身。quota 是允许写入的总字符数（含键），超出时 setItem 抛错，像真的配额满。 */
export class MemoryStorage implements StorageLike {
  readonly data = new Map<string, string>();
  failWrites = false;
  /** 让第 n 次之后的 setItem 失败（n 从 0 起算，只对匹配 keyFilter 的键计数）。 */
  failKeys = new Set<string>();

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.failWrites || this.failKeys.has(key)) throw new Error("QuotaExceededError");
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}

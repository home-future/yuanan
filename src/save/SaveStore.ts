import type { SaveFile } from "./schema";

/** 存储接口。异步，M2 云存档才不用改签名（程序设计 §2.6）。 */
export interface SaveStore {
  /** 没有存档返回 null；存档损坏或版本过新抛 SaveError。 */
  load(): Promise<SaveFile | null>;
  save(file: SaveFile): Promise<void>;
  clear(): Promise<void>;
}

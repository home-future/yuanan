/**
 * 存档错误。kind：
 * - corrupt：JSON 损坏或内容不符合 Schema（原文由调用方保留，不删除）
 * - newer：存档来自更新的版本，拒绝加载，不覆盖
 * - storage：浏览器存储不可用或写入失败（例如配额满）
 */
export type SaveErrorKind = "corrupt" | "newer" | "storage";

export class SaveError extends Error {
  readonly kind: SaveErrorKind;
  /** 读到的存档原文（kind 为 corrupt / newer 时可能有），供导出。 */
  readonly raw: string | null;

  constructor(kind: SaveErrorKind, message: string, raw: string | null = null) {
    super(message);
    this.name = "SaveError";
    this.kind = kind;
    this.raw = raw;
  }
}

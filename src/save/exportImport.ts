import { SaveError } from "./errors";
import { migrate } from "./migrate";
import type { SaveFile } from "./schema";

/**
 * 存档的导出与导入（程序设计 §5.5）。导出的文本就是 SaveFile 的 JSON；
 * 导入走与读档相同的 migrate 路径，所以旧版本的导出文件也能导入，坏文件按同样的规则报错。
 * 这里只处理文本，不碰 DOM 和存储；下载和选文件在 client/ui。
 */

/** 导出文件的文本：带缩进的 JSON，方便用户自己看。 */
export function exportSaveText(file: SaveFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** 当地日期 YYYY-MM-DD。 */
function localDate(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 导出文件名 `yuanan-save-<日期>.json`，日期按玩家所在时区。 */
export function exportFileName(now: Date): string {
  return `yuanan-save-${localDate(now)}.json`;
}

/** 损坏存档原文的导出文件名。原文不一定是 JSON，所以用 .txt。 */
export function damagedExportFileName(now: Date): string {
  return `yuanan-save-${localDate(now)}-damaged.txt`;
}

/**
 * 把导入文件的文本变成最新版本的 SaveFile。
 * - 不是 JSON、内容不符合格式：SaveError("corrupt")
 * - 来自更新的版本：SaveError("newer")
 * 失败时什么都不写，当前存档不受影响。
 */
export function importSaveText(text: string): SaveFile {
  let parsed: unknown;
  try {
    // 去掉 BOM：有些编辑器另存时会加上
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new SaveError("corrupt", "文件不是有效的 JSON");
  }
  return migrate(parsed);
}

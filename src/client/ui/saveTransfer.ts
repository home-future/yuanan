import type { ContentDb } from "../../content";
import { SaveError, type SaveFile } from "../../save";

/**
 * 启动页"存档文件"一栏（导出 / 导入，程序设计 §5.5）的文字规则，不碰 DOM，单元测试直接测。
 */

/** 错误详情最多显示几个字符。 */
export const DETAIL_MAX = 80;

/** 导入失败时给玩家看的提示。所有失败都没有写入任何东西，提示里要说清楚当前存档没动。 */
export function importErrorText(content: ContentDb, error: unknown): string {
  const kind = error instanceof SaveError ? error.kind : "corrupt";
  const full = error instanceof Error ? error.message : String(error);
  // Schema 报错可能列出十几项，界面上只留开头，够判断是哪类问题
  const detail =
    Array.from(full).length > DETAIL_MAX
      ? `${Array.from(full).slice(0, DETAIL_MAX).join("")}…`
      : full;
  const key =
    kind === "newer"
      ? "ui.save.import.newer"
      : kind === "storage"
        ? "ui.save.import.failed"
        : "ui.save.import.corrupt";
  return content.text(key).replace("{detail}", detail);
}

/** 导入前的确认文字。导入会替换当前存档，有存档时写明会替换谁。 */
export function importConfirmText(
  content: ContentDb,
  imported: SaveFile,
  existing: SaveFile | null,
): string {
  const label = characterSummary(content, imported);
  if (!existing) return content.text("ui.save.import.confirm.empty").replace("{imported}", label);
  return content
    .text("ui.save.import.confirm.replace")
    .replace("{imported}", label)
    .replace("{current}", characterSummary(content, existing));
}

/** "名字（职业，等级 N）"，与"继续"按钮同一套格式但不带前缀。 */
function characterSummary(content: ContentDb, save: SaveFile): string {
  const { classId, name, level } = save.character;
  const cls = content.classes[classId];
  const className = cls ? content.text(cls.nameKey) : classId;
  return content
    .text("ui.save.character")
    .replace("{name}", name)
    .replace("{class}", className)
    .replace("{level}", String(level));
}

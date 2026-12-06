import type { ContentDb } from "../../content";
import type { RejectReason, ResourceKind } from "../../sim";

/** 被拒后技能栏那一格闪烁多久（ms）。 */
export const REJECT_FLASH_MS = 500;
/** 闪烁的半周期：亮 125 ms、暗 125 ms，500 ms 内闪两下。 */
const FLASH_HALF_PERIOD_MS = 125;

/**
 * commandRejected 的提示文字（程序设计 §6.6）。资源不足按职业资源说"法力不足""怒意不足"或"专注不足"；
 * 没有对应的资源专用文字时退回通用的 ui.reject.noResource。纯函数，可单测。
 */
export function rejectText(
  content: ContentDb,
  reason: RejectReason,
  resourceKind: ResourceKind | null,
): string {
  if (reason === "noResource" && resourceKind) {
    const key = `ui.reject.noResource.${resourceKind}`;
    if (key in content.strings) return content.text(key);
  }
  return content.text(`ui.reject.${reason}`);
}

/**
 * 技能栏这一格此刻是否处在闪烁的"亮"相位。flashUntilMs 是被拒时记下的结束时刻
 * （被拒时刻 + REJECT_FLASH_MS），从被拒那一刻起先亮后暗交替。
 */
export function rejectFlashOn(flashUntilMs: number | undefined, nowMs: number): boolean {
  if (flashUntilMs === undefined || nowMs >= flashUntilMs) return false;
  const elapsed = nowMs - (flashUntilMs - REJECT_FLASH_MS);
  return Math.floor(Math.max(0, elapsed) / FLASH_HALF_PERIOD_MS) % 2 === 0;
}

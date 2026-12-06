import type { PresentationDb } from "../../content";
import { ATLAS_IMAGES, ATLAS_JSON } from "../loadContent";

/** 图集里一帧的 CSS 背景（图集图片和帧的位置），给 HTML 窗口画图标用。找不到时返回 null。 */
export function frameBackground(view: PresentationDb, frame: string): string | null {
  const atlas = view.frameAtlas[frame];
  const url = atlas ? ATLAS_IMAGES[atlas] : undefined;
  const table = atlas
    ? (ATLAS_JSON[atlas] as
        { frames?: Record<string, { frame: { x: number; y: number } }> } | undefined)
    : undefined;
  const rect = table?.frames?.[frame]?.frame;
  if (!url || !rect) return null;
  return `url("${url}") -${rect.x}px -${rect.y}px no-repeat`;
}

import type { ContentDb } from "./ContentDb";
import type { PresentationDb } from "./presentation";
import { atlasManifestSchema, atlasSchema } from "./schema";
import { UI_FRAMES } from "./uiFrames";

/**
 * 图集清单检查（程序设计 §4.2-3"所有 iconId / 精灵 id → 图集清单"，M1-26 验收 2）：
 * - assets/game/atlas.json 符合 Schema；清单里的图集和 assets/game/atlas/*.json 一一对应，帧数、尺寸与帧表一致；
 * - 打包产物引用的每一帧（精灵所在图集、技能与装备图标、特效与粒子帧、地图道具与贴花、界面框）
 *   都在清单列出的图集里；
 * - 被引用的帧不能是占位图形：图集在清单里标了 `placeholder: true`，或帧名以 `placeholder/` 开头。
 */

/** 占位图形帧名的前缀。 */
export const PLACEHOLDER_PREFIX = "placeholder/";

/** 一处引用：where 用于报错，atlas 与 frame 二选一。 */
export type FrameRef = { where: string; frame: string } | { where: string; atlas: string };

/** 打包产物里引用到的全部帧和图集。 */
export function presentationFrameRefs(view: PresentationDb, content: ContentDb): FrameRef[] {
  const refs: FrameRef[] = [];
  for (const sprite of Object.values(view.sprites)) {
    refs.push({ where: `sprites/${sprite.id}.json`, atlas: sprite.atlas });
    if (sprite.portraitFrame)
      refs.push({ where: `sprites/${sprite.id}.json 头像`, frame: sprite.portraitFrame });
  }
  for (const skill of Object.values(content.skills))
    refs.push({ where: `skills/${skill.id}.json 图标`, frame: skill.iconId });
  for (const item of Object.values(content.items))
    refs.push({ where: `items/${item.id}.json 图标`, frame: item.iconId });
  for (const def of Object.values(view.vfx)) {
    const where = `vfx/skills/${def.id}.json`;
    if (def.projectile?.frame) refs.push({ where, frame: def.projectile.frame });
    if (def.groundMark?.frame) refs.push({ where, frame: def.groundMark.frame });
  }
  for (const preset of Object.values(view.particles))
    refs.push({ where: `vfx/particles/${preset.id}.json`, frame: preset.frame });
  for (const [mapId, map] of Object.entries(view.renderMaps)) {
    for (const prop of map.props)
      refs.push({ where: `maps/${mapId}.json ${prop.layer}`, frame: prop.frame });
    for (const decal of map.decals)
      refs.push({ where: `maps/${mapId}.json decals`, frame: decal.frame });
  }
  for (const [name, frame] of Object.entries(UI_FRAMES))
    refs.push({ where: `界面框 UI_FRAMES.${name}`, frame });
  return refs;
}

export interface AtlasManifestInput {
  /** assets/game/atlas.json 的内容；文件不存在时为 null。 */
  manifest: unknown;
  /** 图集 key -> assets/game/atlas/<key>.json 的内容。 */
  atlases: Record<string, unknown>;
  refs: FrameRef[];
}

export function checkAtlasManifest(input: AtlasManifestInput): string[] {
  const errors: string[] = [];
  if (input.manifest === null) return ["缺少图集清单 assets/game/atlas.json"];
  const parsed = atlasManifestSchema.safeParse(input.manifest);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const where = issue.path.length > 0 ? issue.path.join(".") : "(根)";
      errors.push(`assets/game/atlas.json: ${where}: ${issue.message}`);
    }
    return errors;
  }
  const listed = parsed.data.atlases;

  const frameAtlas = new Map<string, string>();
  for (const [key, raw] of Object.entries(input.atlases)) {
    const entry = listed[key];
    if (!entry) {
      errors.push(`图集 assets/game/atlas/${key}.json 不在图集清单 assets/game/atlas.json 里`);
      continue;
    }
    const atlas = atlasSchema.safeParse(raw);
    if (!atlas.success) continue; // 格式错误由 validatePresentation 报告
    const frames = Object.keys(atlas.data.frames);
    if (frames.length !== entry.frameCount) {
      errors.push(
        `图集清单里 ${key} 的 frameCount 是 ${entry.frameCount}，帧表里有 ${frames.length} 帧`,
      );
    }
    const size = atlas.data.meta.size;
    if (size.w !== entry.width || size.h !== entry.height) {
      errors.push(
        `图集清单里 ${key} 是 ${entry.width}×${entry.height}，帧表 meta.size 是 ${size.w}×${size.h}`,
      );
    }
    for (const f of frames) frameAtlas.set(f, key);
  }
  for (const key of Object.keys(listed)) {
    if (!(key in input.atlases))
      errors.push(`图集清单列出的 ${key} 没有帧表 assets/game/atlas/${key}.json`);
  }

  const isPlaceholderAtlas = (key: string): boolean => listed[key]?.placeholder === true;
  for (const ref of input.refs) {
    if ("atlas" in ref) {
      if (!listed[ref.atlas]) {
        errors.push(`${ref.where}: 图集 "${ref.atlas}" 不在图集清单里`);
      } else if (isPlaceholderAtlas(ref.atlas)) {
        errors.push(`${ref.where}: 引用了占位图形的图集 "${ref.atlas}"`);
      }
      continue;
    }
    const key = frameAtlas.get(ref.frame);
    if (!key) {
      errors.push(`${ref.where}: 帧 "${ref.frame}" 不在图集清单列出的任何图集里`);
    } else if (ref.frame.startsWith(PLACEHOLDER_PREFIX) || isPlaceholderAtlas(key)) {
      errors.push(`${ref.where}: 引用了占位图形 "${ref.frame}"（图集 ${key}）`);
    }
  }
  return errors;
}

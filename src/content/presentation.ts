import type { ContentDb } from "./ContentDb";
import {
  ANIM_NAMES,
  DIR8,
  MAX_FLIGHT_MS,
  MIRRORED_DIRS,
  atlasSchema,
  particlePresetSchema,
  spriteSchema,
  vfxSchema,
  type AnimName,
  type AtlasJson,
  type Dir8,
  type ParticlePreset,
  type SpriteDef,
  type VfxDef,
} from "./schema";
import { convertTiledRender, type RenderMapData } from "./tiled";

/**
 * 未校验的表现层内容（ADR 0009）。键是文件名（不含扩展名）；
 * atlases 的键是图集 key，值是 assets/game/atlas/<key>.json 的内容；maps 是 Tiled 原始 JSON。
 */
export interface RawPresentation {
  sprites: Record<string, unknown>;
  vfx: Record<string, unknown>;
  particles: Record<string, unknown>;
  atlases: Record<string, unknown>;
  maps: Record<string, unknown>;
}

export interface PresentationDb {
  readonly sprites: Readonly<Record<string, SpriteDef>>;
  readonly vfx: Readonly<Record<string, VfxDef>>;
  readonly particles: Readonly<Record<string, ParticlePreset>>;
  readonly renderMaps: Readonly<Record<string, RenderMapData>>;
  /** 帧名 -> 所在图集 key。 */
  readonly frameAtlas: Readonly<Record<string, string>>;
}

export type PresentationResult =
  | { ok: true; db: PresentationDb; errors: []; warnings: string[] }
  | { ok: false; db: null; errors: string[]; warnings: string[] };

/** 帧名约定：`<spriteId>/<anim>/<dir>/<nn>`，nn 从 00 开始，两位数（程序设计 §2.6）。 */
export function frameName(spriteId: string, anim: AnimName, dir: Dir8, index: number): string {
  return `${spriteId}/${anim}/${dir}/${String(index).padStart(2, "0")}`;
}

/** 精灵实际有帧的方向：mirrored 时 5 个，否则 8 个。 */
export function renderedDirs(sprite: SpriteDef): readonly Dir8[] {
  return sprite.mirrored ? MIRRORED_DIRS : DIR8;
}

/** 职业与怪物要五种动画；其余（NPC）至少 idle、walk。 */
const COMBATANT_ANIMS: readonly AnimName[] = ANIM_NAMES;
const NPC_ANIMS: readonly AnimName[] = ["idle", "walk"];

function parseFiles<T extends { id: string }>(
  kind: string,
  schema: {
    safeParse(
      v: unknown,
    ):
      | { success: true; data: T }
      | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
  },
  raw: Record<string, unknown>,
  errors: string[],
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [file, value] of Object.entries(raw)) {
    const result = schema.safeParse(value);
    if (!result.success) {
      for (const issue of result.error.issues) {
        const where = issue.path.length > 0 ? issue.path.join(".") : "(根)";
        errors.push(`${kind}/${file}.json: ${where}: ${issue.message}`);
      }
      continue;
    }
    if (result.data.id !== file) {
      errors.push(`${kind}/${file}.json: 文件名与 id 不一致（id 是 "${result.data.id}"）`);
      continue;
    }
    out[file] = result.data;
  }
  return out;
}

/** 精灵、动画帧、特效、粒子预设、图集帧名与墙格碰撞的检查（程序设计 §4.2 第 3 条的表现层部分）。 */
export function validatePresentation(raw: RawPresentation, content: ContentDb): PresentationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const sprites = parseFiles<SpriteDef>("sprites", spriteSchema, raw.sprites, errors);
  const vfx = parseFiles<VfxDef>("vfx/skills", vfxSchema, raw.vfx, errors);
  const particles = parseFiles<ParticlePreset>(
    "vfx/particles",
    particlePresetSchema,
    raw.particles,
    errors,
  );

  const atlases: Record<string, AtlasJson> = {};
  const frameAtlas: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw.atlases)) {
    const parsed = atlasSchema.safeParse(value);
    if (!parsed.success) {
      errors.push(`assets/game/atlas/${key}.json: 不是 Phaser JSON 图集（hash 格式）`);
      continue;
    }
    atlases[key] = parsed.data;
    for (const name of Object.keys(parsed.data.frames)) {
      const other = frameAtlas[name];
      if (other) errors.push(`帧名 "${name}" 同时出现在图集 ${other} 和 ${key} 里`);
      else frameAtlas[name] = key;
    }
  }
  const hasFrame = (name: string): boolean => name in frameAtlas;

  // 职业、怪物 -> 精灵；要求的动画
  const required = new Map<string, readonly AnimName[]>();
  const refer = (where: string, spriteId: string, anims: readonly AnimName[]): void => {
    if (!(spriteId in sprites)) {
      errors.push(`${where}: 引用了不存在的精灵 "${spriteId}"`);
      return;
    }
    required.set(spriteId, anims);
  };
  for (const cls of Object.values(content.classes)) {
    refer(`classes/${cls.id}.json`, cls.spriteId, COMBATANT_ANIMS);
  }
  for (const monster of Object.values(content.monsters)) {
    refer(`monsters/${monster.id}.json`, monster.spriteId, COMBATANT_ANIMS);
  }
  // NPC -> 精灵；至少 idle、walk（护送任务里 NPC 要走路）。和职业、怪物共用的精灵仍要五种。
  for (const npc of Object.values(content.npcs)) {
    if (required.has(npc.spriteId)) continue;
    refer(`npcs/${npc.id}.json`, npc.spriteId, NPC_ANIMS);
  }

  for (const sprite of Object.values(sprites)) {
    const where = `sprites/${sprite.id}.json`;
    const atlas = atlases[sprite.atlas];
    if (!atlas) {
      errors.push(
        `${where}: 图集 "${sprite.atlas}" 不存在（assets/game/atlas/${sprite.atlas}.json）`,
      );
      continue;
    }
    for (const anim of required.get(sprite.id) ?? NPC_ANIMS) {
      if (!sprite.anims[anim]) errors.push(`${where}: 缺少动画 "${anim}"`);
    }
    for (const anim of ANIM_NAMES) {
      const spec = sprite.anims[anim];
      if (!spec) continue;
      for (const dir of renderedDirs(sprite)) {
        const missing: string[] = [];
        for (let i = 0; i < spec.frames; i++) {
          const name = frameName(sprite.id, anim, dir, i);
          if (!(name in atlas.frames)) missing.push(name);
        }
        if (missing.length > 0) {
          errors.push(
            `${where}: 动画 ${anim} 方向 ${dir} 缺 ${missing.length} 帧（如 "${missing[0]}"），图集 ${sprite.atlas}`,
          );
        }
      }
    }
    if (sprite.portraitFrame && !(sprite.portraitFrame in atlas.frames)) {
      errors.push(`${where}: 头像帧 "${sprite.portraitFrame}" 不在图集 ${sprite.atlas} 里`);
    }
  }

  // 技能 -> 图标、VfxDef
  for (const skill of Object.values(content.skills)) {
    if (!hasFrame(skill.iconId)) {
      errors.push(`skills/${skill.id}.json: 图标 "${skill.iconId}" 不在任何图集里`);
    }
    if (!(skill.id in vfx)) {
      errors.push(`skills/${skill.id}.json: 缺少特效定义 content/vfx/skills/${skill.id}.json`);
    }
  }
  // 装备 -> 图标（背包、装备栏用）
  for (const item of Object.values(content.items)) {
    if (!hasFrame(item.iconId)) {
      errors.push(`items/${item.id}.json: 图标 "${item.iconId}" 不在任何图集里`);
    }
  }
  const particle = (where: string, id: string | undefined): void => {
    if (id !== undefined && !(id in particles)) {
      errors.push(`${where}: 引用了不存在的粒子预设 "${id}"`);
    }
  };
  const frame = (where: string, name: string | undefined): void => {
    if (name !== undefined && !hasFrame(name)) errors.push(`${where}: 帧 "${name}" 不在任何图集里`);
  };
  for (const def of Object.values(vfx)) {
    const where = `vfx/skills/${def.id}.json`;
    if (!(def.id in content.skills)) errors.push(`${where}: 没有 id 为 "${def.id}" 的技能`);
    particle(where, def.castLoop);
    particle(where, def.projectile?.trail);
    particle(where, def.impact?.particles);
    frame(where, def.projectile?.frame);
    frame(where, def.groundMark?.frame);
    if (def.projectile && def.projectile.flightMs > MAX_FLIGHT_MS) {
      errors.push(
        `${where}: projectile.flightMs 是 ${def.projectile.flightMs}，上限 ${MAX_FLIGHT_MS}`,
      );
    }
  }
  for (const preset of Object.values(particles)) {
    frame(`vfx/particles/${preset.id}.json`, preset.frame);
  }

  // 地图：walls 每格都是碰撞格；props 不是时只警告
  const renderMaps: Record<string, RenderMapData> = {};
  for (const [file, value] of Object.entries(raw.maps)) {
    const where = `maps/${file}.json`;
    const result = convertTiledRender(value);
    if (!result.ok) {
      for (const e of result.errors) errors.push(`${where}: ${e}`);
      continue;
    }
    renderMaps[file] = result.render;
    const map = content.maps[file];
    if (!map) continue;
    for (const prop of result.render.props) {
      const solid = map.tiles[prop.cell.y]?.[prop.cell.x] === "#";
      frame(`${where} ${prop.layer} (${prop.cell.x}, ${prop.cell.y})`, prop.frame);
      if (solid) continue;
      const msg = `${where}: ${prop.layer} 图层 (${prop.cell.x}, ${prop.cell.y}) 在 collision 图层上是可走格`;
      if (prop.layer === "walls") errors.push(msg);
      else warnings.push(msg);
    }
    for (const decal of result.render.decals) {
      frame(`${where} decals (${decal.cell.x}, ${decal.cell.y})`, decal.frame);
    }
  }

  if (errors.length > 0) return { ok: false, db: null, errors, warnings };
  return {
    ok: true,
    db: { sprites, vfx, particles, renderMaps, frameAtlas },
    errors: [],
    warnings,
  };
}

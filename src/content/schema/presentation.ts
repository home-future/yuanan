import { z } from "zod";
import { contentId } from "./common";

/**
 * 表现层数据（ADR 0009、程序设计 §2.6）。只给客户端用，规则层不读取。
 */

/** 屏幕 8 方向，n = 屏幕正上。顺序为从 e 开始顺时针（屏幕 y 向下）。 */
export const DIR8 = ["e", "se", "s", "sw", "w", "nw", "n", "ne"] as const;
export type Dir8 = (typeof DIR8)[number];

/** mirrored 精灵实际渲染的 5 个方向；sw、w、nw 由 se、e、ne 水平翻转得到。 */
export const MIRRORED_DIRS = ["s", "se", "e", "ne", "n"] as const satisfies readonly Dir8[];

export const ANIM_NAMES = ["idle", "walk", "cast", "hit", "death"] as const;
export type AnimName = (typeof ANIM_NAMES)[number];

const animSpec = z.strictObject({
  frames: z.number().int().positive(),
  frameRate: z.number().positive(),
  loop: z.boolean(),
});

export const spriteSchema = z.strictObject({
  id: contentId,
  /** 图集 key，对应 assets/game/atlas/<atlas>.json。 */
  atlas: contentId,
  /** true：只有 s、se、e、ne、n 五个方向的帧，其余水平翻转。 */
  mirrored: z.boolean(),
  /** 脚底点在帧内的归一化位置（帧格 = 打包前的源尺寸）。 */
  anchor: z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
  scale: z.number().positive(),
  /** 椭圆阴影半径，像素。 */
  shadow: z.strictObject({ rx: z.number().positive(), ry: z.number().positive() }),
  /** 点选区域，像素，底边中点在脚底点。 */
  hitArea: z.strictObject({ w: z.number().positive(), h: z.number().positive() }),
  anims: z.strictObject({
    idle: animSpec.optional(),
    walk: animSpec.optional(),
    cast: animSpec.optional(),
    hit: animSpec.optional(),
    death: animSpec.optional(),
  }),
  /** 头像框用的帧名。 */
  portraitFrame: z.string().min(1).optional(),
});
export type SpriteDef = z.infer<typeof spriteSchema>;

const range = z.tuple([z.number().nonnegative(), z.number().nonnegative()]);

/** Phaser 粒子配置的受限子集（content/vfx/particles/<id>.json）。 */
export const particlePresetSchema = z.strictObject({
  id: contentId,
  /** 帧名。全部图集里的帧名唯一，客户端按帧名找到所在图集。 */
  frame: z.string().min(1),
  lifespanMs: range,
  speed: range,
  scale: z.strictObject({ start: z.number().nonnegative(), end: z.number().nonnegative() }),
  alpha: z.strictObject({
    start: z.number().min(0).max(1),
    end: z.number().min(0).max(1),
  }),
  tint: z.array(z.number().int().min(0).max(0xffffff)).min(1).optional(),
  /** 一次发射（或持续发射时每 100 ms）多少个。 */
  quantity: z.number().int().positive(),
  blend: z.enum(["normal", "add"]),
  maxAlive: z.number().int().positive(),
});
export type ParticlePreset = z.infer<typeof particlePresetSchema>;

/** 弹道飞行的上限（ADR 0009：血条最多比规则层晚 300 ms）。 */
export const MAX_FLIGHT_MS = 300;

/** 每个技能一份（content/vfx/skills/<skillId>.json），可以只有 id。 */
export const vfxSchema = z.strictObject({
  id: contentId,
  castLoop: contentId.optional(),
  projectile: z
    .strictObject({
      frame: z.string().min(1),
      /** 上限 MAX_FLIGHT_MS，由 content:check 报出可读的错误。 */
      flightMs: z.number().positive(),
      arcPx: z.number().nonnegative(),
      trail: contentId.optional(),
    })
    .optional(),
  impact: z.strictObject({ particles: contentId, flash: z.boolean() }).optional(),
  groundMark: z
    .strictObject({ frame: z.string().min(1), durationMs: z.number().positive() })
    .optional(),
});
export type VfxDef = z.infer<typeof vfxSchema>;

/** Phaser JSON 图集（hash 格式）里校验要用的部分。 */
export const atlasSchema = z.object({
  frames: z.record(
    z.string(),
    z.object({
      frame: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
    }),
  ),
  meta: z.object({ image: z.string(), size: z.object({ w: z.number(), h: z.number() }) }),
});
export type AtlasJson = z.infer<typeof atlasSchema>;

/** 图集清单 assets/game/atlas.json：key -> 文件与字节数。 */
export const atlasManifestSchema = z.strictObject({
  atlases: z.record(
    contentId,
    z.strictObject({
      json: z.string().min(1),
      image: z.string().min(1),
      imageBytes: z.number().int().nonnegative(),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
      frameCount: z.number().int().nonnegative(),
      /** 程序生成的临时占位图形（M1-26）：打包产物不得引用它，content:check 检查。 */
      placeholder: z.boolean().optional(),
    }),
  ),
});
export type AtlasManifest = z.infer<typeof atlasManifestSchema>;

/**
 * pnpm assets:render —— 渲染 M1 切片的全部素材并打包图集（ADR 0009 管线的本机替代实现，见 docs/art-pipeline.md）。
 *
 * 输出：
 *   assets/game/atlas/<key>.{png,json}   Phaser JSON 图集
 *   assets/game/tiles/shore-ground.png   地面图块集（Tiled 的 ground 图层用）
 *   assets/game/atlas.json               图集清单
 *   content/sprites/<id>.json            精灵定义（帧数与渲染参数一致）
 *   assets/LICENSES.csv                  台账（全部为 project 授权的程序生成素材）
 * 结果是确定的：同一份脚本每次输出逐字节相同。
 */
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ANIM_NAMES,
  MIRRORED_DIRS,
  DIR8,
  UI_FRAMES,
  UI_PANEL_SIZE,
  type AnimName,
  type Dir8,
} from "../../../src/content";
import { createImage, encodePng, packAtlas, type Image } from "./image";
import {
  ANIM_SPECS,
  barnacleBrute,
  bayProp,
  caveFlitter,
  COLORS,
  kelpShambler,
  mistMage,
  NPC_IDS,
  npcModel,
  rockWall,
  rustAnchor,
  tideCrawler,
  tideHunter,
  tideSeer,
  tideWarden,
} from "./models";
import { outline, render, type Model } from "./render";

const root = new URL("../../../", import.meta.url);
const out = (rel: string): string => fileURLToPath(new URL(rel, root));
const write = (rel: string, data: string | Uint8Array): void => {
  mkdirSync(dirname(out(rel)), { recursive: true });
  writeFileSync(out(rel), data);
};

/** 屏幕方向的中心角（e = 0，顺时针 45°）对应的规则层朝向角。 */
function yawFor(dir: Dir8): number {
  const theta = (DIR8.indexOf(dir) * Math.PI) / 4;
  const sx = Math.cos(theta) / 32;
  const sy = Math.sin(theta) / 16;
  return Math.atan2((sy - sx) / 2, (sx + sy) / 2);
}

const FRAME = { w: 128, h: 128, anchorX: 64, anchorY: 112 };

interface SpriteJob {
  id: string;
  model: (anim: AnimName, t: number, yaw: number) => Model;
  shadow: { rx: number; ry: number };
  hitArea: { w: number; h: number };
  portrait: { zoom: number; focusZ: number };
  /** 要渲染的动画，默认五种都要；NPC 只要 idle、walk（ADR 0009）。 */
  anims?: readonly AnimName[];
}

const SPRITES: SpriteJob[] = [
  {
    id: "mist-mage",
    model: mistMage,
    shadow: { rx: 18, ry: 8 },
    hitArea: { w: 40, h: 76 },
    portrait: { zoom: 2.6, focusZ: 1.32 },
  },
  {
    id: "tide-warden",
    model: tideWarden,
    shadow: { rx: 20, ry: 9 },
    hitArea: { w: 46, h: 76 },
    portrait: { zoom: 2.6, focusZ: 1.34 },
  },
  {
    id: "tide-hunter",
    model: tideHunter,
    shadow: { rx: 18, ry: 8 },
    hitArea: { w: 42, h: 74 },
    portrait: { zoom: 2.6, focusZ: 1.3 },
  },
  {
    id: "tide-crawler",
    model: tideCrawler,
    shadow: { rx: 30, ry: 13 },
    hitArea: { w: 72, h: 44 },
    portrait: { zoom: 2.0, focusZ: 0.42 },
  },
  // M1-08：普通怪与精英怪
  {
    id: "kelp-shambler",
    model: kelpShambler,
    shadow: { rx: 26, ry: 12 },
    hitArea: { w: 56, h: 60 },
    portrait: { zoom: 2.2, focusZ: 0.8 },
  },
  {
    id: "cave-flitter",
    model: caveFlitter,
    shadow: { rx: 20, ry: 9 },
    hitArea: { w: 64, h: 64 },
    portrait: { zoom: 2.4, focusZ: 0.95 },
  },
  {
    id: "barnacle-brute",
    model: barnacleBrute,
    shadow: { rx: 40, ry: 17 },
    hitArea: { w: 92, h: 56 },
    portrait: { zoom: 1.6, focusZ: 0.55 },
  },
  {
    id: "tide-seer",
    model: tideSeer,
    shadow: { rx: 18, ry: 8 },
    hitArea: { w: 40, h: 76 },
    portrait: { zoom: 2.6, focusZ: 1.3 },
  },
  // M1-09：首领
  {
    id: "rust-anchor",
    model: rustAnchor,
    shadow: { rx: 30, ry: 13 },
    hitArea: { w: 64, h: 108 },
    portrait: { zoom: 1.8, focusZ: 1.95 },
  },
  // M1-14：NPC，只有待机和行走
  ...NPC_IDS.map((id): SpriteJob => ({
    id: `npc-${id}`,
    model: npcModel(id),
    shadow: { rx: 18, ry: 8 },
    hitArea: { w: 42, h: 76 },
    portrait: { zoom: 2.6, focusZ: 1.32 },
    anims: ["idle", "walk"],
  })),
];

function renderSprite(job: SpriteJob): { frames: { name: string; img: Image }[]; ms: number } {
  const start = performance.now();
  const frames: { name: string; img: Image }[] = [];
  for (const anim of job.anims ?? ANIM_NAMES) {
    const spec = ANIM_SPECS[anim];
    for (const dir of MIRRORED_DIRS) {
      for (let i = 0; i < spec.frames; i++) {
        // 不循环的动画最后一帧停在终点姿势
        const t = spec.loop ? i / spec.frames : i / Math.max(1, spec.frames - 1);
        const img = render(job.model(anim, Math.min(t, 0.999), yawFor(dir)), FRAME);
        frames.push({ name: `${job.id}/${anim}/${dir}/${String(i).padStart(2, "0")}`, img });
      }
    }
  }
  const portrait = render(job.model("idle", 0, yawFor("se")), {
    w: 56,
    h: 56,
    anchorX: 28,
    anchorY: 30,
    zoom: job.portrait.zoom,
    focusZ: job.portrait.focusZ,
  });
  frames.push({ name: `${job.id}/portrait`, img: portrait });
  return { frames, ms: performance.now() - start };
}

// ---- 2D 小工具：粒子贴图、弹道、图标、地面图块 ----

function put(img: Image, x: number, y: number, c: number, a: number): void {
  if (x < 0 || y < 0 || x >= img.w || y >= img.h || a <= 0) return;
  const i = (y * img.w + x) * 4;
  const src = Math.min(1, a);
  const dst = (img.data[i + 3] ?? 0) / 255;
  const outA = src + dst * (1 - src);
  const mix = (s: number, d: number): number => (s * src + d * dst * (1 - src)) / (outA || 1);
  img.data[i] = mix((c >> 16) & 255, img.data[i] ?? 0);
  img.data[i + 1] = mix((c >> 8) & 255, img.data[i + 1] ?? 0);
  img.data[i + 2] = mix(c & 255, img.data[i + 2] ?? 0);
  img.data[i + 3] = outA * 255;
}

function softDot(size: number, color: number, hard = 0): Image {
  const img = createImage(size, size);
  const r = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - r, y + 0.5 - r) / r;
      if (d < 1) put(img, x, y, color, d < hard ? 1 : (1 - d) / (1 - hard));
    }
  }
  return img;
}

function shard(): Image {
  const img = createImage(28, 12);
  for (let y = 0; y < 12; y++) {
    for (let x = 0; x < 28; x++) {
      const half = 6 * (1 - Math.abs(x - 16) / (x < 16 ? 16 : 12));
      const dy = Math.abs(y + 0.5 - 6);
      if (dy < half) put(img, x, y, dy < half * 0.4 ? 0xeefaff : 0x7fd0f2, 1);
    }
  }
  outline(img, 0x1d4a66);
  return img;
}

/** 箭矢：细杆、三角箭头、尾羽，朝 +x。 */
function arrow(): Image {
  const img = createImage(30, 9);
  for (let x = 3; x < 24; x++) put(img, x, 4, 0xc8a77a, 1);
  for (let x = 23; x < 30; x++) {
    const half = (29 - x) * 0.6;
    for (let y = 0; y < 9; y++) if (Math.abs(y - 4) <= half) put(img, x, y, 0xdfe7ea, 1);
  }
  for (let x = 0; x < 6; x++) {
    put(img, x, 2 + (x >> 2), 0xf2f7f9, 1);
    put(img, x, 6 - (x >> 2), 0xf2f7f9, 1);
  }
  outline(img, 0x2a2016);
  return img;
}

/** 绊索陷阱的地面标记：一圈木桩加中间交叉的绳索，64×32 的地面菱形里。 */
function tripwireMark(): Image {
  const img = createImage(64, 32);
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 64; x++) {
      const d = Math.hypot((x + 0.5 - 32) / 26, (y + 0.5 - 16) / 13);
      if (d < 1 && d > 0.82) put(img, x, y, 0xf2c14e, 0.55);
      const u = (x + 0.5 - 32) / 26;
      const v = (y + 0.5 - 16) / 13;
      if (d < 0.85 && (Math.abs(u - v) < 0.07 || Math.abs(u + v) < 0.07))
        put(img, x, y, 0xe8e0cc, 0.9);
    }
  for (const [cx, cy] of [
    [10, 16],
    [54, 16],
    [32, 5],
    [32, 27],
  ] as const) {
    for (let y = -3; y <= 1; y++)
      for (let x = -1; x <= 1; x++) put(img, cx + x, cy + y, 0x6b4a32, 1);
  }
  return img;
}

/**
 * NPC 头顶的任务标记（M1-20），22×34：可接取是暖黄色"!"，可交付是暖黄色"?"，进行中是灰色"?"。
 * 两种形状不同，不只靠颜色区分；上半边加一道高光，外加深色描边，在沙地和墙前都看得清。
 */
function questMarker(kind: "available" | "ready" | "active"): Image {
  const img = createImage(22, 34);
  const [base, light] = kind === "active" ? [0x8f9aa2, 0xc8d0d5] : [0xf2c14e, 0xffe9a8];
  const inShape = (x: number, y: number): boolean => {
    // 底下的圆点两种标记共用
    if (Math.hypot(x - 11, y - 28.5) < 3.2) return true;
    if (kind === "available") {
      // 上宽下窄的竖条，两端圆头
      if (y < 3 || y > 22) return Math.hypot(x - 11, y - (y < 3 ? 3 : 22)) < (y < 3 ? 3.4 : 2.2);
      const half = 3.4 - ((y - 3) / 19) * 1.2;
      return Math.abs(x - 11) < half;
    }
    // "?"：上半圆环（去掉左下四分之一），接一段竖杆
    const d = Math.hypot(x - 11, y - 10);
    const ring = d > 4 && d < 8 && !(y > 10 && x < 11);
    const stem = Math.abs(x - 12) < 2.2 && y >= 16 && y <= 23;
    return ring || stem;
  };
  for (let y = 0; y < 34; y++)
    for (let x = 0; x < 22; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      if (inShape(px, py)) put(img, x, y, py < 14 && px < 12 ? light : base, 1);
    }
  outline(img, 0x17212a);
  return img;
}

function noise(x: number, y: number, s: number): number {
  const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
  return v - Math.floor(v);
}

/** 地面图块：64×32 菱形，带细碎颗粒与上沿高光。 */
function groundTile(base: number, speck: number, seed: number, wet = false): Image {
  const img = createImage(64, 32);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 64; x++) {
      const inside = Math.abs(x + 0.5 - 32) / 32 + Math.abs(y + 0.5 - 16) / 16 <= 1.0001;
      if (!inside) continue;
      const n = noise(x, y, seed);
      let c = base;
      if (n > 0.93) c = speck;
      if (wet && noise(Math.floor(x / 6), Math.floor(y / 3), seed + 9) > 0.7) c = 0x9fb0a8;
      put(img, x, y, c, 1);
    }
  }
  return img;
}

function decal(kind: "shell" | "weed" | "puddle"): Image {
  const img = createImage(64, 32);
  if (kind === "puddle") {
    for (let y = 0; y < 32; y++)
      for (let x = 0; x < 64; x++) {
        const d = Math.hypot((x - 32) / 20, (y - 16) / 8);
        if (d < 1) put(img, x, y, d < 0.7 ? 0x6f95a6 : 0x8fb0bd, 0.7);
      }
  } else if (kind === "shell") {
    for (const [cx, cy, c] of [
      [24, 14, 0xf0e2c8],
      [38, 19, 0xe8c9b0],
    ] as const) {
      for (let y = -3; y <= 3; y++)
        for (let x = -4; x <= 4; x++)
          if ((x * x) / 16 + (y * y) / 9 <= 1) put(img, cx + x, cy + y, c, 1);
    }
  } else {
    for (let i = 0; i < 4; i++) {
      for (let y = 0; y < 9; y++)
        put(img, 24 + i * 5 + Math.round(Math.sin(y * 0.8 + i) * 1.5), 20 - y, COLORS.moss, 1);
    }
  }
  return img;
}

/** 技能图标：圆角方块底 + 图形，48×48。 */
function icon(kind: string): Image {
  const img = createImage(48, 48);
  const bg: Record<string, [number, number]> = {
    "icon.mist-bolt": [0x335a78, 0x7fa8c9],
    "icon.frost-bolt": [0x1f4f73, 0x4fb3e8],
    "icon.kindle": [0x6a2c14, 0xe0762f],
    "icon.mist-blink": [0x2a3f5a, 0x9fc3d6],
    "icon.mana-surge": [0x1c2f6a, 0x4a7fd4],
    "icon.mist-heart": [0x2f3a52, 0x8fb0d0],
    "icon.tide-claw": [0x2c4a3e, 0x6a8f7a],
    "icon.brine-spit": [0x22414c, 0x4b7d8c],
    "icon.tide-strike": [0x24484a, 0x5c9c98],
    "icon.shield-bash": [0x4a3422, 0xa88a52],
    "icon.taunt": [0x5a1e1a, 0xc4473a],
    "icon.breaking-wave": [0x163a5a, 0x4f9fd0],
    "icon.hold-fast": [0x2a3a44, 0x8fa3ae],
    "icon.surging-resolve": [0x4a1a16, 0xe0763a],
    "icon.quick-shot": [0x3a3020, 0x9c8a5a],
    "icon.steady-shot": [0x3c2a18, 0xc49a4e],
    "icon.multi-shot": [0x2e3a24, 0x86a05a],
    "icon.tripwire-trap": [0x3a2c1c, 0xa8804a],
    "icon.leap-back": [0x1e3a3a, 0x5aa0a0],
    "icon.tidal-breath": [0x2a4a3a, 0x7ac4a0],
    // 怪物技能（M1-08）
    "icon.kelp-lash": [0x24402a, 0x5f8a4e],
    "icon.flitter-bite": [0x2e2a3a, 0x6a5f7a],
    "icon.brute-pincer": [0x3e2c22, 0x9a7660],
    "icon.shell-crush": [0x4a2c1e, 0xb07a52],
    "icon.mist-lance": [0x1e3e4a, 0x6ab0c4],
    "icon.drowning-hex": [0x163a38, 0x3f8a80],
    // 首领技能（M1-09）
    "icon.anchor-swing": [0x3a2a22, 0x8a5a3e],
    "icon.anchor-slam": [0x4a1e14, 0xc0703f],
    "icon.rust-chain": [0x2e2a28, 0x9a4f2e],
    // 装备图标（M1-11）：底色按部位区分，品质颜色由界面另加
    "icon.reef-blade": [0x3a2e2a, 0x9a8a7a],
    "icon.shell-helm": [0x3e3428, 0xb8a27e],
    "icon.kelp-vest": [0x1e3a2a, 0x5e9a6e],
    "icon.tidewalker-greaves": [0x22323e, 0x6e8ea6],
    "icon.lighthouse-charm": [0x3e3218, 0xd8b45a],
    // 采集物图标（M1-19）
    "icon.driftwood": [0x2e2a24, 0x8a7a62],
    "icon.sea-kelp": [0x16342c, 0x4a8a6a],
  };
  const [dark, light] = bg[kind] ?? [0x333333, 0x888888];
  for (let y = 0; y < 48; y++)
    for (let x = 0; x < 48; x++) {
      const cx = Math.max(0, Math.abs(x + 0.5 - 24) - 18);
      const cy = Math.max(0, Math.abs(y + 0.5 - 24) - 18);
      if (Math.hypot(cx, cy) > 6) continue;
      const t = (x + y) / 96;
      const r = (((dark >> 16) & 255) * t + ((light >> 16) & 255) * (1 - t)) | 0;
      const g = (((dark >> 8) & 255) * t + ((light >> 8) & 255) * (1 - t)) | 0;
      const b = ((dark & 255) * t + (light & 255) * (1 - t)) | 0;
      put(img, x, y, (r << 16) | (g << 8) | b, 1);
    }
  const glyph = (fn: (x: number, y: number) => boolean, c: number): void => {
    for (let y = 0; y < 48; y++)
      for (let x = 0; x < 48; x++) if (fn(x - 24, y - 24)) put(img, x, y, c, 1);
  };
  if (kind === "icon.mist-bolt") {
    glyph((x, y) => {
      const r = Math.hypot(x, y);
      const a = Math.atan2(y, x);
      return r < 15 && Math.abs(((a + r * 0.35) % (Math.PI / 1.5)) - 0.5) < 0.35 && r > 3;
    }, 0xe8f4fa);
  } else if (kind === "icon.frost-bolt") {
    glyph(
      (x, y) => Math.abs(x) + Math.abs(y) * 2.6 < 15 || Math.abs(y) + Math.abs(x) * 2.6 < 15,
      0xeefaff,
    );
  } else if (kind === "icon.kindle") {
    glyph((x, y) => {
      const yy = y + 4;
      return yy < 12 && Math.abs(x) < (12 - yy) * 0.55 * (1 + Math.sin(yy * 0.4) * 0.2) && yy > -14;
    }, 0xffd27a);
    glyph((x, y) => Math.hypot(x, y - 5) < 4.5, 0xfff3c4);
  } else if (kind === "icon.mist-blink") {
    // 一团雾与向右的残影
    for (const [ox, c] of [
      [-9, 0x9fb8c8],
      [-3, 0xc6dbe6],
    ] as const)
      glyph((x, y) => Math.abs(Math.hypot((x - ox) * 0.8, y) - 8) < 1.4 && x < ox, c);
    glyph((x, y) => Math.hypot(x - 6, y) < 8, 0xeef7fb);
  } else if (kind === "icon.mana-surge") {
    // 上涌的水滴与两道波纹
    glyph((x, y) => {
      const yy = y + 2;
      return Math.hypot(x, yy - 3) < 7 || (yy < 3 && yy > -13 && Math.abs(x) < (yy + 13) * 0.45);
    }, 0xd6e6ff);
    glyph((x, y) => Math.abs(y - 13 + Math.abs(x) * 0.1) < 1.3 && Math.abs(x) < 14, 0xb8d0f5);
  } else if (kind === "icon.mist-heart") {
    // 心形雾团
    glyph((x, y) => {
      const yy = -y * 1.1 + 2;
      const xx = x / 12;
      const h = (xx * xx + (yy / 12) ** 2 - 1) ** 3 - xx * xx * (yy / 12) ** 3;
      return h < 0;
    }, 0xe2eef8);
  } else if (kind === "icon.tide-claw") {
    glyph((x, y) => {
      const r = Math.hypot(x + 2, y);
      return r < 14 && r > 8 && !(x > 4 && Math.abs(y) < 4);
    }, 0xe6efe9);
  } else if (kind === "icon.tide-strike") {
    // 斜劈的短刃
    glyph((x, y) => Math.abs(x + y) < 3 && x > -14 && x < 12, 0xeef4f6);
    glyph((x, y) => Math.abs(x - y - 14) < 3 && x > -12 && x < -4, 0xf2c14e);
  } else if (kind === "icon.shield-bash") {
    glyph((x, y) => Math.hypot(x, y) < 14 && Math.hypot(x, y) > 10, 0xf2c14e);
    glyph((x, y) => Math.hypot(x, y) < 4.5, 0xfff3c4);
  } else if (kind === "icon.taunt") {
    // 感叹号
    glyph(
      (x, y) => (Math.abs(x) < 3.5 && y > -15 && y < 5) || Math.hypot(x, y - 11) < 3.5,
      0xfff0e0,
    );
  } else if (kind === "icon.breaking-wave") {
    glyph((x, y) => {
      const crest = Math.sin((x + 16) * 0.22) * 5 - 2;
      return y > crest && y < crest + 6 && Math.abs(x) < 16;
    }, 0xe8f6ff);
    glyph((x, y) => y > 8 && y < 12 && Math.abs(x) < 15, 0xbfe6f5);
  } else if (kind === "icon.hold-fast") {
    // 盾形
    glyph((x, y) => y > -13 && Math.abs(x) < 12 - Math.max(0, y) * 0.75 && y < 15, 0xd9e3e8);
    glyph((x, y) => Math.abs(x) < 2 && y > -10 && y < 10, 0x2a3a44);
  } else if (kind === "icon.surging-resolve") {
    // 向上的三道焰
    for (const ox of [-8, 0, 8]) {
      glyph((x, y) => {
        const yy = y - 6;
        return yy < 8 && yy > -14 && Math.abs(x - ox) < (8 - yy) * 0.18;
      }, 0xffd27a);
    }
  } else if (kind === "icon.quick-shot") {
    // 一支斜飞的箭
    glyph((x, y) => Math.abs(x + y) < 2 && x > -13 && x < 10, 0xeef4f6);
    glyph((x, y) => x - y > 12 && x + y < 4 && x + y > -4 && x < 15, 0xeef4f6);
  } else if (kind === "icon.steady-shot") {
    // 拉满的弓与箭
    glyph((x, y) => Math.abs(Math.hypot(x + 10, y) - 16) < 2 && x > -6, 0xf2d79a);
    glyph((x, y) => Math.abs(y) < 1.5 && x > -12 && x < 14, 0xeef4f6);
  } else if (kind === "icon.multi-shot") {
    for (const oy of [-9, 0, 9]) {
      glyph((x, y) => Math.abs(y - oy) < 1.5 && x > -13 && x < 9, 0xeef4f6);
      glyph((x, y) => x >= 9 && x < 15 && Math.abs(y - oy) < (15 - x) * 0.6, 0xeef4f6);
    }
  } else if (kind === "icon.tripwire-trap") {
    // 两根木桩之间的绊索
    glyph(
      (x, y) => (Math.abs(x + 11) < 2.5 || Math.abs(x - 11) < 2.5) && y > -6 && y < 12,
      0x6b4a32,
    );
    glyph((x, y) => Math.abs(y - 2 - Math.abs(x) * 0.12) < 1.3 && Math.abs(x) < 11, 0xe8e0cc);
  } else if (kind === "icon.leap-back") {
    // 向后的弧形箭头
    glyph((x, y) => Math.abs(Math.hypot(x - 4, y + 4) - 11) < 2 && y < 0, 0xe8f6ff);
    glyph((x, y) => y >= -4 && y < 6 && Math.abs(x + 7) < (y + 4) * 0.7, 0xe8f6ff);
  } else if (kind === "icon.tidal-breath") {
    // 三道上升的气流
    for (const ox of [-8, 0, 8]) {
      glyph(
        (x, y) => Math.abs(x - ox - Math.sin(y * 0.4) * 2) < 1.6 && y > -13 && y < 13,
        0xd8f5e6,
      );
    }
  } else if (kind === "icon.reef-blade") {
    // 斜放的短刃与护手
    glyph((x, y) => Math.abs(x - y) < 3.2 && x + y < 4 && x + y > -24, 0xeef4f6);
    glyph((x, y) => Math.abs(x + y - 8) < 2 && Math.abs(x - y) < 9, 0xf2c14e);
    glyph((x, y) => Math.abs(x - y) < 2 && x + y >= 10 && x + y < 22, 0x6b4a32);
  } else if (kind === "icon.shell-helm") {
    // 半球形盔与护檐，上面几道贝壳纹
    glyph((x, y) => Math.hypot(x, y - 6) < 14 && y < 6, 0xf0e2c8);
    glyph((x, y) => y >= 6 && y < 10 && Math.abs(x) < 16, 0xd9c49e);
    glyph((x, y) => y < 4 && Math.hypot(x, y - 6) < 13 && Math.abs(x) % 7 < 1.2, 0xb89a6e);
  } else if (kind === "icon.kelp-vest") {
    // 上宽下窄的护甲与两道海藻纹
    glyph(
      (x, y) =>
        y > -14 && y < 15 && Math.abs(x) < 15 - (y + 14) * 0.2 && !(y < -6 && Math.abs(x) < 4),
      0xa8d4b0,
    );
    for (const ox of [-6, 6])
      glyph(
        (x, y) => Math.abs(x - ox - Math.sin(y * 0.5) * 1.5) < 1.2 && y > -4 && y < 13,
        0x3e6e4a,
      );
  } else if (kind === "icon.tidewalker-greaves") {
    // 两只护腿
    for (const ox of [-6, 6]) {
      glyph((x, y) => Math.abs(x - ox) < 4.5 && y > -15 && y < 11, 0xd6e2ea);
      glyph((x, y) => y >= 11 && y < 15 && x - ox > -5 && x - ox < 8, 0xb0c4d2);
    }
  } else if (kind === "icon.lighthouse-charm") {
    // 挂绳、圆环与中间的灯光
    glyph((x, y) => Math.abs(Math.hypot(x, y - 3) - 10) < 2.2, 0xf2d79a);
    glyph((x, y) => Math.hypot(x, y - 3) < 5, 0xfff3c4);
    glyph((x, y) => Math.abs(x) < 1.2 && y > -15 && y < -7, 0xe8e0cc);
  } else if (kind === "icon.driftwood") {
    // 斜放的一段浮木，带两道木纹和一个断枝
    glyph((x, y) => Math.abs(x + y) < 5 && Math.abs(x - y) < 26, 0xc8b08a);
    glyph((x, y) => Math.abs(x + y - 1.5) < 0.9 && Math.abs(x - y) < 18, 0x8a6e4e);
    glyph((x, y) => Math.abs(x + y + 2) < 0.9 && Math.abs(x - y) < 12, 0x8a6e4e);
    glyph((x, y) => Math.abs(x - 4) < 1.6 && y > -10 && y < -3, 0xc8b08a);
  } else if (kind === "icon.sea-kelp") {
    // 三条弯曲的海藻叶
    for (const ox of [-7, 0, 7]) {
      glyph(
        (x, y) =>
          Math.abs(x - ox - Math.sin((y + ox) * 0.35) * 2.5) < 2.4 - (y + 14) * 0.04 &&
          y > -14 + Math.abs(ox) * 0.4 &&
          y < 14,
        0x9ad4a0,
      );
    }
  } else {
    glyph(
      (x, y) => Math.hypot(x, y + 2) < 9 || (y < -2 && Math.abs(x) < (y + 16) * 0.55 && y > -16),
      0xd2f0f5,
    );
  }
  outline(img, 0x0e151a);
  return img;
}

// ---- 界面框（M1-26）：STYLE.md 的界面底色、边框、雾蓝与灯塔暖黄；外缘 1 像素描边 #17212a ----

const UI = {
  ink: 0x17212a,
  base: 0x10181d,
  well: 0x0c1216,
  edge: 0x6f8796,
  mist: 0x9fc3d6,
  mistDeep: 0x41627f,
  hostile: 0xc4473a,
  hostileDeep: 0x7a2a22,
  lamp: 0xf2c14e,
  lampDeep: 0xb88a2a,
  reefDark: 0x3a4a54,
};

/** 圆环与圆盘：按到圆心的距离分层着色，边缘 1 像素做覆盖率抗锯齿。 */
function disc(
  size: number,
  layers: { r: number; color: number | ((x: number, y: number) => number); alpha?: number }[],
): Image {
  const img = createImage(size, size);
  const c = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      // 从外到内：最内层覆盖外层
      for (const layer of layers) {
        const cover = Math.max(0, Math.min(1, layer.r - d + 0.5));
        if (cover <= 0) continue;
        const color = typeof layer.color === "number" ? layer.color : layer.color(x - c, y - c);
        put(img, x, y, color, cover * (layer.alpha ?? 1));
      }
    }
  }
  return img;
}

/** 上亮下暗的环：灯光来自左上（STYLE.md），两级明暗。 */
function litRing(light: number, dark: number): (x: number, y: number) => number {
  return (x, y) => (x + y < 0 ? light : dark);
}

function portraitRing(light: number, dark: number): Image {
  return disc(76, [
    { r: 37, color: UI.ink },
    { r: 36, color: litRing(light, dark) },
    { r: 33, color: UI.ink },
    { r: 32, color: UI.well },
  ]);
}

function levelBadge(): Image {
  return disc(24, [
    { r: 12, color: UI.ink },
    { r: 11, color: litRing(UI.lamp, UI.lampDeep) },
    { r: 8.5, color: UI.lamp },
  ]);
}

function minimapRing(): Image {
  const img = disc(148, [
    { r: 74, color: UI.ink },
    { r: 73, color: litRing(UI.mist, UI.mistDeep) },
    { r: 70, color: UI.ink },
    { r: 69, color: UI.well, alpha: 0.8 },
    { r: 64.5, color: UI.reefDark },
    { r: 63.5, color: UI.well, alpha: 0.8 },
  ]);
  // 正北一个灯塔暖黄的小三角，作为小地图的方向记号
  for (let y = 0; y < 8; y++) {
    for (let x = -y; x <= y; x++)
      put(img, 74 + x, 1 + y, y === 7 || Math.abs(x) === y ? UI.ink : UI.lamp, 1);
  }
  return img;
}

/** 圆角矩形：外缘描边、边框色、内侧暗线、底色。九宫格面板与动作条空格共用。 */
function roundedBox(
  w: number,
  h: number,
  r: number,
  colors: { edge: number; inner: number; fill: number; fillAlpha: number },
): Image {
  const img = createImage(w, h);
  const dist = (x: number, y: number): number => {
    // 到圆角矩形边界的有符号距离（内部为负）
    const qx = Math.abs(x + 0.5 - w / 2) - (w / 2 - r);
    const qy = Math.abs(y + 0.5 - h / 2) - (h / 2 - r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = -dist(x, y); // 到边界的向内距离
      if (d <= -0.5) continue;
      const cover = Math.min(1, d + 0.5);
      let color: number;
      let alpha = 1;
      if (d < 1) color = UI.ink;
      else if (d < 3) color = colors.edge;
      else if (d < 4) color = colors.inner;
      else {
        color = colors.fill;
        alpha = colors.fillAlpha;
      }
      put(img, x, y, color, cover * alpha);
    }
  }
  return img;
}

function uiPanel(): Image {
  return roundedBox(UI_PANEL_SIZE, UI_PANEL_SIZE, 8, {
    edge: UI.edge,
    inner: UI.mistDeep,
    fill: UI.base,
    fillAlpha: 0.9,
  });
}

function uiSlot(): Image {
  return roundedBox(52, 52, 6, { edge: UI.reefDark, inner: UI.ink, fill: UI.well, fillAlpha: 1 });
}

// ---- 主流程 ----

interface LedgerRow {
  path: string;
  notes: string;
}
const ledger: LedgerRow[] = [];
const manifest: Record<
  string,
  {
    json: string;
    image: string;
    imageBytes: number;
    width: number;
    height: number;
    frameCount: number;
  }
> = {};
const report: string[] = [];

function writeAtlas(key: string, frames: { name: string; img: Image }[], notes: string): void {
  const packed = packAtlas(`${key}.png`, frames);
  const png = encodePng(packed.image);
  write(`assets/game/atlas/${key}.png`, png);
  write(`assets/game/atlas/${key}.json`, `${JSON.stringify(packed.json)}\n`);
  manifest[key] = {
    json: `atlas/${key}.json`,
    image: `atlas/${key}.png`,
    imageBytes: png.length,
    width: packed.image.w,
    height: packed.image.h,
    frameCount: frames.length,
  };
  ledger.push({ path: `assets/game/atlas/${key}.png`, notes });
  ledger.push({ path: `assets/game/atlas/${key}.json`, notes: `${key}.png 的帧表` });
  report.push(
    `${key}: ${frames.length} 帧，${packed.image.w}×${packed.image.h}，PNG ${(png.length / 1024).toFixed(1)} KB，` +
      `JSON ${(statSync(out(`assets/game/atlas/${key}.json`)).size / 1024).toFixed(1)} KB`,
  );
}

for (const job of SPRITES) {
  const { frames, ms } = renderSprite(job);
  const animList = job.anims ?? ANIM_NAMES;
  writeAtlas(
    job.id,
    frames,
    `${job.id} 的 5 方向 × ${animList.length === ANIM_NAMES.length ? "5 种动画" : animList.join("、") + " 动画"}与头像；tools/assets/procgen/models.ts 渲染`,
  );
  report.push(`${job.id}: 渲染 ${frames.length} 帧用时 ${(ms / 1000).toFixed(2)} 秒`);
  const anims: Record<string, unknown> = {};
  for (const anim of animList) anims[anim] = ANIM_SPECS[anim];
  const sprite = {
    id: job.id,
    atlas: job.id,
    mirrored: true,
    anchor: { x: FRAME.anchorX / FRAME.w, y: FRAME.anchorY / FRAME.h },
    scale: 1,
    shadow: job.shadow,
    hitArea: job.hitArea,
    anims,
    portraitFrame: `${job.id}/portrait`,
  };
  write(`content/sprites/${job.id}.json`, `${JSON.stringify(sprite, null, 2)}\n`);
}

// 场景道具：墙与贴花
{
  const PROP = { w: 64, h: 128, anchorX: 32, anchorY: 112 };
  const frames: { name: string; img: Image }[] = [];
  frames.push({ name: "shore/rock-tall-a", img: render(rockWall(1.05, 1), PROP) });
  frames.push({ name: "shore/rock-tall-b", img: render(rockWall(1.2, 2), PROP) });
  frames.push({ name: "shore/rock-pillar", img: render(rockWall(1.6, 3), PROP) });
  frames.push({ name: "shore/rock-low", img: render(rockWall(0.32, 4), PROP) });
  frames.push({ name: "shore/decal-shell", img: decal("shell") });
  frames.push({ name: "shore/decal-weed", img: decal("weed") });
  frames.push({ name: "shore/decal-puddle", img: decal("puddle") });
  // 灯塔湾（M1-07）：港口小镇与潮洞入口的道具
  frames.push({ name: "shore/house-wall", img: render(bayProp("house-wall", 5), PROP) });
  frames.push({ name: "shore/fence", img: render(bayProp("fence", 6), PROP) });
  frames.push({ name: "shore/crate", img: render(bayProp("crate", 7), PROP) });
  frames.push({ name: "shore/barrel", img: render(bayProp("barrel", 8), PROP) });
  frames.push({ name: "shore/lamp-post", img: render(bayProp("lamp-post", 9), PROP) });
  frames.push({ name: "shore/lighthouse", img: render(bayProp("lighthouse", 10), PROP) });
  frames.push({ name: "shore/cave-wall-a", img: render(bayProp("cave-wall", 11), PROP) });
  frames.push({ name: "shore/cave-wall-b", img: render(bayProp("cave-wall", 12), PROP) });
  frames.push({ name: "shore/cave-pillar", img: render(bayProp("cave-pillar", 13), PROP) });
  writeAtlas(
    "shore",
    frames,
    "礁石墙、港口与潮洞道具、贴地装饰；tools/assets/procgen/models.ts 与 generate.ts 渲染",
  );
}

// 特效与图标
{
  const frames: { name: string; img: Image }[] = [
    { name: "fx/spark", img: softDot(16, 0xffffff, 0.2) },
    { name: "fx/mist", img: softDot(32, 0xdcefff, 0) },
    { name: "fx/ember", img: softDot(10, 0xffb347, 0.4) },
    { name: "fx/frost", img: softDot(12, 0xbfeaff, 0.35) },
    { name: "fx/mist-orb", img: softDot(22, 0xcfe9f7, 0.45) },
    { name: "fx/fire-seed", img: softDot(18, 0xff8a3d, 0.5) },
    { name: "fx/frost-shard", img: shard() },
    { name: "fx/arrow", img: arrow() },
    { name: "fx/tripwire", img: tripwireMark() },
  ];
  for (const id of [
    "icon.mist-bolt",
    "icon.frost-bolt",
    "icon.kindle",
    "icon.mist-blink",
    "icon.mana-surge",
    "icon.mist-heart",
    "icon.tide-claw",
    "icon.brine-spit",
    "icon.tide-strike",
    "icon.shield-bash",
    "icon.taunt",
    "icon.breaking-wave",
    "icon.hold-fast",
    "icon.surging-resolve",
    "icon.quick-shot",
    "icon.steady-shot",
    "icon.multi-shot",
    "icon.tripwire-trap",
    "icon.leap-back",
    "icon.tidal-breath",
    "icon.kelp-lash",
    "icon.flitter-bite",
    "icon.brute-pincer",
    "icon.shell-crush",
    "icon.mist-lance",
    "icon.drowning-hex",
    "icon.anchor-swing",
    "icon.anchor-slam",
    "icon.rust-chain",
  ]) {
    frames.push({ name: id, img: icon(id) });
  }
  // NPC 头顶的任务标记（M1-20）
  for (const kind of ["available", "ready", "active"] as const) {
    frames.push({ name: `ui/quest-${kind}`, img: questMarker(kind) });
  }
  writeAtlas(
    "fx",
    frames,
    "粒子贴图、弹道、技能图标与 NPC 任务标记；tools/assets/procgen/generate.ts 程序生成",
  );
}

// 界面框（M1-26）：头像座、等级徽记、九宫格面板、动作条空格、小地图圆框
writeAtlas(
  "ui",
  [
    { name: UI_FRAMES.portraitRing, img: portraitRing(UI.mist, UI.mistDeep) },
    { name: UI_FRAMES.portraitRingHostile, img: portraitRing(UI.hostile, UI.hostileDeep) },
    { name: UI_FRAMES.levelBadge, img: levelBadge() },
    { name: UI_FRAMES.panel, img: uiPanel() },
    { name: UI_FRAMES.slot, img: uiSlot() },
    { name: UI_FRAMES.minimapRing, img: minimapRing() },
  ],
  "界面框（头像座、等级徽记、九宫格面板、动作条空格、小地图圆框）；tools/assets/procgen/generate.ts 程序生成",
);

// 装备图标（M1-11）：每件装备定义一张，三个品质共用
{
  const frames: { name: string; img: Image }[] = [
    "icon.reef-blade",
    "icon.shell-helm",
    "icon.kelp-vest",
    "icon.tidewalker-greaves",
    "icon.lighthouse-charm",
    "icon.driftwood",
    "icon.sea-kelp",
  ].map((id) => ({ name: id, img: icon(id) }));
  writeAtlas("items", frames, "装备与采集物图标；tools/assets/procgen/generate.ts 程序生成");
}

// 地面图块集：8 张 64×32 横排（顺序即 Tiled 图块 id，地图依赖它，只能在末尾追加）
{
  const tiles = [
    groundTile(0xd8c9a3, 0xb9a881, 1),
    groundTile(0xd0c09a, 0xf0e6cc, 2),
    groundTile(0xbfb08e, 0x8f826a, 3, true),
    groundTile(0x8aa1a6, 0xb5c7c9, 4),
    groundTile(0x9a7a52, 0x6e5538, 5), // 木栈道
    groundTile(0x8f8d86, 0x6f6d68, 6), // 石板路
    groundTile(0x3d7891, 0x8fc3d4, 7), // 海水（不可走）
    groundTile(0x4a5357, 0x2f3639, 8), // 潮洞地面
  ];
  const sheet = createImage(64 * tiles.length, 32);
  tiles.forEach((t, i) => {
    for (let y = 0; y < 32; y++)
      sheet.data.set(t.data.subarray(y * 256, y * 256 + 256), (y * sheet.w + i * 64) * 4);
  });
  const png = encodePng(sheet);
  write("assets/game/tiles/shore-ground.png", png);
  ledger.push({
    path: "assets/game/tiles/shore-ground.png",
    notes:
      "地面图块集（干沙、沙、湿沙、礁石滩、木栈道、石板路、海水、潮洞地面）；generate.ts 程序生成",
  });
  report.push(`shore-ground: ${sheet.w}×${sheet.h}，PNG ${(png.length / 1024).toFixed(1)} KB`);
}

write("assets/game/atlas.json", `${JSON.stringify({ atlases: manifest }, null, 2)}\n`);
ledger.push({
  path: "assets/game/atlas.json",
  notes: "图集清单（tools/assets/procgen/generate.ts 生成）",
});

const header = "path,source_url,author,license,license_url,retrieved_on,modified,notes";
const rows = ledger
  .sort((a, b) => a.path.localeCompare(b.path))
  .map((r) =>
    [
      r.path,
      "tools/assets/procgen/generate.ts",
      "Yuanan project",
      "project",
      "tools/assets/procgen/README.md",
      "2026-12-06",
      "no",
      `"${r.notes.replace(/"/g, '""')}"`,
    ].join(","),
  );
write("assets/LICENSES.csv", `${[header, ...rows].join("\n")}\n`);

for (const line of report) console.log(line);

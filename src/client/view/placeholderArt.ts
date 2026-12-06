/**
 * 程序生成的占位图形的调色板与图标颜色（ADR 0008：占位图形不用第三方授权，登记在 assets/LICENSES.csv）。
 * 只放数据，不引用 Phaser，方便单测检查"每个技能的 iconId 都有颜色"。
 * 色调按 GDD §11：雾蓝、礁石灰、灯塔暖黄。
 */
export const PALETTE = {
  sea: 0x1c2a33,
  sandLight: 0xd8c9a3,
  sandDark: 0xd0c09a,
  reef: 0x5c6770,
  reefTop: 0x7a8791,
  mist: 0x9fc3d6,
  lamp: 0xf2c14e,
  hpGood: 0x58b368,
  hpEnemy: 0xc4473a,
  mana: 0x4a7fd4,
  xp: 0x8e63c7,
  castBar: 0xf2c14e,
  castInterrupt: 0xc4473a,
  panel: 0x10181d,
  panelEdge: 0x3a4a54,
  text: "#e8f1f5",
  textWarn: "#ff8a7a",
  textGood: "#ffe08a",
} as const;

/** 图标 id -> 底色。技能栏用纯色圆角方块加首字表示。 */
export const ICON_COLORS: Readonly<Record<string, number>> = {
  "icon.mist-bolt": 0x7fa8c9,
  "icon.frost-bolt": 0x4fb3e8,
  "icon.kindle": 0xe0762f,
  "icon.mist-blink": 0x9fc3d6,
  "icon.mana-surge": 0x4a7fd4,
  "icon.mist-heart": 0x8fb0d0,
  "icon.tide-claw": 0x6a8f7a,
  "icon.brine-spit": 0x4b7d8c,
  "icon.tide-strike": 0x5c9c98,
  "icon.shield-bash": 0xa88a52,
  "icon.taunt": 0xc4473a,
  "icon.breaking-wave": 0x4f9fd0,
  "icon.hold-fast": 0x8fa3ae,
  "icon.surging-resolve": 0xe0763a,
  "icon.quick-shot": 0x9c8a5a,
  "icon.steady-shot": 0xc49a4e,
  "icon.multi-shot": 0x86a05a,
  "icon.tripwire-trap": 0xa8804a,
  "icon.leap-back": 0x5aa0a0,
  "icon.tidal-breath": 0x7ac4a0,
  "icon.kelp-lash": 0x5f8a4e,
  "icon.flitter-bite": 0x6a5f7a,
  "icon.brute-pincer": 0x9a7660,
  "icon.shell-crush": 0xb07a52,
  "icon.mist-lance": 0x6ab0c4,
  "icon.drowning-hex": 0x3f8a80,
  // 首领技能（M1-09）
  "icon.anchor-swing": 0x8a5a3e,
  "icon.anchor-slam": 0xc0703f,
  "icon.rust-chain": 0x9a4f2e,
};

export const FALLBACK_ICON_COLOR = 0x888888;

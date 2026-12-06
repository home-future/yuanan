/**
 * 界面用 Graphics 画的动态部分（血条、资源条、施法条进度、冷却转圈）与文字的颜色。
 * 界面框本身是图集里的图（UI_FRAMES，M1-26）。色调按 assets/STYLE.md：雾蓝、礁石灰、灯塔暖黄。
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

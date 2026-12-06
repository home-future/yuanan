/**
 * 客户端界面直接按帧名使用的图集帧（界面框与任务标记）。放在内容层是为了让 content:check
 * 能检查它们都在图集清单里、且不是占位图形（M1-26）；客户端从这里取帧名，不另写字符串。
 */
export const UI_FRAMES = {
  /** 头像座（友方，雾蓝环），76×76。 */
  portraitRing: "ui/portrait-ring",
  /** 头像座（目标，潮红环），76×76。 */
  portraitRingHostile: "ui/portrait-ring-hostile",
  /** 等级徽记（灯塔暖黄），24×24。 */
  levelBadge: "ui/level-badge",
  /** 面板底（九宫格，四角 10 像素）：名牌、动作条底板、施法条框、任务追踪、区域名。 */
  panel: "ui/panel",
  /** 动作条空格，52×52。 */
  slot: "ui/slot",
  /** 小地图圆框，148×148。 */
  minimapRing: "ui/minimap-ring",
  /** NPC 头顶任务标记（M1-20）。 */
  questAvailable: "ui/quest-available",
  questReady: "ui/quest-ready",
  questActive: "ui/quest-active",
} as const;

/** 九宫格面板四角的像素宽度（生成脚本和 UiScene 共用）。 */
export const UI_PANEL_CORNER = 10;
/** 九宫格面板贴图的边长。 */
export const UI_PANEL_SIZE = 32;

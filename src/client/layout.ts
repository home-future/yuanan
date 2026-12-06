/** 画面尺寸（像素）。界面层叠在等距地图上面（ADR 0009）。 */
export const VIEW_W = 1280;
export const VIEW_H = 720;
/** 世界地图：灯塔湾（约 3×3 屏，M1-07）。landing-beach 留给单元测试与数值模拟。 */
export const MAP_ID = "lighthouse-bay";
/**
 * 新角色的起始等级。垂直切片的技能与数值按 4 级调（程序设计 §9.2、tools/sim），
 * 地图上目前只有 4 级的潮裔爬行者；在低等级怪（M1-07、M1-08）就位前，新角色仍从 4 级开始。
 * 经验与升级本身（M1-10）不依赖这个值。
 */
export const START_LEVEL = 4;

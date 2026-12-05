/** 画面尺寸（像素）。界面层叠在等距地图上面（ADR 0009）。 */
export const VIEW_W = 1280;
export const VIEW_H = 720;
/** 世界地图：灯塔湾（约 3×3 屏，M1-07）。landing-beach 留给单元测试与数值模拟。 */
export const MAP_ID = "lighthouse-bay";
/**
 * 新角色的起始等级。垂直切片的技能与数值按 4 级调（程序设计 §9.2、tools/sim），
 * 经验与升级（M1-10）完成前，创建角色界面新建的角色也从 4 级开始。
 */
export const START_LEVEL = 4;

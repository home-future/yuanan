/**
 * 等距工具函数（ADR 0009、程序设计 §2.7）。纯函数：不引用 phaser、window、document，
 * 只依赖规则层与内容层的类型，在 Node 里单元测试。
 */
import { DIR8, type AnimName, type Dir8, type SpriteDef } from "../../content";
import type { Vec2 } from "../../sim";

export const TILE_W = 64;
export const TILE_H = 32;
const HALF_W = TILE_W / 2;
const HALF_H = TILE_H / 2;

export interface ScreenPoint {
  sx: number;
  sy: number;
}

/** 规则层格坐标 -> 屏幕像素：sx = (x − y)·32，sy = (x + y)·16。格 (0, 0) 的上角在屏幕原点。 */
export function project(p: Vec2): ScreenPoint {
  return { sx: (p.x - p.y) * HALF_W, sy: (p.x + p.y) * HALF_H };
}

/** project 的逆。 */
export function unproject(s: ScreenPoint): Vec2 {
  const a = s.sx / HALF_W; // x − y
  const b = s.sy / HALF_H; // x + y
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

/**
 * 屏幕方向（dx 向右、dy 向下，WASD 得到的 −1/0/1）-> 规则层单位向量。
 * W = (0, −1) -> (−1, −1)/√2，D = (1, 0) -> (1, −1)/√2。没有方向时返回 null。
 */
export function screenDirToSim(d: { dx: number; dy: number }): Vec2 | null {
  const x = (d.dx + d.dy) / 2;
  const y = (d.dy - d.dx) / 2;
  const length = Math.hypot(x, y);
  if (length < 1e-9) return null;
  return { x: x / length, y: y / length };
}

/**
 * 规则层朝向 -> 屏幕 8 方向：先投影到屏幕，再按 45° 分区（每个方向占 ±22.5°，边界归顺时针的下一个）。
 * 零向量时返回 prev（保持上一帧方向）。
 */
export function toDir8(facing: Vec2, prev: Dir8 = "s"): Dir8 {
  const { sx, sy } = project(facing);
  if (Math.hypot(sx, sy) < 1e-9) return prev;
  const angle = Math.atan2(sy, sx); // 屏幕 y 向下：正角为顺时针
  const sector = Math.floor((angle + Math.PI / 8) / (Math.PI / 4));
  return DIR8[((sector % 8) + 8) % 8] ?? prev;
}

const MIRROR: Partial<Record<Dir8, Dir8>> = { sw: "se", w: "e", nw: "ne" };

/** mirrored 的精灵把 sw、w、nw 映射到 se、e、ne 并水平翻转。 */
export function frameDir(
  sprite: Pick<SpriteDef, "mirrored">,
  dir: Dir8,
): { dir: Dir8; flipX: boolean } {
  const mirrored = sprite.mirrored ? MIRROR[dir] : undefined;
  return mirrored ? { dir: mirrored, flipX: true } : { dir, flipX: false };
}

/** 同一深度时道具排在实体之前；再按 id 稳定排序。id 需小于 100000。 */
const KIND_OFFSET = 1e-3;
const ID_STEP = 1e-8;

/**
 * 深度键（程序设计 §6.2）：实体取脚底点 x + y；墙和道具（格 i, j，pos 传格坐标）取 i + j + 1。
 * 相同时道具在实体之前，再按 id 稳定排序。
 */
export function depthKey(kind: "entity" | "prop", pos: Vec2, id: number): number {
  const base = kind === "entity" ? pos.x + pos.y : Math.floor(pos.x) + Math.floor(pos.y) + 1;
  return base + (kind === "entity" ? KIND_OFFSET : 0) + id * ID_STEP;
}

export interface EntityAnimInput {
  dead: boolean;
  casting: boolean;
  moved: boolean;
  lastHitAtMs: number | null;
  nowMs: number;
}

/** 受击动画播多久（毫秒）。 */
export const HIT_ANIM_MS = 250;

/**
 * 动画选择，优先级 death > hit > cast > walk > idle（程序设计 §6.3）：
 * 死亡不被任何动画打断；受击不打断正在播的施法；受击窗口内开始的施法等受击播完。
 */
export function selectAnim(prev: AnimName, input: EntityAnimInput): AnimName {
  if (input.dead) return "death";
  if (input.casting && prev === "cast") return "cast";
  const hitActive =
    input.lastHitAtMs !== null &&
    input.nowMs >= input.lastHitAtMs &&
    input.nowMs - input.lastHitAtMs < HIT_ANIM_MS;
  if (hitActive) return "hit";
  if (input.casting) return "cast";
  if (input.moved) return "walk";
  return "idle";
}

/** 两个屏幕矩形是否相交（遮挡淡出用）。 */
export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function rectsOverlap(a: ScreenRect, b: ScreenRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * 遮挡淡出（程序设计 §6.2）：玩家在道具之后（玩家深度更小）且两者屏幕矩形相交时淡出到 0.5。
 */
export function occluderAlpha(
  playerDepth: number,
  playerRect: ScreenRect,
  propDepth: number,
  propRect: ScreenRect,
): number {
  return playerDepth < propDepth && rectsOverlap(playerRect, propRect) ? 0.5 : 1;
}

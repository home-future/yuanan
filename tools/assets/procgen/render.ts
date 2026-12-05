/**
 * 小型离线渲染器：用固定的正交等距相机对一组 3D 基本体（椭球、长方体）做光线求交，
 * 按 STYLE.md 的灯光、分级明暗和描边出帧。它在本机替代 ADR 0009 的 Blender 管线：
 * 相机参数相同（俯角 30°、水平 45°，对应 64×32 图块），输出同样的帧命名与图集。
 */
import { createImage, type Image } from "./image";

export type V3 = [number, number, number];
export type M3 = [V3, V3, V3]; // 列向量：局部 x、y、z 轴在父空间里的方向

export interface Ellipsoid {
  kind: "ellipsoid";
  c: V3;
  r: V3;
  /** 局部轴；省略时与模型轴一致。 */
  axes?: M3;
  color: number;
  /** 0–1：自发光，不受明暗影响。 */
  glow?: number;
}

export interface Box {
  kind: "box";
  min: V3;
  max: V3;
  color: number;
  /** 顶面颜色。 */
  top?: number;
}

export type Prim = Ellipsoid | Box;

export interface Model {
  prims: Prim[];
  /** 绕竖直轴的朝向（弧度，规则层坐标系：0 = +x）。 */
  yaw: number;
  /** 绕模型局部 y 轴（左右轴）的俯仰，负值向后仰（弧度），以脚底点为轴。 */
  pitch?: number;
  /** 绕模型局部 x 轴（前后轴）的翻滚（弧度），以 rollHeight 处为轴。 */
  roll?: number;
  rollHeight?: number;
  /** 整体抬高或下沉（世界单位）。 */
  lift?: number;
}

/** 每个世界单位（格）多少像素：64×32 图块的一条边投影后为 32√2。 */
export const PX_PER_UNIT = 32 * Math.SQRT2;

const s30 = 0.5;
const c30 = Math.sqrt(3) / 2;
const r2 = Math.SQRT1_2;
/** 视线方向（从相机指向场景）、屏幕右、屏幕上。与 src/client/iso 的 project() 一致。 */
const VIEW: V3 = [-c30 * r2, -c30 * r2, -s30];
const RIGHT: V3 = [r2, -r2, 0];
const UP: V3 = [-s30 * r2, -s30 * r2, c30];
/** 指向光源：屏幕左上前方（STYLE.md）。 */
const LIGHT = norm([0.15, 0.9, 0.75]);

function dot(a: V3, b: V3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function norm(a: V3): V3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
function sub(a: V3, b: V3): V3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function cross(a: V3, b: V3): V3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
/** M（列向量）乘 v。 */
function mul(m: M3, v: V3): V3 {
  return [
    m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2],
    m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2],
    m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2],
  ];
}
/** Mᵀ 乘 v（正交矩阵的逆）。 */
function mulT(m: M3, v: V3): V3 {
  return [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
}

/** 从 a 到 b 的肢体：长轴沿 a→b 的椭球。 */
export function limb(a: V3, b: V3, radius: number, color: number, glow?: number): Ellipsoid {
  const axis = sub(b, a);
  const len = Math.hypot(axis[0], axis[1], axis[2]);
  const x = norm(axis);
  const helper: V3 = Math.abs(x[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const y = norm(cross(helper, x));
  const z = cross(x, y);
  return {
    kind: "ellipsoid",
    c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    r: [len / 2 + radius * 0.6, radius, radius],
    axes: [x, y, z],
    color,
    ...(glow === undefined ? {} : { glow }),
  };
}

export function ball(c: V3, r: number | V3, color: number, glow?: number): Ellipsoid {
  return {
    kind: "ellipsoid",
    c,
    r: typeof r === "number" ? [r, r, r] : r,
    color,
    ...(glow === undefined ? {} : { glow }),
  };
}

function rotZ(a: number): M3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [c, s, 0],
    [-s, c, 0],
    [0, 0, 1],
  ];
}
function rotY(a: number): M3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [c, 0, -s],
    [0, 1, 0],
    [s, 0, c],
  ];
}
function rotX(a: number): M3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [1, 0, 0],
    [0, c, s],
    [0, -s, c],
  ];
}
function compose(a: M3, b: M3): M3 {
  return [mul(a, b[0]), mul(a, b[1]), mul(a, b[2])];
}

interface Hit {
  t: number;
  n: V3; // 模型空间法线
  color: number;
  glow: number;
  isTop: boolean;
  top?: number;
}

function hitEllipsoid(p: Ellipsoid, o: V3, d: V3): Hit | null {
  const axes = p.axes;
  const lo0 = axes ? mulT(axes, sub(o, p.c)) : sub(o, p.c);
  const ld0 = axes ? mulT(axes, d) : d;
  const lo: V3 = [lo0[0] / p.r[0], lo0[1] / p.r[1], lo0[2] / p.r[2]];
  const ld: V3 = [ld0[0] / p.r[0], ld0[1] / p.r[1], ld0[2] / p.r[2]];
  const a = dot(ld, ld);
  const b = 2 * dot(lo, ld);
  const c = dot(lo, lo) - 1;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  if (t <= 0) return null;
  const q: V3 = [lo[0] + ld[0] * t, lo[1] + ld[1] * t, lo[2] + ld[2] * t];
  const nl: V3 = norm([q[0] / p.r[0], q[1] / p.r[1], q[2] / p.r[2]]);
  return { t, n: axes ? mul(axes, nl) : nl, color: p.color, glow: p.glow ?? 0, isTop: false };
}

function hitBox(p: Box, o: V3, d: V3): Hit | null {
  let tmin = -Infinity;
  let tmax = Infinity;
  let axis = 0;
  for (let i = 0; i < 3; i++) {
    const di = d[i] ?? 0;
    const oi = o[i] ?? 0;
    if (Math.abs(di) < 1e-12) {
      if (oi < (p.min[i] ?? 0) || oi > (p.max[i] ?? 0)) return null;
      continue;
    }
    let t1 = ((p.min[i] ?? 0) - oi) / di;
    let t2 = ((p.max[i] ?? 0) - oi) / di;
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > tmin) {
      tmin = t1;
      axis = i;
    }
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (tmin <= 0) return null;
  const n: V3 = [0, 0, 0];
  n[axis] = (d[axis] ?? 0) > 0 ? -1 : 1;
  return {
    t: tmin,
    n,
    color: p.color,
    glow: 0,
    isTop: axis === 2 && n[2] > 0,
    ...(p.top === undefined ? {} : { top: p.top }),
  };
}

function rgb(c: number): V3 {
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
}

/** 描边颜色（STYLE.md：深礁石色，1 像素）。 */
export const OUTLINE = 0x17212a;

export interface View {
  w: number;
  h: number;
  /** 脚底点（模型原点）在帧里的像素位置。 */
  anchorX: number;
  anchorY: number;
  /** 放大倍数（头像用）。 */
  zoom?: number;
  /** 相机看向的模型空间点的高度偏移（头像用）。 */
  focusZ?: number;
}

/** 渲染一帧：分 4 级的明暗、轮廓光、1 像素描边。 */
export function render(model: Model, view: View): Image {
  const img = createImage(view.w, view.h);
  const k = PX_PER_UNIT * (view.zoom ?? 1);
  let m = rotZ(model.yaw);
  if (model.pitch) m = compose(m, rotY(-model.pitch));
  let rollM: M3 | null = null;
  if (model.roll) rollM = rotX(model.roll);
  const lift = model.lift ?? 0;
  const rollH = model.rollHeight ?? 0;
  const dModel = mulT(m, VIEW);
  const lightModel = mulT(m, LIGHT);
  const dRolled = rollM ? mulT(rollM, dModel) : dModel;
  const lightRolled = rollM ? mulT(rollM, lightModel) : lightModel;
  const focusZ = view.focusZ ?? 0;

  for (let py = 0; py < view.h; py++) {
    for (let px = 0; px < view.w; px++) {
      const ox = (px + 0.5 - view.anchorX) / k;
      const oy = -(py + 0.5 - view.anchorY) / k;
      const world: V3 = [
        RIGHT[0] * ox + UP[0] * oy - VIEW[0] * 20,
        RIGHT[1] * ox + UP[1] * oy - VIEW[1] * 20,
        RIGHT[2] * ox + UP[2] * oy - VIEW[2] * 20 + focusZ - lift,
      ];
      let o = mulT(m, world);
      if (rollM) o = mulT(rollM, sub(o, [0, 0, rollH]));
      if (rollM) o = [o[0], o[1], o[2] + rollH];
      let best: Hit | null = null;
      for (const prim of model.prims) {
        const hit =
          prim.kind === "ellipsoid" ? hitEllipsoid(prim, o, dRolled) : hitBox(prim, o, dRolled);
        if (hit && (!best || hit.t < best.t)) best = hit;
      }
      if (!best) continue;
      const lambert = Math.max(0, dot(best.n, lightRolled));
      const band = lambert > 0.75 ? 1 : lambert > 0.45 ? 0.82 : lambert > 0.15 ? 0.64 : 0.5;
      const rim = Math.max(0, 1 + dot(best.n, dRolled)) ** 3 * 0.12;
      const base = rgb(best.isTop && best.top !== undefined ? best.top : best.color);
      const shade = best.glow + (1 - best.glow) * band;
      const i = (py * view.w + px) * 4;
      img.data[i] = Math.min(255, base[0] * shade + 255 * rim);
      img.data[i + 1] = Math.min(255, base[1] * shade + 255 * rim);
      img.data[i + 2] = Math.min(255, base[2] * shade + 255 * rim);
      img.data[i + 3] = 255;
    }
  }
  outline(img, OUTLINE);
  return img;
}

/** 在不透明区域外围画 1 像素描边。 */
export function outline(img: Image, color: number): void {
  const [r, g, b] = rgb(color);
  const alpha = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= img.w || y >= img.h ? 0 : (img.data[(y * img.w + x) * 4 + 3] ?? 0);
  const edge: number[] = [];
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (alpha(x, y) > 0) continue;
      if (alpha(x + 1, y) || alpha(x - 1, y) || alpha(x, y + 1) || alpha(x, y - 1))
        edge.push(y * img.w + x);
    }
  }
  for (const p of edge) {
    img.data[p * 4] = r;
    img.data[p * 4 + 1] = g;
    img.data[p * 4 + 2] = b;
    img.data[p * 4 + 3] = 255;
  }
}

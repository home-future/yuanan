/**
 * 原创模型（基本体组合）与五种动画的姿势。外观按 STYLE.md 的色板；
 * 不参照任何游戏的角色设计：雾术师是披雾蓝长袍、戴尖兜帽、持灯芯法杖的海岸术士，
 * 潮卫是穿海青色鳞甲、持圆盾和短刃的海岸守卫，潮猎是披苔绿短斗篷、背箭袋、持浮木长弓的滩涂猎手，
 * 潮裔爬行者是背上长藤壶的青灰色滩蟹。
 */
import type { AnimName } from "../../../src/content";
import { ball, limb, type Box, type Model, type Prim, type V3 } from "./render";

export const COLORS = {
  robe: 0x5f86a8,
  robeDark: 0x41627f,
  hood: 0x2f4a66,
  trim: 0xf2c14e,
  skin: 0xe6c3a0,
  eye: 0x1b2630,
  staff: 0x7a5a3a,
  orb: 0xbfe6f5,
  shell: 0x4b7d8c,
  shellTop: 0x6a9fae,
  claw: 0x3b6270,
  barnacle: 0xd9d0b4,
  leg: 0x355866,
  white: 0xf2f7f9,
  rock: 0x5c6770,
  rockTop: 0x7a8791,
  rockDark: 0x47515a,
  moss: 0x5f7d5a,
  armor: 0x3f7a7a,
  armorLight: 0x5c9c98,
  armorDark: 0x2a4f52,
  blade: 0xc9d6dc,
  shield: 0x6b4a32,
  shieldRim: 0xa88a52,
  leather: 0x8a6a48,
  leatherDark: 0x5e4630,
  cloak: 0x4f6e52,
  cloakDark: 0x3a5440,
  bow: 0xb08a5a,
  string: 0xe8e0cc,
} as const;

/** 每种动画的帧数与帧率（写进 content/sprites/<id>.json）。 */
export const ANIM_SPECS: Record<AnimName, { frames: number; frameRate: number; loop: boolean }> = {
  idle: { frames: 4, frameRate: 5, loop: true },
  walk: { frames: 6, frameRate: 10, loop: true },
  cast: { frames: 4, frameRate: 8, loop: true },
  hit: { frames: 3, frameRate: 12, loop: false },
  death: { frames: 5, frameRate: 8, loop: false },
};

const TAU = Math.PI * 2;

/** 雾术师，面朝 +x，脚底在原点，约 1.85 格高（≈72 像素）。t ∈ [0, 1) 是动画进度。 */
export function mistMage(anim: AnimName, t: number, yaw: number): Model {
  const C = COLORS;
  let bob = 0.015 * Math.sin(t * TAU);
  let lean = 0;
  let pitch = 0;
  let lift = 0;
  let footSwing = 0;
  let staffHand: V3 = [0.12, -0.34, 0.86];
  let otherHand: V3 = [0.08, 0.3, 0.8];
  let orbGlow = 0.55;
  let orbR = 0.085;
  const extras: Prim[] = [];

  if (anim === "walk") {
    bob = 0.04 * Math.abs(Math.sin(t * TAU));
    footSwing = Math.sin(t * TAU);
    lean = 0.08;
    staffHand = [0.16 + 0.06 * footSwing, -0.34, 0.86];
    otherHand = [0.08 - 0.12 * footSwing, 0.3, 0.8];
  } else if (anim === "cast") {
    const pulse = Math.sin(t * TAU);
    staffHand = [0.34, -0.22, 1.12 + 0.03 * pulse];
    otherHand = [0.42, 0.14, 1.22 + 0.05 * pulse];
    orbGlow = 0.85;
    orbR = 0.11 + 0.02 * pulse;
    for (let i = 0; i < 3; i++) {
      const a = t * TAU + (i * TAU) / 3;
      extras.push(
        ball(
          [0.5 + 0.12 * Math.cos(a), 0.14 + 0.12 * Math.sin(a), 1.3 + 0.08 * Math.sin(a * 2)],
          0.045,
          C.orb,
          0.9,
        ),
      );
    }
  } else if (anim === "hit") {
    pitch = -0.28 * Math.sin(Math.min(1, t * 1.5) * Math.PI);
    otherHand = [-0.05, 0.34, 0.95];
  } else if (anim === "death") {
    const p = Math.min(1, t * 1.25);
    pitch = -1.45 * p * p;
    lift = -0.05 * p;
    orbGlow = 0.55 * (1 - p);
    staffHand = [0.1, -0.4, 0.7];
  }

  const z = bob;
  const hem = 0.02 + z;
  const prims: Prim[] = [
    // 脚
    ball([0.12 + 0.16 * footSwing, -0.1, 0.05], [0.12, 0.07, 0.06], C.hood),
    ball([0.12 - 0.16 * footSwing, 0.1, 0.05], [0.12, 0.07, 0.06], C.hood),
    // 长袍：下摆、身体、腰带
    ball([lean * 0.3, 0, hem + 0.26], [0.36, 0.36, 0.3], C.robeDark),
    ball([lean * 0.6, 0, z + 0.66], [0.27, 0.27, 0.52], C.robe),
    ball([lean * 0.7, 0, z + 0.8], [0.28, 0.28, 0.05], C.trim),
    // 肩、披肩
    ball([lean, 0, z + 1.08], [0.24, 0.3, 0.13], C.hood),
    // 头与脸
    ball([lean + 0.03, 0, z + 1.3], 0.18, C.skin),
    ball([lean + 0.19, -0.065, z + 1.33], 0.032, C.eye),
    ball([lean + 0.19, 0.065, z + 1.33], 0.032, C.eye),
    // 尖兜帽（向后弯）
    ball([lean - 0.04, 0, z + 1.38], [0.23, 0.24, 0.16], C.hood),
    ball([lean - 0.1, 0, z + 1.55], [0.15, 0.16, 0.14], C.hood),
    ball([lean - 0.19, 0, z + 1.7], [0.08, 0.09, 0.1], C.hood),
    ball([lean - 0.27, 0, z + 1.78], 0.045, C.trim, 0.4),
    // 手臂
    limb([lean, -0.27, z + 1.05], [staffHand[0], staffHand[1], staffHand[2] + z], 0.075, C.robe),
    limb([lean, 0.27, z + 1.05], [otherHand[0], otherHand[1], otherHand[2] + z], 0.075, C.robe),
    ball([staffHand[0], staffHand[1], staffHand[2] + z], 0.06, C.skin),
    ball([otherHand[0], otherHand[1], otherHand[2] + z], 0.06, C.skin),
  ];
  // 法杖：从手下方 0.55 到手上方 0.95，顶上是灯芯球
  const sh: V3 = [staffHand[0], staffHand[1], staffHand[2] + z];
  const tilt = anim === "cast" ? 0.25 : 0.05;
  const top: V3 = [sh[0] + tilt, sh[1], sh[2] + 0.95];
  const bottom: V3 = [sh[0] - tilt * 0.6, sh[1], Math.max(0.03, sh[2] - 0.8)];
  prims.push(limb(bottom, top, 0.035, C.staff));
  prims.push(ball([top[0], top[1], top[2] + 0.04], [0.07, 0.07, 0.04], C.trim));
  prims.push(ball([top[0], top[1], top[2] + 0.12], orbR, C.orb, orbGlow));
  prims.push(...extras);

  return { prims, yaw, pitch, lift };
}

/** 潮裔爬行者，面朝 +x，约 0.75 格高、1.4 格宽。 */
export function tideCrawler(anim: AnimName, t: number, yaw: number): Model {
  const C = COLORS;
  let bob = 0.015 * Math.sin(t * TAU);
  let clawRaise = 0.04 * Math.sin(t * TAU);
  let clawReach = 0;
  let clawOpen = 0.04;
  let legPhase = 0;
  let legLift = 0;
  let pitch = 0;
  let roll = 0;
  let lift = 0;
  if (anim === "walk") {
    legPhase = t * TAU;
    legLift = 0.07;
    bob = 0.025 * Math.abs(Math.sin(t * TAU * 2));
  } else if (anim === "cast") {
    const s = Math.sin(t * TAU);
    clawRaise = 0.2 + 0.12 * s;
    clawReach = 0.1 * Math.max(0, -s);
    clawOpen = 0.06 + 0.06 * s;
  } else if (anim === "hit") {
    pitch = -0.25 * Math.sin(Math.min(1, t * 1.5) * Math.PI);
    clawRaise = 0.12;
  } else if (anim === "death") {
    const p = Math.min(1, t * 1.25);
    roll = Math.PI * 0.92 * p * p;
    lift = 0.05 * Math.sin(p * Math.PI);
    clawRaise = -0.05 * p;
  }
  const z = 0.06 + bob;
  const prims: Prim[] = [
    ball([0, 0, z + 0.26], [0.42, 0.5, 0.2], C.shell),
    ball([-0.05, 0, z + 0.36], [0.34, 0.42, 0.14], C.shellTop),
    ball([-0.1, -0.16, z + 0.48], 0.06, C.barnacle),
    ball([-0.2, 0.12, z + 0.46], 0.05, C.barnacle),
    ball([0.06, 0.2, z + 0.46], 0.045, C.barnacle),
    ball([-0.25, -0.05, z + 0.44], 0.04, C.barnacle),
  ];
  for (const side of [-1, 1]) {
    // 眼柄
    prims.push(limb([0.26, side * 0.12, z + 0.38], [0.33, side * 0.15, z + 0.58], 0.028, C.claw));
    prims.push(ball([0.34, side * 0.15, z + 0.61], 0.055, C.white));
    prims.push(ball([0.385, side * 0.15, z + 0.62], 0.028, C.eye));
    // 钳子
    const shoulder: V3 = [0.28, side * 0.38, z + 0.26];
    const wrist: V3 = [0.56 + clawReach, side * 0.48, z + 0.3 + clawRaise];
    prims.push(limb(shoulder, wrist, 0.07, C.claw));
    prims.push(ball([wrist[0] + 0.14, wrist[1], wrist[2] + clawOpen], [0.17, 0.1, 0.075], C.claw));
    prims.push(
      ball([wrist[0] + 0.12, wrist[1], wrist[2] - clawOpen - 0.02], [0.13, 0.07, 0.05], C.leg),
    );
    // 三对腿
    for (let i = 0; i < 3; i++) {
      const x = 0.12 - i * 0.2;
      const phase = legPhase + i * 2.1 + (side > 0 ? Math.PI : 0);
      const up = legLift * Math.max(0, Math.sin(phase));
      const knee: V3 = [x + 0.03, side * 0.66, z + 0.26 + up];
      prims.push(limb([x, side * 0.38, z + 0.2], knee, 0.04, C.leg));
      prims.push(
        limb(
          knee,
          [x + 0.06 + 0.05 * Math.cos(phase) * (legLift > 0 ? 1 : 0), side * 0.8, 0.02 + up],
          0.035,
          C.leg,
        ),
      );
    }
  }
  return { prims, yaw, pitch, roll, rollHeight: 0.3, lift };
}

/** 潮卫，面朝 +x，约 1.8 格高：海青色鳞甲、黄铜镶边、左臂圆盾、右手短刃，身形比雾术师宽。 */
export function tideWarden(anim: AnimName, t: number, yaw: number): Model {
  const C = COLORS;
  let bob = 0.012 * Math.sin(t * TAU);
  let lean = 0;
  let pitch = 0;
  let lift = 0;
  let footSwing = 0;
  let bladeHand: V3 = [0.16, -0.36, 0.78];
  let shieldHand: V3 = [0.26, 0.36, 0.86];
  let bladeTip: V3 = [0.5, -0.4, 1.02];

  if (anim === "walk") {
    bob = 0.035 * Math.abs(Math.sin(t * TAU));
    footSwing = Math.sin(t * TAU);
    lean = 0.06;
    bladeHand = [0.14 - 0.08 * footSwing, -0.36, 0.78];
    bladeTip = [bladeHand[0] + 0.34, -0.4, 1.0];
  } else if (anim === "cast") {
    // 攻击：短刃从上往前劈，盾往前顶
    const s = Math.sin(t * TAU);
    bladeHand = [0.3 + 0.12 * s, -0.3, 1.0 + 0.12 * s];
    bladeTip = [bladeHand[0] + 0.3 + 0.12 * s, -0.24, bladeHand[2] + 0.26 - 0.4 * Math.max(0, s)];
    shieldHand = [0.36, 0.3, 0.9];
    lean = 0.08 + 0.04 * s;
  } else if (anim === "hit") {
    pitch = -0.22 * Math.sin(Math.min(1, t * 1.5) * Math.PI);
    shieldHand = [0.32, 0.26, 1.0];
  } else if (anim === "death") {
    const p = Math.min(1, t * 1.25);
    pitch = -1.45 * p * p;
    lift = -0.05 * p;
    bladeHand = [0.1, -0.42, 0.62];
    bladeTip = [0.4, -0.5, 0.66];
  }

  const z = bob;
  const prims: Prim[] = [
    // 靴子与腿
    ball([0.12 + 0.16 * footSwing, -0.13, 0.06], [0.14, 0.08, 0.07], C.armorDark),
    ball([0.12 - 0.16 * footSwing, 0.13, 0.06], [0.14, 0.08, 0.07], C.armorDark),
    limb([0.06 + 0.1 * footSwing, -0.13, 0.1], [lean * 0.3, -0.12, z + 0.5], 0.08, C.armorDark),
    limb([0.06 - 0.1 * footSwing, 0.13, 0.1], [lean * 0.3, 0.12, z + 0.5], 0.08, C.armorDark),
    // 甲裙、躯干、腰带
    ball([lean * 0.4, 0, z + 0.52], [0.3, 0.32, 0.16], C.armorDark),
    ball([lean * 0.6, 0, z + 0.8], [0.29, 0.34, 0.32], C.armor),
    ball([lean * 0.6 + 0.06, 0, z + 0.86], [0.22, 0.24, 0.2], C.armorLight),
    ball([lean * 0.6, 0, z + 0.58], [0.3, 0.34, 0.05], C.trim),
    // 肩甲
    ball([lean, -0.33, z + 1.1], [0.16, 0.14, 0.11], C.armorLight),
    ball([lean, 0.33, z + 1.1], [0.16, 0.14, 0.11], C.armorLight),
    ball([lean, -0.33, z + 1.17], [0.1, 0.09, 0.04], C.trim),
    ball([lean, 0.33, z + 1.17], [0.1, 0.09, 0.04], C.trim),
    // 头盔与脸
    ball([lean + 0.04, 0, z + 1.32], 0.17, C.skin),
    ball([lean + 0.19, -0.06, z + 1.33], 0.03, C.eye),
    ball([lean + 0.19, 0.06, z + 1.33], 0.03, C.eye),
    ball([lean - 0.01, 0, z + 1.41], [0.2, 0.2, 0.13], C.armor),
    ball([lean - 0.03, 0, z + 1.53], [0.05, 0.05, 0.1], C.trim),
    // 手臂
    limb([lean, -0.33, z + 1.04], [bladeHand[0], bladeHand[1], bladeHand[2] + z], 0.08, C.armor),
    limb([lean, 0.33, z + 1.04], [shieldHand[0], shieldHand[1], shieldHand[2] + z], 0.08, C.armor),
    ball([bladeHand[0], bladeHand[1], bladeHand[2] + z], 0.065, C.armorDark),
  ];
  // 短刃：护手 + 刃
  const hand: V3 = [bladeHand[0], bladeHand[1], bladeHand[2] + z];
  const tip: V3 = [bladeTip[0], bladeTip[1], bladeTip[2] + z];
  prims.push(ball([hand[0] + 0.03, hand[1], hand[2] + 0.06], [0.04, 0.1, 0.03], C.trim));
  prims.push(limb([hand[0] + 0.04, hand[1], hand[2] + 0.08], tip, 0.035, C.blade));
  // 圆盾：贴在左臂外侧，盾心是灯塔暖黄
  const sc: V3 = [shieldHand[0] + 0.06, shieldHand[1] + 0.12, shieldHand[2] + z];
  prims.push(ball(sc, [0.08, 0.05, 0.3], C.shieldRim));
  prims.push(ball([sc[0] + 0.02, sc[1] + 0.02, sc[2]], [0.07, 0.04, 0.25], C.shield));
  prims.push(ball([sc[0] + 0.05, sc[1] + 0.04, sc[2]], 0.06, C.trim, 0.25));

  return { prims, yaw, pitch, lift };
}

/** 潮猎，面朝 +x，约 1.75 格高：苔绿短斗篷、皮甲、背上箭袋、左手浮木长弓，身形比雾术师瘦。 */
export function tideHunter(anim: AnimName, t: number, yaw: number): Model {
  const C = COLORS;
  let bob = 0.012 * Math.sin(t * TAU);
  let lean = 0;
  let pitch = 0;
  let lift = 0;
  let footSwing = 0;
  let bowHand: V3 = [0.2, 0.3, 0.86];
  let drawHand: V3 = [0.12, -0.3, 0.82];
  let bowRaise = 0;

  if (anim === "walk") {
    bob = 0.035 * Math.abs(Math.sin(t * TAU));
    footSwing = Math.sin(t * TAU);
    lean = 0.05;
    bowHand = [0.16 + 0.06 * footSwing, 0.3, 0.84];
  } else if (anim === "cast") {
    // 举弓拉弦：弓手前伸，拉弦手往后拉
    const s = 0.5 + 0.5 * Math.sin(t * TAU);
    bowRaise = 1;
    bowHand = [0.52, 0.08, 1.12];
    drawHand = [0.3 - 0.22 * s, -0.04, 1.12];
    lean = 0.04;
  } else if (anim === "hit") {
    pitch = -0.24 * Math.sin(Math.min(1, t * 1.5) * Math.PI);
  } else if (anim === "death") {
    const p = Math.min(1, t * 1.25);
    pitch = -1.45 * p * p;
    lift = -0.05 * p;
    bowHand = [0.2, 0.42, 0.5];
  }

  const z = bob;
  const prims: Prim[] = [
    // 靴子与腿
    ball([0.1 + 0.15 * footSwing, -0.11, 0.05], [0.12, 0.07, 0.06], C.leatherDark),
    ball([0.1 - 0.15 * footSwing, 0.11, 0.05], [0.12, 0.07, 0.06], C.leatherDark),
    limb([0.05 + 0.1 * footSwing, -0.11, 0.1], [lean * 0.3, -0.1, z + 0.5], 0.065, C.leather),
    limb([0.05 - 0.1 * footSwing, 0.11, 0.1], [lean * 0.3, 0.1, z + 0.5], 0.065, C.leather),
    // 躯干、腰带、斗篷
    ball([lean * 0.5, 0, z + 0.62], [0.2, 0.24, 0.16], C.leather),
    ball([lean * 0.6, 0, z + 0.86], [0.21, 0.25, 0.26], C.leatherDark),
    ball([lean * 0.6, 0, z + 0.6], [0.22, 0.26, 0.04], C.trim),
    ball([lean * 0.6 - 0.12, 0, z + 0.92], [0.14, 0.3, 0.3], C.cloak),
    // 背上箭袋
    limb([lean - 0.2, 0.1, z + 0.7], [lean - 0.26, -0.08, z + 1.2], 0.07, C.leatherDark),
    ball([lean - 0.27, -0.09, z + 1.24], [0.05, 0.08, 0.04], C.white),
    // 头与兜帽
    ball([lean + 0.04, 0, z + 1.27], 0.16, C.skin),
    ball([lean + 0.18, -0.055, z + 1.28], 0.028, C.eye),
    ball([lean + 0.18, 0.055, z + 1.28], 0.028, C.eye),
    ball([lean - 0.03, 0, z + 1.35], [0.19, 0.2, 0.14], C.cloakDark),
    ball([lean - 0.12, 0, z + 1.16], [0.1, 0.22, 0.1], C.cloak),
    // 手臂
    limb([lean, -0.25, z + 1.02], [drawHand[0], drawHand[1], drawHand[2] + z], 0.06, C.leather),
    limb([lean, 0.25, z + 1.02], [bowHand[0], bowHand[1], bowHand[2] + z], 0.06, C.leather),
    ball([drawHand[0], drawHand[1], drawHand[2] + z], 0.05, C.skin),
  ];
  // 长弓：举弓时竖在身前，平时斜挎在左手
  const bh: V3 = [bowHand[0], bowHand[1], bowHand[2] + z];
  const top: V3 = bowRaise
    ? [bh[0] - 0.06, bh[1], bh[2] + 0.5]
    : [bh[0] - 0.1, bh[1] + 0.06, bh[2] + 0.48];
  const bottom: V3 = bowRaise
    ? [bh[0] - 0.06, bh[1], bh[2] - 0.5]
    : [bh[0] + 0.12, bh[1] - 0.04, bh[2] - 0.44];
  const mid: V3 = [bh[0] + 0.06, bh[1], bh[2]];
  prims.push(limb(top, mid, 0.03, C.bow));
  prims.push(limb(mid, bottom, 0.03, C.bow));
  const pull: V3 = bowRaise
    ? [drawHand[0], drawHand[1], drawHand[2] + z]
    : [bh[0] - 0.02, bh[1], bh[2]];
  prims.push(limb(top, pull, 0.008, C.string));
  prims.push(limb(pull, bottom, 0.008, C.string));
  prims.push(ball(bh, 0.05, C.skin));

  return { prims, yaw, pitch, lift };
}

/** 礁石墙：一格的方块加几块碎石。height 单位为格。 */
export function rockWall(height: number, seed: number): Model {
  const C = COLORS;
  const rnd = (n: number): number => {
    const x = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const box = (min: V3, max: V3, color: number, top: number): Box => ({
    kind: "box",
    min,
    max,
    color,
    top,
  });
  const prims: Prim[] = [
    box([-0.5, -0.5, 0], [0.5, 0.5, height], C.rock, C.rockTop),
    box(
      [-0.42 + rnd(1) * 0.1, -0.4, height],
      [0.1 + rnd(2) * 0.2, 0.15 + rnd(3) * 0.2, height + 0.08 + rnd(4) * 0.1],
      C.rockDark,
      C.rockTop,
    ),
  ];
  if (height > 0.6) {
    prims.push(ball([0.2 - rnd(5) * 0.3, 0.2, height + 0.02], [0.16, 0.14, 0.06], C.moss));
  }
  return { prims, yaw: 0 };
}

/** 灯塔湾的港口与潮洞道具（M1-07）。都是 1×1 格，height 单位为格，不超过 2.3 格（帧高 128 像素）。 */
export type BayPropKind =
  | "house-wall"
  | "fence"
  | "crate"
  | "barrel"
  | "lamp-post"
  | "lighthouse"
  | "cave-wall"
  | "cave-pillar";

const BAY = {
  plank: 0x9a7a52,
  plankTop: 0xb89668,
  plankDark: 0x6e5538,
  roof: 0x7d4434,
  roofTop: 0x9a5a44,
  stone: 0xc9c3b4,
  stoneTop: 0xe0dacb,
  lamp: 0xffd27a,
  cave: 0x3e464d,
  caveTop: 0x56616a,
  caveDark: 0x2c3338,
} as const;

export function bayProp(kind: BayPropKind, seed: number): Model {
  const box = (min: V3, max: V3, color: number, top: number): Box => ({
    kind: "box",
    min,
    max,
    color,
    top,
  });
  const rnd = (n: number): number => {
    const x = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const prims: Prim[] = [];
  switch (kind) {
    case "house-wall":
      // 木板墙加一层红褐色屋檐
      prims.push(box([-0.5, -0.5, 0], [0.5, 0.5, 1.35], BAY.plank, BAY.plankTop));
      prims.push(box([-0.5, -0.5, 0.55], [0.5, 0.5, 0.62], BAY.plankDark, BAY.plankDark));
      prims.push(box([-0.5, -0.5, 1.35], [0.5, 0.5, 1.6], BAY.roof, BAY.roofTop));
      break;
    case "fence":
      prims.push(box([-0.45, -0.08, 0], [-0.3, 0.08, 0.55], BAY.plankDark, BAY.plank));
      prims.push(box([0.3, -0.08, 0], [0.45, 0.08, 0.55], BAY.plankDark, BAY.plank));
      prims.push(box([-0.5, -0.06, 0.3], [0.5, 0.06, 0.45], BAY.plank, BAY.plankTop));
      break;
    case "crate":
      prims.push(box([-0.36, -0.36, 0], [0.36, 0.36, 0.68], BAY.plank, BAY.plankTop));
      prims.push(box([-0.37, -0.37, 0.3], [0.37, 0.37, 0.38], BAY.plankDark, BAY.plankDark));
      break;
    case "barrel":
      prims.push(ball([0, 0, 0.38], [0.3, 0.3, 0.4], BAY.plankDark));
      prims.push(ball([0, 0, 0.38], [0.31, 0.31, 0.06], COLORS.rockDark));
      break;
    case "lamp-post":
      prims.push(box([-0.07, -0.07, 0], [0.07, 0.07, 1.45], COLORS.rockDark, COLORS.rock));
      prims.push(ball([0, 0, 1.58], 0.16, BAY.lamp, 0.9));
      break;
    case "lighthouse":
      prims.push(box([-0.48, -0.48, 0], [0.48, 0.48, 1.8], BAY.stone, BAY.stoneTop));
      prims.push(box([-0.5, -0.5, 0.9], [0.5, 0.5, 1.02], BAY.roof, BAY.roofTop));
      prims.push(ball([0, 0, 1.98], 0.22, BAY.lamp, 1));
      break;
    case "cave-wall":
      prims.push(box([-0.5, -0.5, 0], [0.5, 0.5, 1.7 + rnd(1) * 0.3], BAY.cave, BAY.caveTop));
      prims.push(
        box(
          [-0.4 + rnd(2) * 0.1, -0.42, 1.6],
          [0.1 + rnd(3) * 0.2, 0.1 + rnd(4) * 0.2, 1.95 + rnd(5) * 0.2],
          BAY.caveDark,
          BAY.caveTop,
        ),
      );
      break;
    case "cave-pillar":
      prims.push(ball([0, 0, 0.55], [0.32, 0.32, 0.6], BAY.cave));
      prims.push(ball([0.05, 0.02, 1.15], [0.18, 0.18, 0.35], BAY.caveTop));
      break;
  }
  return { prims, yaw: 0 };
}

// ---- M1-08：普通怪与精英怪 ----

const MONSTER_COLORS = {
  kelp: 0x4f7a45,
  kelpDark: 0x36573a,
  kelpLight: 0x77a05e,
  glow: 0xd8f07a,
  bat: 0x4a4458,
  batDark: 0x332f3e,
  batWing: 0x6a5f7a,
  fang: 0xf2ede0,
  brute: 0x7a5a48,
  bruteTop: 0x9a7660,
  bruteClaw: 0x5e4436,
  bruteLeg: 0x4a362c,
  seerRobe: 0x2f5e5a,
  seerRobeDark: 0x214240,
  seerHood: 0x1d3634,
  seerSkin: 0x8fb8a8,
  coral: 0xd86a5a,
  pearl: 0xe8f4f0,
  rust: 0x9a4f2e,
  rustLight: 0xc0703f,
  rustDark: 0x6a3420,
  iron: 0x5a5f63,
  ironDark: 0x3a3e42,
  drowned: 0x7d9a8e,
} as const;

/** 把模型里每个基本体按原点缩放（脚底点不动）。 */
function scaled(model: Model, k: number): Model {
  const prims = model.prims.map((p): Prim => {
    if (p.kind === "box") {
      return {
        ...p,
        min: [p.min[0] * k, p.min[1] * k, p.min[2] * k],
        max: [p.max[0] * k, p.max[1] * k, p.max[2] * k],
      };
    }
    return {
      ...p,
      c: [p.c[0] * k, p.c[1] * k, p.c[2] * k],
      r: [p.r[0] * k, p.r[1] * k, p.r[2] * k],
    };
  });
  return {
    ...model,
    prims,
    rollHeight: model.rollHeight === undefined ? undefined : model.rollHeight * k,
  };
}

/** 按颜色表换色，表里没有的颜色不变。 */
function recolored(model: Model, map: Readonly<Record<number, number>>): Model {
  return {
    ...model,
    prims: model.prims.map((p) => {
      const color = map[p.color] ?? p.color;
      if (p.kind === "box")
        return { ...p, color, top: p.top === undefined ? undefined : (map[p.top] ?? p.top) };
      return { ...p, color };
    }),
  };
}

/** 藻团游荡者：一堆会走的海藻，顶上两点黄绿色的光，约 1.2 格高。 */
export function kelpShambler(anim: AnimName, t: number, yaw: number): Model {
  const C = MONSTER_COLORS;
  let sway = 0.05 * Math.sin(t * TAU);
  let bob = 0.015 * Math.sin(t * TAU);
  let lash = 0;
  let pitch = 0;
  let roll = 0;
  let lift = 0;
  let glow = 0.8;
  if (anim === "walk") {
    sway = 0.1 * Math.sin(t * TAU);
    bob = 0.04 * Math.abs(Math.sin(t * TAU));
  } else if (anim === "cast") {
    lash = 0.5 + 0.5 * Math.sin(t * TAU);
  } else if (anim === "hit") {
    pitch = -0.25 * Math.sin(Math.min(1, t * 1.5) * Math.PI);
  } else if (anim === "death") {
    const p = Math.min(1, t * 1.25);
    roll = 1.3 * p * p;
    lift = -0.12 * p;
    glow = 0.8 * (1 - p);
  }
  const z = bob;
  const prims: Prim[] = [
    ball([0, 0, z + 0.3], [0.42, 0.44, 0.32], C.kelpDark),
    ball([sway * 0.5, 0, z + 0.65], [0.34, 0.36, 0.3], C.kelp),
    ball([sway, 0.02, z + 0.95], [0.24, 0.26, 0.22], C.kelpLight),
    ball([0.2 + sway, -0.09, z + 0.98], 0.045, C.glow, glow),
    ball([0.2 + sway, 0.09, z + 0.98], 0.045, C.glow, glow),
  ];
  // 垂下来的藻叶
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    const x = 0.34 * Math.cos(a);
    const y = 0.36 * Math.sin(a);
    prims.push(
      limb([x * 0.8, y * 0.8, z + 0.75], [x * 1.15 + sway, y * 1.15, z + 0.12], 0.05, C.kelpDark),
    );
  }
  // 两条鞭状藻臂，攻击时往前甩
  for (const side of [-1, 1]) {
    const hand: V3 = [0.35 + 0.35 * lash, side * (0.42 - 0.2 * lash), z + 0.55 + 0.35 * lash];
    prims.push(limb([0.12, side * 0.32, z + 0.75], hand, 0.06, C.kelp));
    prims.push(ball(hand, 0.08, C.kelpLight));
  }
  return { prims, yaw, pitch, roll, rollHeight: 0.4, lift };
}

/** 洞穴掠蝠：悬在半空的紫灰色大蝠，翼展约 1.3 格；死亡时落到地上。 */
export function caveFlitter(anim: AnimName, t: number, yaw: number): Model {
  const C = MONSTER_COLORS;
  let hover = 0.85 + 0.06 * Math.sin(t * TAU);
  let flap = Math.sin(t * TAU * 2);
  let lunge = 0;
  let pitch = 0;
  let roll = 0;
  const lift = 0;
  if (anim === "idle") flap = Math.sin(t * TAU);
  else if (anim === "walk") {
    flap = Math.sin(t * TAU * 2);
    pitch = 0.15;
  } else if (anim === "cast") {
    lunge = 0.25 * Math.max(0, Math.sin(t * TAU));
    flap = Math.sin(t * TAU * 2) * 0.6;
  } else if (anim === "hit") {
    pitch = -0.3 * Math.sin(Math.min(1, t * 1.5) * Math.PI);
    flap = 0.8;
  } else if (anim === "death") {
    const p = Math.min(1, t * 1.25);
    hover = 0.85 * (1 - p * p) + 0.12 * p * p;
    roll = 1.4 * p;
    flap = -0.6 * p;
  }
  const z = hover;
  const prims: Prim[] = [
    ball([lunge, 0, z], [0.2, 0.17, 0.22], C.bat),
    ball([lunge + 0.18, 0, z + 0.14], 0.13, C.batDark),
    // 耳朵、眼睛、獠牙
    ball([lunge + 0.15, -0.08, z + 0.3], [0.04, 0.03, 0.09], C.batDark),
    ball([lunge + 0.15, 0.08, z + 0.3], [0.04, 0.03, 0.09], C.batDark),
    ball([lunge + 0.29, -0.05, z + 0.17], 0.025, C.glow, 0.9),
    ball([lunge + 0.29, 0.05, z + 0.17], 0.025, C.glow, 0.9),
    ball([lunge + 0.3, -0.03, z + 0.06], [0.015, 0.012, 0.04], C.fang),
    ball([lunge + 0.3, 0.03, z + 0.06], [0.015, 0.012, 0.04], C.fang),
    // 脚爪
    limb([lunge - 0.05, -0.06, z - 0.15], [lunge - 0.08, -0.07, z - 0.32], 0.025, C.batDark),
    limb([lunge - 0.05, 0.06, z - 0.15], [lunge - 0.08, 0.07, z - 0.32], 0.025, C.batDark),
  ];
  for (const side of [-1, 1]) {
    const tipZ = z + 0.3 * flap;
    const elbow: V3 = [lunge + 0.02, side * 0.36, z + 0.1 + 0.18 * flap];
    const tip: V3 = [lunge - 0.08, side * 0.68, tipZ];
    prims.push(limb([lunge, side * 0.12, z + 0.05], elbow, 0.03, C.batDark));
    prims.push(limb(elbow, tip, 0.025, C.batDark));
    // 翼膜：两片扁椭球
    prims.push(
      ball(
        [lunge - 0.04, side * 0.3, z + 0.02 + 0.12 * flap],
        [0.16, 0.2, 0.03 + 0.04 * Math.abs(flap)],
        C.batWing,
      ),
    );
    prims.push(
      ball(
        [lunge - 0.1, side * 0.55, tipZ - 0.06],
        [0.12, 0.14, 0.03 + 0.05 * Math.abs(flap)],
        C.batWing,
      ),
    );
  }
  return { prims, yaw, pitch, roll, rollHeight: 0.2, lift };
}

/** 藤壶巨蟹（精英）：比潮裔爬行者大一圈的赭褐色老蟹，壳上长满藤壶。 */
export function barnacleBrute(anim: AnimName, t: number, yaw: number): Model {
  const base = tideCrawler(anim, t, yaw);
  const C = COLORS;
  const M = MONSTER_COLORS;
  const recolor = recolored(base, {
    [C.shell]: M.brute,
    [C.shellTop]: M.bruteTop,
    [C.claw]: M.bruteClaw,
    [C.leg]: M.bruteLeg,
  });
  // 背上多加一圈藤壶
  const z = 0.06;
  for (const [x, y] of [
    [0.05, -0.25],
    [-0.15, 0.25],
    [0.12, 0.05],
    [-0.3, -0.18],
  ] as const) {
    recolor.prims.push(ball([x, y, z + 0.47], 0.06, C.barnacle));
  }
  return scaled(recolor, 1.3);
}

/** 潮雾祭司（精英）：驼背的海青色长袍施法者，头上一道鳍冠，持珊瑚杖。 */
export function tideSeer(anim: AnimName, t: number, yaw: number): Model {
  const C = COLORS;
  const M = MONSTER_COLORS;
  const base = recolored(mistMage(anim, t, yaw), {
    [C.robe]: M.seerRobe,
    [C.robeDark]: M.seerRobeDark,
    [C.hood]: M.seerHood,
    [C.skin]: M.seerSkin,
    [C.staff]: M.coral,
    [C.orb]: M.pearl,
    [C.trim]: M.coral,
  });
  // 鳍冠：头顶到脑后的一串扁椭球
  for (let i = 0; i < 4; i++) {
    base.prims.push(
      ball(
        [-0.02 - i * 0.09, 0, 1.5 + 0.1 * Math.sin((i / 3) * Math.PI)],
        [0.06, 0.02, 0.1],
        M.coral,
      ),
    );
  }
  return { ...base, pitch: (base.pitch ?? 0) + 0.12 };
}

/**
 * 锈锚（首领，M1-09）：沉船上的锚与锚链被潮雾附身，拼成的高大人形。全身锈红铁甲，
 * 背上竖着一只铁锚，右手拖着锚链。比潮卫高约一半。
 */
export function rustAnchor(anim: AnimName, t: number, yaw: number): Model {
  const C = COLORS;
  const M = MONSTER_COLORS;
  const base = recolored(tideWarden(anim, t, yaw), {
    [C.armor]: M.rust,
    [C.armorLight]: M.rustLight,
    [C.armorDark]: M.rustDark,
    [C.shield]: M.ironDark,
    [C.shieldRim]: M.rust,
    [C.blade]: M.iron,
    [C.skin]: M.drowned,
    [C.leather]: M.ironDark,
    [C.leatherDark]: M.ironDark,
  });
  // 背上的锚：锚杆、横杆、顶环、两只锚爪
  const x = -0.3;
  base.prims.push(
    limb([x, 0, 0.45], [x, 0, 1.75], 0.06, M.iron),
    limb([x, -0.32, 1.5], [x, 0.32, 1.5], 0.05, M.iron),
    ball([x, 0, 1.82], [0.05, 0.09, 0.09], M.rust),
    limb([x, 0, 0.45], [x, -0.38, 0.75], 0.05, M.iron),
    limb([x, 0, 0.45], [x, 0.38, 0.75], 0.05, M.iron),
    ball([x, -0.4, 0.8], 0.07, M.rustLight),
    ball([x, 0.4, 0.8], 0.07, M.rustLight),
  );
  // 锚链：从右手垂到地上的一串链环
  for (let i = 0; i < 5; i++) {
    base.prims.push(ball([0.1 + i * 0.05, -0.42, 0.72 - i * 0.15], 0.045, M.ironDark));
  }
  return scaled(base, 1.45);
}

// ---- M1-14：NPC ----
// 镇上的 8 个 NPC 用三种人形（长袍、鳞甲、短斗篷）换色并加一两件小道具，只渲染 idle 与 walk。

/** NPC 的外观。base 是借用的人形，colors 是换色表，extras 是加在身上的道具（脚底为原点、面朝 +x）。 */
interface NpcLook {
  base: (anim: AnimName, t: number, yaw: number) => Model;
  colors: Readonly<Record<number, number>>;
  extras?: (bob: number) => Prim[];
  scale?: number;
}

const NPC_LOOKS: Record<string, NpcLook> = {
  // 灯塔守望者：深海军蓝长袍，法杖顶上是一盏暖黄的提灯
  "lighthouse-keeper": {
    base: mistMage,
    colors: {
      [COLORS.robe]: 0x3a4a6a,
      [COLORS.robeDark]: 0x2a3650,
      [COLORS.hood]: 0x1f2a3e,
      [COLORS.staff]: 0x5a4632,
      [COLORS.orb]: 0xffd27a,
    },
  },
  // 港务长：藏青外套、皮背带，头戴宽檐帽
  harbormaster: {
    base: tideHunter,
    colors: {
      [COLORS.cloak]: 0x2f4a66,
      [COLORS.cloakDark]: 0x223650,
      [COLORS.bow]: 0x6b4a32,
      [COLORS.string]: 0x6b4a32,
    },
    extras: (z) => [
      ball([0.02, 0, z + 1.47], [0.3, 0.3, 0.035], 0x223650),
      ball([0.02, 0, z + 1.53], [0.17, 0.17, 0.08], 0x223650),
      ball([0.02, 0, z + 1.5], [0.18, 0.18, 0.02], COLORS.trim),
    ],
  },
  // 铁匠：皮围裙、铁色护手，体格更壮
  blacksmith: {
    base: tideWarden,
    colors: {
      [COLORS.armor]: 0x6b4a32,
      [COLORS.armorLight]: 0x8a6a48,
      [COLORS.armorDark]: 0x4a3422,
      [COLORS.blade]: 0x5a5f63,
      [COLORS.shield]: 0x3a3e42,
      [COLORS.shieldRim]: 0x5a5f63,
      [COLORS.trim]: 0xc0703f,
    },
    scale: 1.08,
  },
  // 药师：苔绿长袍，杖头是一束草药
  herbalist: {
    base: mistMage,
    colors: {
      [COLORS.robe]: 0x5f7d5a,
      [COLORS.robeDark]: 0x41583e,
      [COLORS.hood]: 0x2f4a33,
      [COLORS.orb]: 0xbfe6a0,
      [COLORS.trim]: 0xd8b45a,
    },
  },
  // 杂货商：酒红斗篷，背着一只大包袱
  merchant: {
    base: tideHunter,
    colors: {
      [COLORS.cloak]: 0x7a3a2e,
      [COLORS.cloakDark]: 0x5a2a22,
      [COLORS.bow]: 0x8a6a48,
      [COLORS.string]: 0x8a6a48,
    },
    extras: (z) => [ball([-0.3, 0, z + 1.0], [0.18, 0.24, 0.26], 0xc8a77a)],
  },
  // 旅店老板娘：暖棕长裙、米白头巾，杖换成木勺般的浅色
  innkeeper: {
    base: mistMage,
    colors: {
      [COLORS.robe]: 0xb07a52,
      [COLORS.robeDark]: 0x8a5a3e,
      [COLORS.hood]: 0xe8e0cc,
      [COLORS.staff]: 0xc8a77a,
      [COLORS.orb]: 0xf0e2c8,
      [COLORS.trim]: 0xf0e2c8,
    },
  },
  // 镇门守卫：钢灰鳞甲、暖黄饰边
  "town-guard": {
    base: tideWarden,
    colors: {
      [COLORS.armor]: 0x5a6f7a,
      [COLORS.armorLight]: 0x7a8f9a,
      [COLORS.armorDark]: 0x3a4a54,
    },
  },
  // 潮洞斥候：灰绿斗篷，额头一圈布带
  "tide-scout": {
    base: tideHunter,
    colors: {
      [COLORS.cloak]: 0x3a4a44,
      [COLORS.cloakDark]: 0x2a3632,
    },
    extras: (z) => [ball([0.03, 0, z + 1.36], [0.19, 0.19, 0.035], 0x9a4f2e)],
  },
};

/** 8 个 NPC 的 id（content/npcs/ 的文件名），精灵 id 是 `npc-<id>`。 */
export const NPC_IDS = Object.keys(NPC_LOOKS);

/** 返回某个 NPC 的模型函数。 */
export function npcModel(id: string): (anim: AnimName, t: number, yaw: number) => Model {
  const look = NPC_LOOKS[id];
  if (!look) throw new Error(`没有 NPC ${id} 的外观`);
  return (anim, t, yaw) => {
    const base = recolored(look.base(anim, t, yaw), look.colors);
    const bob = anim === "walk" ? 0.04 * Math.abs(Math.sin(t * TAU)) : 0.015 * Math.sin(t * TAU);
    if (look.extras) base.prims.push(...look.extras(bob));
    return look.scale ? scaled(base, look.scale) : base;
  };
}

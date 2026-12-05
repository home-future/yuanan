import Phaser from "phaser";
import {
  ANIM_NAMES,
  frameName,
  renderedDirs,
  type AnimName,
  type Dir8,
  type SpriteDef,
} from "../../content";
import type { Vec2 } from "../../sim";
import { depthKey, frameDir, project, selectAnim, toDir8 } from "../iso/iso";

/** 动画 key：`<spriteId>:<anim>:<dir>`。 */
export function animKey(spriteId: string, anim: AnimName, dir: Dir8): string {
  return `${spriteId}:${anim}:${dir}`;
}

/** 为一个精灵注册全部动画；返回缺失的帧名（renderSnapshot 的 missingFrames）。 */
export function registerSpriteAnims(scene: Phaser.Scene, sprite: SpriteDef): string[] {
  const missing: string[] = [];
  const texture = scene.textures.exists(sprite.atlas) ? scene.textures.get(sprite.atlas) : null;
  for (const anim of ANIM_NAMES) {
    const spec = sprite.anims[anim];
    if (!spec) continue;
    for (const dir of renderedDirs(sprite)) {
      const key = animKey(sprite.id, anim, dir);
      if (scene.anims.exists(key)) continue;
      const frames: Phaser.Types.Animations.AnimationFrame[] = [];
      for (let i = 0; i < spec.frames; i++) {
        const name = frameName(sprite.id, anim, dir, i);
        if (!texture?.has(name)) missing.push(`${sprite.atlas}:${name}`);
        else frames.push({ key: sprite.atlas, frame: name });
      }
      if (frames.length > 0) {
        scene.anims.create({ key, frames, frameRate: spec.frameRate, repeat: spec.loop ? -1 : 0 });
      }
    }
  }
  return missing;
}

const FLASH_MS = 80;
const DEATH_FADE_DELAY_MS = 2000;
const BAR_W = 46;

/** 一个实体（玩家或怪物）的画面。精灵上不保存游戏状态，每帧由 GameState 同步。 */
export class EntityView {
  readonly sprite: Phaser.GameObjects.Sprite;
  private readonly nameText: Phaser.GameObjects.Text | null;
  anim: AnimName = "idle";
  dir: Dir8 = "s";
  depth = 0;
  /** 最近一次（弹道到达后的）受击时间。 */
  lastHitAtMs: number | null = null;
  /** 已结算、但弹道还没飞到的伤害。 */
  pendingDamage = 0;
  pendingHits = 0;
  private flashUntil = 0;
  private deadSince: number | null = null;
  private last: Vec2 | null = null;
  screenX = 0;
  screenY = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    readonly id: number,
    readonly def: SpriteDef,
    name: string | null,
  ) {
    this.sprite = scene.add
      .sprite(0, 0, def.atlas, frameName(def.id, "idle", "s", 0))
      .setOrigin(def.anchor.x, def.anchor.y)
      .setScale(def.scale);
    this.nameText = name
      ? scene.add
          .text(0, 0, name, {
            fontFamily: "sans-serif",
            fontSize: "13px",
            color: "#f4e7c5",
            stroke: "#10181d",
            strokeThickness: 3,
          })
          .setOrigin(0.5, 1)
      : null;
  }

  /** 胸口位置（弹道起点、命中点、飘字用），屏幕像素。 */
  chest(): { x: number; y: number } {
    return { x: this.screenX, y: this.screenY - this.def.hitArea.h * 0.55 };
  }

  head(): { x: number; y: number } {
    return { x: this.screenX, y: this.screenY - this.def.hitArea.h - 6 };
  }

  flash(nowMs: number): void {
    this.flashUntil = nowMs + FLASH_MS;
    this.lastHitAtMs = nowMs;
  }

  /**
   * pos 是插值后的格坐标；facing 是用来定朝向的规则层向量（施法时指向目标）。
   * dead 为 true 但还有弹道没到时，先不播死亡。
   */
  update(input: { pos: Vec2; facing: Vec2; casting: boolean; dead: boolean; nowMs: number }): void {
    const { pos, nowMs } = input;
    const moved = this.last !== null && Math.hypot(pos.x - this.last.x, pos.y - this.last.y) > 0.01;
    this.last = { ...pos };
    const dead = input.dead && this.pendingHits === 0;
    const prev = this.anim;
    this.anim = selectAnim(prev, {
      dead,
      casting: input.casting,
      moved,
      lastHitAtMs: this.lastHitAtMs,
      nowMs,
    });
    if (!dead) this.dir = toDir8(input.facing, this.dir);

    const s = project(pos);
    this.screenX = s.sx;
    this.screenY = s.sy;
    this.depth = depthKey("entity", pos, this.id);
    const fd = frameDir(this.def, this.dir);
    const key = animKey(this.def.id, this.anim, fd.dir);
    if (this.sprite.anims.currentAnim?.key !== key && this.scene.anims.exists(key)) {
      // 同一种动画换方向时接着播，不从头开始
      const progress = prev === this.anim ? this.sprite.anims.getProgress() : 0;
      this.sprite.play(key);
      if (progress > 0 && this.anim !== "death" && this.anim !== "hit")
        this.sprite.anims.setProgress(progress);
    }
    this.sprite.setFlipX(fd.flipX).setPosition(s.sx, s.sy).setDepth(this.depth);

    if (nowMs < this.flashUntil) this.sprite.setTintFill(0xffffff);
    else this.sprite.clearTint();

    if (dead) {
      this.deadSince ??= nowMs;
      const fade = Math.max(0, 1 - (nowMs - this.deadSince - DEATH_FADE_DELAY_MS) / 600);
      this.sprite.setAlpha(fade);
    } else {
      this.deadSince = null;
      this.sprite.setAlpha(1);
    }
    if (this.nameText) {
      this.nameText
        .setPosition(s.sx, s.sy - this.def.hitArea.h - 14)
        .setDepth(9000)
        .setVisible(!dead);
    }
  }

  get isDeadShown(): boolean {
    return this.deadSince !== null;
  }

  /** 头顶血条（显示血量，弹道到达后才下降）。 */
  drawBars(g: Phaser.GameObjects.Graphics, hp: number, maxHp: number, cast: number | null): void {
    if (this.isDeadShown) return;
    const x = this.screenX - BAR_W / 2;
    const y = this.screenY - this.def.hitArea.h - 10;
    g.fillStyle(0x000000, 0.7).fillRect(x - 1, y - 1, BAR_W + 2, 7);
    g.fillStyle(0xc4473a, 1).fillRect(x, y, BAR_W * Math.max(0, Math.min(1, hp / maxHp)), 5);
    if (cast !== null) {
      g.fillStyle(0x000000, 0.7).fillRect(x - 1, y - 9, BAR_W + 2, 6);
      g.fillStyle(0xf2c14e, 1).fillRect(x, y - 8, BAR_W * cast, 4);
    }
  }

  /** 屏幕上的包围矩形（遮挡淡出用）。 */
  rect(): { x: number; y: number; w: number; h: number } {
    const { w, h } = this.def.hitArea;
    return { x: this.screenX - w / 2, y: this.screenY - h, w, h };
  }

  destroy(): void {
    this.sprite.destroy();
    this.nameText?.destroy();
  }
}

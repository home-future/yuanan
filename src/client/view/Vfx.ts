import Phaser from "phaser";
import type { ParticlePreset, PresentationDb, VfxDef } from "../../content";

/** 同屏存活粒子总数上限（ADR 0009）。 */
export const PARTICLE_BUDGET = 400;
const FX_DEPTH = 10_000;
const FLOAT_MAX_PER_TARGET = 6;

interface Projectile {
  img: Phaser.GameObjects.Image;
  from: { x: number; y: number };
  to: () => { x: number; y: number };
  startMs: number;
  flightMs: number;
  arcPx: number;
  trail: string | undefined;
  lastTrailMs: number;
  onArrive: () => void;
}

interface FloatLabel {
  text: Phaser.GameObjects.Text;
  amount: number;
}

/** 弹道、粒子和飘字。粒子按预设各建一个发射器，手动发射，统一受 400 的总预算约束。 */
export class Vfx {
  private readonly emitters = new Map<string, Phaser.GameObjects.Particles.ParticleEmitter>();
  private readonly projectiles: Projectile[] = [];
  private readonly floats = new Map<number, FloatLabel[]>();

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly view: PresentationDb,
  ) {}

  private emitter(id: string): Phaser.GameObjects.Particles.ParticleEmitter | null {
    const existing = this.emitters.get(id);
    if (existing) return existing;
    const preset: ParticlePreset | undefined = this.view.particles[id];
    if (!preset) return null;
    const atlas = this.view.frameAtlas[preset.frame];
    if (!atlas) return null;
    const emitter = this.scene.add.particles(0, 0, atlas, {
      frame: preset.frame,
      lifespan: { min: preset.lifespanMs[0], max: preset.lifespanMs[1] },
      speed: { min: preset.speed[0], max: preset.speed[1] },
      scale: { start: preset.scale.start, end: preset.scale.end },
      alpha: { start: preset.alpha.start, end: preset.alpha.end },
      ...(preset.tint ? { tint: preset.tint } : {}),
      blendMode: preset.blend === "add" ? Phaser.BlendModes.ADD : Phaser.BlendModes.NORMAL,
      maxAliveParticles: preset.maxAlive,
      emitting: false,
    });
    emitter.setDepth(FX_DEPTH);
    this.emitters.set(id, emitter);
    return emitter;
  }

  /** 当前存活的粒子数。 */
  liveParticles(): number {
    let n = 0;
    for (const e of this.emitters.values()) n += e.getAliveParticleCount();
    return n;
  }

  /** 在 (x, y) 发射一次预设；超出总预算或预设的 maxAlive 时少发或不发。 */
  burst(id: string | undefined, x: number, y: number, scale = 1): void {
    if (!id) return;
    const emitter = this.emitter(id);
    const preset = this.view.particles[id];
    if (!emitter || !preset) return;
    const room = Math.min(
      PARTICLE_BUDGET - this.liveParticles(),
      preset.maxAlive - emitter.getAliveParticleCount(),
    );
    const count = Math.min(room, Math.max(1, Math.round(preset.quantity * scale)));
    if (count > 0) emitter.explode(count, x, y);
  }

  /** 发射一枚弹道，飞到时调用 onArrive。没有弹道定义时立即调用。 */
  launch(
    vfx: VfxDef | undefined,
    from: { x: number; y: number },
    to: () => { x: number; y: number },
    nowMs: number,
    onArrive: () => void,
  ): void {
    const p = vfx?.projectile;
    const atlas = p ? this.view.frameAtlas[p.frame] : undefined;
    if (!p || !atlas) {
      onArrive();
      return;
    }
    const img = this.scene.add.image(from.x, from.y, atlas, p.frame).setDepth(FX_DEPTH + 1);
    if (atlas) img.setBlendMode(Phaser.BlendModes.ADD);
    this.projectiles.push({
      img,
      from,
      to,
      startMs: nowMs,
      flightMs: p.flightMs,
      arcPx: p.arcPx,
      trail: p.trail,
      lastTrailMs: nowMs,
      onArrive,
    });
  }

  /** 正在飞的弹道数。 */
  inFlight(): number {
    return this.projectiles.length;
  }

  update(nowMs: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      if (!pr) continue;
      const to = pr.to();
      const t = Math.min(1, (nowMs - pr.startMs) / pr.flightMs);
      const x = pr.from.x + (to.x - pr.from.x) * t;
      const y = pr.from.y + (to.y - pr.from.y) * t - pr.arcPx * 4 * t * (1 - t);
      pr.img.setPosition(x, y).setRotation(Math.atan2(to.y - pr.from.y, to.x - pr.from.x));
      if (pr.trail && nowMs - pr.lastTrailMs > 30) {
        pr.lastTrailMs = nowMs;
        this.burst(pr.trail, x, y);
      }
      if (t >= 1) {
        pr.img.destroy();
        this.projectiles.splice(i, 1);
        pr.onArrive();
      }
    }
  }

  /**
   * 浮动伤害数字：800 ms 内上浮约 40 像素并淡出。同一目标同时最多 6 个，超出时并进最新的一个。
   */
  floatNumber(
    targetId: number,
    x: number,
    y: number,
    amount: number,
    color: string,
    prefix = "",
  ): void {
    const list = this.floats.get(targetId) ?? [];
    this.floats.set(targetId, list);
    if (list.length >= FLOAT_MAX_PER_TARGET) {
      const last = list[list.length - 1];
      if (last) {
        last.amount += amount;
        last.text.setText(`${prefix}${last.amount}`);
        return;
      }
    }
    const text = this.scene.add
      .text(x + (list.length % 3) * 8 - 8, y, `${prefix}${amount}`, {
        fontFamily: "sans-serif",
        fontSize: "20px",
        fontStyle: "bold",
        color,
        stroke: "#10181d",
        strokeThickness: 4,
      })
      .setOrigin(0.5, 1)
      .setDepth(FX_DEPTH + 2);
    const label = { text, amount };
    list.push(label);
    this.scene.tweens.add({
      targets: text,
      y: y - 40,
      alpha: 0,
      duration: 800,
      ease: "Cubic.easeOut",
      onComplete: () => {
        text.destroy();
        const at = list.indexOf(label);
        if (at >= 0) list.splice(at, 1);
      },
    });
  }
}

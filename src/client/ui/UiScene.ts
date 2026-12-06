import Phaser from "phaser";
import { UI_FRAMES, UI_PANEL_CORNER, type ContentDb, type PresentationDb } from "../../content";
import { PALETTE } from "../view/palette";
import { rejectFlashOn } from "./feedback";
import { ACTION_BAR_SLOTS, type HudModel } from "./hudModel";
import type { TrackedQuest } from "./quests";

/** WorldScene 每帧交给界面的数据。 */
export interface UiFrame {
  hud: HudModel;
  /** 目标框显示的血量（弹道到达后才下降）。 */
  targetShownHp: number | null;
  playerSpriteId: string;
  targetSpriteId: string | null;
  prompt: string | null;
  /** 玩家倒下时的提示（含复活倒计时，M1-22）；活着时为 null。 */
  deathNotice: string | null;
  /** 被打断：原因文字，显示到这个时刻（ms）。 */
  interrupted: { text: string; untilMs: number } | null;
  /** 技能 id -> 被拒闪烁到这个时刻（ms）。 */
  rejectFlash: Record<string, number>;
  /** 升级提示：显示到 untilMs（ms）。 */
  levelUp: { title: string; detail: string | null; untilMs: number } | null;
  /** 技能 id -> 刚解锁、在技能栏上高亮到这个时刻（ms）。 */
  newSkillGlow: Record<string, number>;
  nowMs: number;
  zoneName: string;
  /** 背包摘要："背包 3/20 金币 15"（背包界面是 M1-13）。 */
  bag: string;
  /** 右侧任务追踪（M1-20）：进行中的任务和进度。 */
  quests: TrackedQuest[];
}

const SLOT = 52;
const SLOT_GAP = 6;
const SLOTS = ACTION_BAR_SLOTS;
/** 升级提示最后这段时间淡出（ms）。 */
const LEVEL_UP_FADE_MS = 600;
const RES_COLOR = { mana: PALETTE.mana, rage: 0xc4473a, focus: 0xf2c14e } as const;
/** 玩家施法条的宽度。 */
const CAST_W = 260;
/** 任务追踪：小地图下方，右对齐到画面右边 16 像素。 */
const TRACKER = { w: 236, top: 196, lineH: 18, pad: 8 } as const;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 界面层各组件占的画面矩形（含描边和文字），和下面 draw* 里的坐标一致。
 * 叠在画布上的 HTML 窗口（背包、装备栏）不能挡住这些区域（M1-13 验收 4，冒烟测试检查）。
 */
export function hudRegions(width: number, height: number): Record<string, Rect> {
  const total = SLOTS * SLOT + (SLOTS - 1) * SLOT_GAP;
  const barX = (width - total) / 2;
  return {
    // 头像框：圆形头像座 (44, 44) r34 加描边，名牌 x 38–288，等级徽记到 y 81
    playerFrame: { x: 8, y: 8, w: 284, h: 76 },
    // 目标框：同样的形状，从 x 296 起
    targetFrame: { x: 296, y: 8, w: 266, h: 76 },
    // 动作条底板（含边框）
    actionBar: { x: barX - 11, y: height - 83, w: total + 22, h: SLOT + 18 },
    // 施法条底板与上方的技能名文字
    castBar: { x: (width - CAST_W) / 2 - 5, y: height - 132, w: CAST_W + 10, h: 46 },
    minimap: { x: width - 166, y: 8, w: 150, h: 178 },
  };
}

/** 界面层（程序设计 §6.6），不随相机移动。全部从 UiFrame 画出，自己不保存游戏状态。 */
export class UiScene extends Phaser.Scene {
  private g!: Phaser.GameObjects.Graphics;
  /** 画在技能图标之上（深度 2）：冷却转圈、被拒闪烁的边框。 */
  private fg!: Phaser.GameObjects.Graphics;
  private source: (() => UiFrame | null) | null = null;
  private content!: ContentDb;
  private view!: PresentationDb;
  private texts: Record<string, Phaser.GameObjects.Text> = {};
  private playerPortrait!: Phaser.GameObjects.Image;
  private targetPortrait!: Phaser.GameObjects.Image;
  private icons: Phaser.GameObjects.Image[] = [];
  private slotKeys: Phaser.GameObjects.Text[] = [];
  private slotCd: Phaser.GameObjects.Text[] = [];
  /** 任务追踪的文字行（按需创建，多余的隐藏）。 */
  private trackerTexts: Phaser.GameObjects.Text[] = [];
  /** 界面框（图集 ui，M1-26），画在 Graphics 之下。 */
  private frames!: {
    playerPlate: Phaser.GameObjects.NineSlice;
    playerRing: Phaser.GameObjects.Image;
    playerBadge: Phaser.GameObjects.Image;
    target: Phaser.GameObjects.GameObject[];
    castFrame: Phaser.GameObjects.NineSlice;
    tracker: Phaser.GameObjects.NineSlice;
  };

  constructor() {
    super("UiOverlay");
  }

  init(data: { content: ContentDb; view: PresentationDb; source: () => UiFrame | null }): void {
    this.content = data.content;
    this.view = data.view;
    this.source = data.source;
  }

  create(): void {
    this.createFrames();
    this.g = this.add.graphics();
    this.fg = this.add.graphics().setDepth(2);
    const base = { fontFamily: "sans-serif", fontSize: "13px", color: PALETTE.text };
    const text = (
      key: string,
      x: number,
      y: number,
      style: Partial<Phaser.Types.GameObjects.Text.TextStyle> = {},
    ): Phaser.GameObjects.Text => {
      const t = this.add.text(x, y, "", { ...base, ...style }).setDepth(2);
      this.texts[key] = t;
      return t;
    };
    const { width, height } = this.scale;
    text("pName", 92, 14, { fontStyle: "bold" });
    text("pLevel", 72, 70, { fontSize: "11px", fontStyle: "bold", color: "#1b2630" }).setOrigin(
      0.5,
    );
    text("pXp", 92, 64, { fontSize: "11px", color: "#b9a3dd" });
    text("tName", 382, 14, { fontStyle: "bold" });
    text("tLevel", 362, 70, { fontSize: "11px", fontStyle: "bold", color: "#1b2630" }).setOrigin(
      0.5,
    );
    text("tCast", 382, 64, { fontSize: "11px", color: PALETTE.textGood });
    text("cast", width / 2, height - 108, {}).setOrigin(0.5, 1);
    text("prompt", width / 2, height - 150, {
      fontSize: "17px",
      fontStyle: "bold",
      color: PALETTE.textWarn,
      stroke: "#10181d",
      strokeThickness: 3,
    }).setOrigin(0.5, 1);
    text("levelUp", width / 2, 150, {
      fontSize: "30px",
      fontStyle: "bold",
      color: "#ffd46b",
      stroke: "#10181d",
      strokeThickness: 5,
    }).setOrigin(0.5, 1);
    text("levelUpDetail", width / 2, 158, {
      fontSize: "18px",
      fontStyle: "bold",
      color: "#f4e7c5",
      stroke: "#10181d",
      strokeThickness: 4,
    }).setOrigin(0.5, 0);
    text("dead", width / 2, height / 2, {
      fontSize: "28px",
      fontStyle: "bold",
      align: "center",
      stroke: "#10181d",
      strokeThickness: 4,
    }).setOrigin(0.5);
    text("zone", width - 92, 166, { fontSize: "13px", color: "#f4e7c5" }).setOrigin(0.5, 0);
    text("bag", width / 2 + (SLOTS * SLOT + (SLOTS - 1) * SLOT_GAP) / 2 + 14, height - 48, {
      fontSize: "13px",
      color: "#f4e7c5",
      stroke: "#10181d",
      strokeThickness: 3,
    }).setOrigin(0, 0.5);
    text("mini", width - 92, 82, { fontSize: "11px", color: "#6f8796" }).setOrigin(0.5);
    text("hint", 12, height - 60, {
      fontSize: "12px",
      color: "#9fb3bf",
      wordWrap: { width: 300 },
    }).setText(this.content.text("ui.hint.controls"));

    const portrait = (x: number): Phaser.GameObjects.Image =>
      this.add.image(x, 44, "__DEFAULT").setDepth(1).setVisible(false);
    this.playerPortrait = portrait(44);
    this.targetPortrait = portrait(334);

    const barX = (width - (SLOTS * SLOT + (SLOTS - 1) * SLOT_GAP)) / 2;
    for (let i = 0; i < SLOTS; i++) {
      const x = barX + i * (SLOT + SLOT_GAP);
      const y = height - 74;
      this.icons.push(
        this.add
          .image(x + SLOT / 2, y + SLOT / 2, "__DEFAULT")
          .setDepth(1)
          .setVisible(false),
      );
      this.slotKeys.push(
        this.add
          .text(x + 4, y + 2, String(i + 1), {
            ...base,
            fontSize: "12px",
            fontStyle: "bold",
            stroke: "#10181d",
            strokeThickness: 3,
          })
          .setDepth(3),
      );
      this.slotCd.push(
        this.add
          .text(x + SLOT / 2, y + SLOT / 2, "", {
            ...base,
            fontSize: "18px",
            fontStyle: "bold",
            stroke: "#10181d",
            strokeThickness: 3,
          })
          .setOrigin(0.5)
          .setDepth(3),
      );
    }
  }

  /** 界面框所在的图集 key（帧名在 UI_FRAMES 里，content:check 检查它们都在图集清单里）。 */
  private uiAtlas(frame: string): string {
    const atlas = this.view.frameAtlas[frame];
    if (!atlas) throw new Error(`界面框 ${frame} 不在任何图集里`);
    return atlas;
  }

  private image(x: number, y: number, frame: string): Phaser.GameObjects.Image {
    return this.add.image(x, y, this.uiAtlas(frame), frame);
  }

  private panel(x: number, y: number, w: number, h: number): Phaser.GameObjects.NineSlice {
    const c = UI_PANEL_CORNER;
    return this.add
      .nineslice(x, y, this.uiAtlas(UI_FRAMES.panel), UI_FRAMES.panel, w, h, c, c, c, c)
      .setOrigin(0, 0);
  }

  /** 静态界面框：位置与 hudRegions 和下面 draw* 里的坐标一致。 */
  private createFrames(): void {
    const { width, height } = this.scale;
    const total = SLOTS * SLOT + (SLOTS - 1) * SLOT_GAP;
    const barX = (width - total) / 2;
    const barY = height - 74;
    // 头像框：名牌（右侧）、头像座、等级徽记
    const playerPlate = this.panel(38, 8, 250, 70);
    const playerRing = this.image(44, 44, UI_FRAMES.portraitRing);
    const playerBadge = this.image(72, 70, UI_FRAMES.levelBadge);
    const target = [
      this.panel(328, 8, 230, 70),
      this.image(334, 44, UI_FRAMES.portraitRingHostile),
      this.image(362, 70, UI_FRAMES.levelBadge),
    ];
    // 动作条底板与 6 个空格
    this.panel(barX - 10, barY - 8, total + 20, SLOT + 16);
    for (let i = 0; i < SLOTS; i++) {
      this.image(barX + i * (SLOT + SLOT_GAP) + SLOT / 2, barY + SLOT / 2, UI_FRAMES.slot);
    }
    const castFrame = this.panel((width - CAST_W) / 2 - 4, height - 108, CAST_W + 8, 22);
    // 小地图圆框与区域名底板
    const cx = width - 92;
    this.image(cx, 82, UI_FRAMES.minimapRing);
    this.panel(cx - 70, 160, 140, 24);
    const tracker = this.panel(width - 16 - TRACKER.w, TRACKER.top, TRACKER.w, 40).setVisible(
      false,
    );
    this.frames = { playerPlate, playerRing, playerBadge, target, castFrame, tracker };
  }

  override update(): void {
    const frame = this.source?.();
    if (!frame) return;
    const g = this.g;
    g.clear();
    this.fg.clear();
    this.drawPlayer(frame);
    this.drawTarget(frame);
    this.drawActionBar(frame);
    this.drawCastBar(frame);
    this.drawMinimap(frame);
    this.drawLevelUp(frame);
    this.drawTracker(frame);
    this.t("prompt").setText(frame.prompt ?? "");
    this.t("bag").setText(frame.bag);
    this.t("dead").setText(frame.deathNotice ?? "");
  }

  private t(key: string): Phaser.GameObjects.Text {
    const t = this.texts[key];
    if (!t) throw new Error(`界面文字 ${key} 不存在`);
    return t;
  }

  private bar(x: number, y: number, w: number, h: number, f: number, color: number): void {
    this.g.fillStyle(0x05090c, 0.85).fillRect(x - 1, y - 1, w + 2, h + 2);
    this.g.fillStyle(color, 1).fillRect(x, y, w * Math.min(1, Math.max(0, f)), h);
    this.g
      .fillStyle(0xffffff, 0.12)
      .fillRect(x, y, w * Math.min(1, Math.max(0, f)), Math.ceil(h / 3));
  }

  private setPortrait(img: Phaser.GameObjects.Image, spriteId: string | null): void {
    const sprite = spriteId ? this.view.sprites[spriteId] : undefined;
    const frame = sprite?.portraitFrame;
    if (!sprite || !frame) {
      img.setVisible(false);
      return;
    }
    if (img.texture.key !== sprite.atlas || img.frame.name !== frame)
      img.setTexture(sprite.atlas, frame);
    img.setVisible(true);
  }

  private drawPlayer(f: UiFrame): void {
    const p = f.hud.player;
    this.setPortrait(this.playerPortrait, f.playerSpriteId);
    this.t("pName").setText(p.name);
    this.t("pLevel").setText(String(p.level));
    this.bar(92, 34, 154, 12, p.hp / p.maxHp, PALETTE.hpGood);
    const resColor = p.resourceKind ? RES_COLOR[p.resourceKind] : RES_COLOR.mana;
    this.bar(92, 50, 154, 9, p.maxMana > 0 ? p.mana / p.maxMana : 0, resColor);
    this.t("pXp").setText(
      p.xpToNext === null
        ? ""
        : this.content
            .text("ui.xp")
            .replace("{xp}", String(p.xp))
            .replace("{need}", String(p.xpToNext)),
    );
  }

  private drawTarget(f: UiFrame): void {
    const t = f.hud.target;
    const visible = t !== null;
    for (const k of ["tName", "tLevel", "tCast"]) this.t(k).setVisible(visible);
    for (const o of this.frames.target) (o as Phaser.GameObjects.Image).setVisible(visible);
    if (!t) {
      this.targetPortrait.setVisible(false);
      return;
    }
    this.setPortrait(this.targetPortrait, f.targetSpriteId);
    this.t("tName").setText(t.name);
    this.t("tLevel").setText(String(t.level));
    this.bar(382, 34, 134, 12, (f.targetShownHp ?? t.hp) / t.maxHp, PALETTE.hpEnemy);
    if (t.cast) {
      this.bar(382, 52, 134, 7, t.cast.fraction, PALETTE.castBar);
      this.t("tCast").setText(t.cast.name);
    } else {
      this.t("tCast").setText("");
    }
  }

  private drawActionBar(f: UiFrame): void {
    const { width, height } = this.scale;
    const total = SLOTS * SLOT + (SLOTS - 1) * SLOT_GAP;
    const barX = (width - total) / 2;
    const y = height - 74;
    for (let i = 0; i < SLOTS; i++) {
      const x = barX + i * (SLOT + SLOT_GAP);
      const slot = f.hud.slots[i];
      const icon = this.icons[i];
      const cd = this.slotCd[i];
      if (!slot || !icon || !cd) {
        icon?.setVisible(false);
        cd?.setText("");
        this.slotKeys[i]?.setAlpha(0.4);
        continue;
      }
      this.slotKeys[i]?.setAlpha(1);
      const atlas = this.view.frameAtlas[slot.iconId];
      if (atlas) {
        if (icon.frame.name !== slot.iconId)
          icon.setTexture(atlas, slot.iconId).setDisplaySize(SLOT - 4, SLOT - 4);
        icon.setVisible(true);
      } else {
        // content:check 保证每个 iconId 都在图集里；这里只防止坏数据画出错帧
        icon.setVisible(false);
      }
      icon.setAlpha(slot.usable ? 1 : 0.45);
      if (slot.sweep > 0) {
        const cx = x + SLOT / 2;
        const cy = y + SLOT / 2;
        const start = -Math.PI / 2 + Math.PI * 2 * (1 - slot.sweep);
        this.fg
          .fillStyle(0x000000, 0.62)
          .slice(cx, cy, SLOT / 2 - 1, start, Math.PI * 1.5, false)
          .fillPath();
      }
      // 被拒（公共冷却中、冷却中、资源不足、距离不够、无目标）：红框加图标染红，闪两下
      const flashing = rejectFlashOn(f.rejectFlash[slot.skillId], f.nowMs);
      if (flashing) icon.setTint(0xff6a5a);
      else icon.clearTint();
      const edge = flashing ? 0xff5a4a : slot.onGcd ? PALETTE.lamp : 0x6f8796;
      this.fg.lineStyle(flashing ? 3 : 2, edge, 1).strokeRoundedRect(x, y, SLOT, SLOT, 6);
      if ((f.newSkillGlow[slot.skillId] ?? 0) > f.nowMs) {
        // 刚解锁的技能：金色外框呼吸闪烁
        const pulse = 0.75 + 0.25 * Math.sin(f.nowMs / 140);
        this.g.lineStyle(4, 0xffd46b, pulse).strokeRoundedRect(x - 4, y - 4, SLOT + 8, SLOT + 8, 8);
      }
      cd.setText(slot.cooldownSeconds !== null ? slot.cooldownSeconds.toFixed(1) : "");
    }
  }

  private drawCastBar(f: UiFrame): void {
    const { width, height } = this.scale;
    const w = CAST_W;
    const x = (width - w) / 2;
    const y = height - 104;
    const interrupted = f.interrupted && f.interrupted.untilMs > f.nowMs ? f.interrupted : null;
    const shown = Boolean(f.hud.cast || interrupted);
    this.frames.castFrame.setVisible(shown);
    if (!shown) {
      this.t("cast").setText("");
      return;
    }
    if (interrupted) {
      this.bar(x, y, w, 14, 1, PALETTE.castInterrupt);
      this.t("cast")
        .setText(interrupted.text)
        .setPosition(width / 2, y - 6);
    } else if (f.hud.cast) {
      this.bar(x, y, w, 14, f.hud.cast.fraction, PALETTE.castBar);
      this.t("cast")
        .setText(f.hud.cast.name)
        .setPosition(width / 2, y - 6);
    }
  }

  private drawLevelUp(f: UiFrame): void {
    const notice = f.levelUp;
    const left = notice ? notice.untilMs - f.nowMs : 0;
    if (!notice || left <= 0) {
      this.t("levelUp").setText("");
      this.t("levelUpDetail").setText("");
      return;
    }
    const alpha = Math.min(1, left / LEVEL_UP_FADE_MS);
    this.t("levelUp").setText(notice.title).setAlpha(alpha);
    this.t("levelUpDetail")
      .setText(notice.detail ?? "")
      .setAlpha(alpha);
  }

  /** 追踪栏当前显示的文字（冒烟测试读它，确认画面上真的显示了任务和进度）。 */
  /** 画面正中死亡提示当前的文字（冒烟测试读取）；没有显示时为空串。 */
  deathText(): string {
    return this.t("dead").text;
  }

  trackerLines(): string[] {
    return this.trackerTexts.filter((t) => t.visible).map((t) => t.text);
  }

  private trackerText(i: number): Phaser.GameObjects.Text {
    let t = this.trackerTexts[i];
    if (!t) {
      t = this.add
        .text(0, 0, "", {
          fontFamily: "sans-serif",
          fontSize: "13px",
          color: PALETTE.text,
          stroke: "#10181d",
          strokeThickness: 3,
          wordWrap: { width: TRACKER.w - TRACKER.pad * 2 - 10 },
        })
        .setDepth(2);
      this.trackerTexts.push(t);
    }
    return t;
  }

  /**
   * 右侧任务追踪（程序设计 §6.6）：标题"任务"，每个任务一行名字（目标做完时变绿），
   * 下面每个目标一行进度，做完后提示回哪里交付。没有进行中的任务时不画。
   */
  private drawTracker(f: UiFrame): void {
    const { width } = this.scale;
    const x = width - 16 - TRACKER.w;
    const rows: { text: string; color: string; indent: number; bold: boolean }[] = [];
    if (f.quests.length > 0) {
      rows.push({
        text: this.content.text("ui.quest.tracker.title"),
        color: "#f4e7c5",
        indent: 0,
        bold: true,
      });
    }
    for (const q of f.quests) {
      rows.push({ text: q.name, color: q.ready ? "#8fe0a0" : "#f2c14e", indent: 0, bold: true });
      for (const o of q.objectives) {
        rows.push({ text: o.text, color: o.done ? "#8fe0a0" : "#d9e4ea", indent: 10, bold: false });
      }
      if (q.turnInHint)
        rows.push({ text: q.turnInHint, color: "#8fe0a0", indent: 10, bold: false });
    }
    let y = TRACKER.top + TRACKER.pad;
    rows.forEach((row, i) => {
      const t = this.trackerText(i);
      t.setText(row.text)
        .setColor(row.color)
        .setFontStyle(row.bold ? "bold" : "normal")
        .setPosition(x + TRACKER.pad + row.indent, y)
        .setVisible(true);
      y += Math.max(TRACKER.lineH, t.height + 2);
    });
    for (let i = rows.length; i < this.trackerTexts.length; i++)
      this.trackerTexts[i]?.setVisible(false);
    const tracker = this.frames.tracker;
    tracker.setVisible(rows.length > 0);
    if (rows.length > 0) {
      const h = Math.max(UI_PANEL_CORNER * 2, y - TRACKER.top + TRACKER.pad - 4);
      if (tracker.height !== h) tracker.setSize(TRACKER.w, h);
    }
  }

  private drawMinimap(f: UiFrame): void {
    // M1 只画空框和区域名（程序设计 §6.6）；圆框和底板是 createFrames 里的图
    this.t("zone").setText(f.zoneName);
    this.t("mini").setText(this.content.text("ui.minimap.pending"));
  }
}

import Phaser from "phaser";
import type { ContentDb } from "../../content";
import { HUD_HEIGHT, TILE } from "../layout";
import { FALLBACK_ICON_COLOR, ICON_COLORS, PALETTE } from "../view/placeholderArt";
import type { HudModel } from "./hudModel";

const SLOT = 64;
const SLOT_GAP = 8;

interface SlotWidgets {
  key: Phaser.GameObjects.Text;
  label: Phaser.GameObjects.Text;
  cooldown: Phaser.GameObjects.Text;
}

/**
 * 界面层：头像血条、目标框、技能栏（公共冷却和冷却转圈）、施法条、提示文字。
 * 全部从 HudModel 画出，自己不保存游戏状态。每帧清空 Graphics 重画。
 */
export class Hud {
  private readonly g: Phaser.GameObjects.Graphics;
  private readonly playerText: Phaser.GameObjects.Text;
  private readonly xpText: Phaser.GameObjects.Text;
  private readonly targetText: Phaser.GameObjects.Text;
  private readonly castText: Phaser.GameObjects.Text;
  private readonly promptText: Phaser.GameObjects.Text;
  private readonly deadText: Phaser.GameObjects.Text;
  private readonly hintText: Phaser.GameObjects.Text;
  private readonly slotWidgets: SlotWidgets[] = [];

  private readonly width: number;
  private readonly mapHeight: number;
  private readonly firstSlotX: number;
  private readonly slotY: number;

  constructor(
    scene: Phaser.Scene,
    private readonly content: ContentDb,
    slotCount: number,
    mapTiles: { width: number; height: number },
  ) {
    this.width = mapTiles.width * TILE;
    this.mapHeight = mapTiles.height * TILE;
    const slotsW = slotCount * SLOT + (slotCount - 1) * SLOT_GAP;
    this.firstSlotX = (this.width - slotsW) / 2;
    this.slotY = this.mapHeight + (HUD_HEIGHT - SLOT) / 2;

    this.g = scene.add.graphics().setDepth(30);
    const base = { fontFamily: "sans-serif", fontSize: "13px", color: PALETTE.text };
    const text = (
      x: number,
      y: number,
      style: Partial<Phaser.Types.GameObjects.Text.TextStyle> = {},
    ): Phaser.GameObjects.Text => scene.add.text(x, y, "", { ...base, ...style }).setDepth(31);

    this.playerText = text(14, 12);
    this.xpText = text(14, 62, { fontSize: "11px", color: "#b9a3dd" });
    this.targetText = text(246, 12);
    this.castText = text(this.width / 2, this.mapHeight - 38, { fontSize: "13px" }).setOrigin(
      0.5,
      1,
    );
    this.promptText = text(this.width / 2, this.mapHeight - 62, {
      fontSize: "17px",
      fontStyle: "bold",
      color: PALETTE.textWarn,
      stroke: "#10181d",
      strokeThickness: 3,
    }).setOrigin(0.5, 1);
    this.deadText = text(this.width / 2, this.mapHeight / 2, {
      fontSize: "28px",
      fontStyle: "bold",
      stroke: "#10181d",
      strokeThickness: 4,
    }).setOrigin(0.5);
    this.hintText = text(12, this.mapHeight + 10, { fontSize: "12px", color: "#9fb3bf" });
    this.hintText.setWordWrapWidth(this.firstSlotX - 24).setText(content.text("ui.hint.controls"));

    for (let i = 0; i < slotCount; i++) {
      const x = this.firstSlotX + i * (SLOT + SLOT_GAP);
      this.slotWidgets.push({
        key: text(x + 5, this.slotY + 3, { fontSize: "13px", fontStyle: "bold" }),
        label: text(x + SLOT / 2, this.slotY + SLOT - 4, { fontSize: "12px" }).setOrigin(0.5, 1),
        cooldown: text(x + SLOT / 2, this.slotY + SLOT / 2, {
          fontSize: "20px",
          fontStyle: "bold",
          stroke: "#10181d",
          strokeThickness: 3,
        }).setOrigin(0.5),
      });
    }
  }

  update(model: HudModel, prompt: string | null, playerDead: boolean): void {
    const g = this.g;
    g.clear();

    // 底部面板
    g.fillStyle(PALETTE.panel, 1).fillRect(0, this.mapHeight, this.width, HUD_HEIGHT);
    g.lineStyle(2, PALETTE.panelEdge, 1).lineBetween(0, this.mapHeight, this.width, this.mapHeight);

    this.drawPlayerFrame(model);
    this.drawTargetFrame(model);
    this.drawSlots(model);
    this.drawCastBar(model);

    this.promptText.setText(prompt ?? "");
    this.deadText.setText(playerDead ? this.content.text("ui.dead") : "");
  }

  private bar(x: number, y: number, w: number, h: number, fraction: number, color: number): void {
    this.g.fillStyle(0x000000, 0.7).fillRect(x - 1, y - 1, w + 2, h + 2);
    this.g.fillStyle(color, 1).fillRect(x, y, w * Math.min(1, Math.max(0, fraction)), h);
  }

  private drawPlayerFrame(model: HudModel): void {
    const p = model.player;
    this.g.fillStyle(PALETTE.panel, 0.85).fillRoundedRect(8, 6, 224, 74, 6);
    this.g.lineStyle(1, PALETTE.panelEdge, 1).strokeRoundedRect(8, 6, 224, 74, 6);
    this.playerText.setText(
      `${p.name} ${this.content.text("ui.level").replace("{level}", String(p.level))}`,
    );
    this.bar(14, 30, 212, 12, p.hp / p.maxHp, PALETTE.hpGood);
    this.bar(14, 46, 212, 10, p.maxMana > 0 ? p.mana / p.maxMana : 0, PALETTE.mana);
    this.xpText.setText(
      p.xpToNext === null
        ? ""
        : this.content
            .text("ui.xp")
            .replace("{xp}", String(p.xp))
            .replace("{need}", String(p.xpToNext)),
    );
    if (p.xpToNext !== null) this.bar(14, 76, 212, 3, p.xp / p.xpToNext, PALETTE.xp);
  }

  private drawTargetFrame(model: HudModel): void {
    const t = model.target;
    if (!t) {
      this.targetText.setText("");
      return;
    }
    this.g.fillStyle(PALETTE.panel, 0.85).fillRoundedRect(240, 6, 224, 52, 6);
    this.g.lineStyle(1, PALETTE.panelEdge, 1).strokeRoundedRect(240, 6, 224, 52, 6);
    this.targetText.setText(
      `${t.name} ${this.content.text("ui.level").replace("{level}", String(t.level))}`,
    );
    this.bar(246, 30, 212, 12, t.hp / t.maxHp, PALETTE.hpEnemy);
  }

  private drawSlots(model: HudModel): void {
    model.slots.forEach((slot, i) => {
      const x = this.firstSlotX + i * (SLOT + SLOT_GAP);
      const y = this.slotY;
      const color = ICON_COLORS[slot.iconId] ?? FALLBACK_ICON_COLOR;
      const widgets = this.slotWidgets[i];

      this.g.fillStyle(slot.unlocked ? color : 0x39434a, 1).fillRoundedRect(x, y, SLOT, SLOT, 8);
      this.g
        .lineStyle(2, slot.onGcd ? PALETTE.lamp : PALETTE.panelEdge, 1)
        .strokeRoundedRect(x, y, SLOT, SLOT, 8);

      // 冷却转圈：阴影从顶部开始顺时针退去，剩多少比例就盖多少
      if (slot.sweep > 0) {
        const cx = x + SLOT / 2;
        const cy = y + SLOT / 2;
        const start = -Math.PI / 2 + Math.PI * 2 * (1 - slot.sweep);
        this.g.fillStyle(0x000000, 0.62);
        this.g.slice(cx, cy, SLOT * 0.72, start, Math.PI * 1.5, false).fillPath();
      }
      if (!slot.unlocked) this.g.fillStyle(0x000000, 0.5).fillRoundedRect(x, y, SLOT, SLOT, 8);

      if (widgets) {
        widgets.key.setText(slot.keyLabel);
        widgets.label.setText(slot.unlocked ? slot.name : `${slot.unlockLevel}`);
        widgets.cooldown.setText(
          slot.cooldownSeconds !== null ? slot.cooldownSeconds.toFixed(1) : "",
        );
      }
    });
  }

  private drawCastBar(model: HudModel): void {
    const w = 260;
    const x = (this.width - w) / 2;
    const y = this.mapHeight - 34;
    if (!model.cast) {
      this.castText.setText("");
      return;
    }
    this.g.fillStyle(PALETTE.panel, 0.9).fillRoundedRect(x - 4, y - 4, w + 8, 24, 5);
    this.bar(x, y, w, 16, model.cast.fraction, PALETTE.castBar);
    this.castText.setText(model.cast.name).setPosition(this.width / 2, y - 6);
  }
}

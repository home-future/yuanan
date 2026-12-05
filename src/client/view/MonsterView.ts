import Phaser from "phaser";
import type { ContentDb } from "../../content";
import type { MonsterState } from "../../sim";
import { TILE } from "../layout";
import { PALETTE } from "./placeholderArt";

const BAR_W = 44;

/** 一只怪的画面：占位图形、名字、血条、施法条。精灵上不保存任何游戏状态，每帧由 MonsterState 同步。 */
export class MonsterView {
  readonly body: Phaser.GameObjects.Graphics;
  private readonly nameText: Phaser.GameObjects.Text;
  private readonly castText: Phaser.GameObjects.Text;

  constructor(
    private readonly scene: Phaser.Scene,
    readonly monsterId: number,
  ) {
    this.body = scene.add.graphics().setDepth(4);
    // 潮裔爬行者：扁圆的青灰色身体，两只钳子，两只眼睛
    this.body.fillStyle(0x000000, 0.2).fillEllipse(0, 14, 40, 12);
    this.body.fillStyle(0x4b7d8c, 1).fillEllipse(0, 0, 36, 26);
    this.body.fillStyle(0x6a9fae, 1).fillEllipse(0, -4, 24, 12);
    this.body.fillStyle(0x3b6270, 1).fillCircle(-22, -2, 7).fillCircle(22, -2, 7);
    this.body.fillStyle(0xf2f7f9, 1).fillCircle(-6, -9, 3).fillCircle(6, -9, 3);
    this.body.fillStyle(0x10181d, 1).fillCircle(-6, -9, 1.5).fillCircle(6, -9, 1.5);

    const style = { fontFamily: "sans-serif", fontSize: "13px", color: PALETTE.text };
    this.nameText = scene.add.text(0, 0, "", style).setOrigin(0.5, 1).setDepth(6);
    this.castText = scene.add
      .text(0, 0, "", { ...style, fontSize: "12px", color: PALETTE.textGood })
      .setOrigin(0.5, 1)
      .setDepth(6);
  }

  /** x、y 是插值后的格坐标。overlay 是每帧清空重画的图层，用来画血条、施法条和选中圈。 */
  update(
    overlay: Phaser.GameObjects.Graphics,
    monster: MonsterState,
    content: ContentDb,
    pos: { x: number; y: number },
    isTarget: boolean,
    now: number,
  ): void {
    const px = pos.x * TILE;
    const py = pos.y * TILE;
    const visible = !monster.dead;
    this.body.setVisible(visible).setPosition(px, py);
    this.nameText.setVisible(visible);
    this.castText.setVisible(visible && monster.cast !== null);
    if (!visible) return;

    const def = content.getMonster(monster.defId);
    this.nameText.setText(`${content.text(def.nameKey)}  ${def.level}`).setPosition(px, py - 38);

    if (isTarget) {
      overlay.lineStyle(2, PALETTE.lamp, 1).strokeEllipse(px, py + 14, 50, 18);
    }

    const barX = px - BAR_W / 2;
    const barY = py - 32;
    overlay.fillStyle(0x000000, 0.7).fillRect(barX - 1, barY - 1, BAR_W + 2, 7);
    overlay
      .fillStyle(PALETTE.hpEnemy, 1)
      .fillRect(barX, barY, BAR_W * Math.max(0, monster.hp / monster.maxHp), 5);

    if (monster.cast) {
      const { startedAt, endsAt, skillId } = monster.cast;
      const fraction = Math.min(
        1,
        Math.max(0, (now - startedAt) / Math.max(1, endsAt - startedAt)),
      );
      const cy = barY - 24;
      overlay.fillStyle(0x000000, 0.7).fillRect(barX - 1, cy - 1, BAR_W + 2, 7);
      overlay.fillStyle(PALETTE.castBar, 1).fillRect(barX, cy, BAR_W * fraction, 5);
      this.castText
        .setText(content.text(content.getSkill(skillId).nameKey))
        .setPosition(px, cy - 2);
    }
  }

  destroy(): void {
    this.body.destroy();
    this.nameText.destroy();
    this.castText.destroy();
  }
}

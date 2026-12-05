import Phaser from "phaser";
import type { ContentDb } from "../../content";
import type { SaveFile, SaveStore } from "../../save";
import { PALETTE } from "../view/placeholderArt";
import { TILE } from "../layout";

export interface WorldInit {
  content: ContentDb;
  save: SaveFile | null;
  store: SaveStore | null;
}

/** 加载进度条：生成占位图块纹理，每生成一张推进一格，完成后进入世界。 */
export class BootScene extends Phaser.Scene {
  private payload!: WorldInit;

  constructor() {
    super("Boot");
  }

  init(data: WorldInit): void {
    this.payload = data;
  }

  create(): void {
    const { width, height } = this.scale;
    const barW = 320;
    const x = (width - barW) / 2;
    const y = height / 2;
    this.add
      .text(width / 2, y - 32, this.payload.content.text("ui.loading"), {
        fontFamily: "sans-serif",
        fontSize: "20px",
        color: PALETTE.text,
      })
      .setOrigin(0.5);
    const frame = this.add.graphics();
    frame.lineStyle(2, PALETTE.panelEdge, 1).strokeRect(x, y, barW, 16);
    const fill = this.add.graphics();

    const steps: (() => void)[] = [
      () => this.makeSand("tile-sand-a", PALETTE.sandLight),
      () => this.makeSand("tile-sand-b", PALETTE.sandDark),
      () => this.makeReef("tile-reef"),
    ];
    steps.forEach((run, i) => {
      run();
      fill
        .clear()
        .fillStyle(PALETTE.lamp, 1)
        .fillRect(x, y, (barW * (i + 1)) / steps.length, 16);
    });

    this.scene.start("World", this.payload);
  }

  private makeSand(key: string, color: number): void {
    const g = this.add.graphics();
    g.fillStyle(color, 1).fillRect(0, 0, TILE, TILE);
    g.fillStyle(0x000000, 0.06);
    for (const [dx, dy] of [
      [8, 10],
      [30, 18],
      [18, 36],
      [40, 40],
    ] as const) {
      g.fillRect(dx, dy, 3, 2);
    }
    g.generateTexture(key, TILE, TILE);
    g.destroy();
  }

  private makeReef(key: string): void {
    const g = this.add.graphics();
    g.fillStyle(PALETTE.reef, 1).fillRect(0, 0, TILE, TILE);
    g.fillStyle(PALETTE.reefTop, 1).fillRect(0, 0, TILE, 10);
    g.fillStyle(0x000000, 0.15).fillRect(0, TILE - 8, TILE, 8);
    g.generateTexture(key, TILE, TILE);
    g.destroy();
  }
}

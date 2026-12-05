import Phaser from "phaser";
import type { ContentDb, PresentationDb } from "../../content";
import type { SaveFile, SaveStore } from "../../save";
import { ATLAS_IMAGES, ATLAS_JSON, GROUND_TILES_URL } from "../loadContent";
import { PALETTE } from "../view/placeholderArt";

export interface BootInit {
  content: ContentDb;
  view: PresentationDb;
  /** Tiled 原始地图 JSON（ground 图层交给 Phaser 的 TilemapLayer）。 */
  tiledMap: unknown;
  /** 读到的存档；没有存档（或损坏后已确认新开）时为 null。 */
  save: SaveFile | null;
  /** null 表示本次不存档（浏览器存储不可用，或存档来自更新的版本）。 */
  store: SaveStore | null;
}

/** 进入世界时一定带着角色：继续的旧存档，或刚创建的新角色。 */
export interface WorldInit extends BootInit {
  save: SaveFile;
}

export const GROUND_TEXTURE = "ground-tiles";
export const TILEMAP_KEY = "map";

/** 加载进度条：加载全部图集、地面图块和地图，完成后进入启动页（CharacterCreate）。 */
export class BootScene extends Phaser.Scene {
  private payload!: BootInit;

  constructor() {
    super("Boot");
  }

  init(data: BootInit): void {
    this.payload = data;
  }

  preload(): void {
    const { width, height } = this.scale;
    const barW = 360;
    const x = (width - barW) / 2;
    const y = height / 2;
    this.add
      .text(width / 2, y - 32, this.payload.content.text("ui.loading"), {
        fontFamily: "sans-serif",
        fontSize: "20px",
        color: PALETTE.text,
      })
      .setOrigin(0.5);
    this.add.graphics().lineStyle(2, PALETTE.panelEdge, 1).strokeRect(x, y, barW, 16);
    const fill = this.add.graphics();
    this.load.on("progress", (p: number) => {
      fill
        .clear()
        .fillStyle(PALETTE.lamp, 1)
        .fillRect(x, y, barW * p, 16);
    });

    for (const [key, url] of Object.entries(ATLAS_IMAGES)) {
      const json = ATLAS_JSON[key];
      if (json) this.load.atlas(key, url, json as object);
    }
    this.load.image(GROUND_TEXTURE, GROUND_TILES_URL);
    this.load.tilemapTiledJSON(TILEMAP_KEY, groundOnly(this.payload.tiledMap));
  }

  create(): void {
    this.scene.start("CharacterCreate", this.payload);
  }
}

/**
 * Phaser 只负责画 ground 图层：只留下它和带图片的图块集。
 * 碰撞、墙、道具、贴花由 tiled.ts 转换（规则层的 MapData 与客户端的 RenderMapData），
 * 没有图片的图块集交给 Phaser 解析会出错。
 */
function groundOnly(raw: unknown): object {
  const map = raw as { layers: { name: string }[]; tilesets: { image?: string }[] };
  return {
    ...map,
    layers: map.layers.filter((l) => l.name === "ground"),
    tilesets: map.tilesets.filter((t) => typeof t.image === "string"),
  };
}

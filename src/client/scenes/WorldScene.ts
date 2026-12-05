import Phaser from "phaser";
import type { ContentDb } from "../../content";
import { createNewGame, step, type Command, type GameState, type Vec2 } from "../../sim";
import { SMOKE_HOOKS } from "../config/flags";
import { GameLoop } from "../loop/GameLoop";

const TILE = 48;
const MAP_ID = "training-yard";

type MoveKeys = {
  up: Phaser.Input.Keyboard.Key[];
  down: Phaser.Input.Keyboard.Key[];
  left: Phaser.Input.Keyboard.Key[];
  right: Phaser.Input.Keyboard.Key[];
};

export class WorldScene extends Phaser.Scene {
  private readonly loop = new GameLoop();
  private state!: GameState;
  private content!: ContentDb;
  private pending: Command[] = [];
  private keys!: MoveKeys;
  private lastDirKey = "";
  private prevPlayerPos: Vec2 = { x: 0, y: 0 };
  private playerView!: Phaser.GameObjects.Container;

  constructor() {
    super("World");
  }

  init(data: { content: ContentDb }): void {
    this.content = data.content;
  }

  create(): void {
    this.state = createNewGame(this.content, { mapId: MAP_ID, seed: 1 });
    this.prevPlayerPos = { ...this.state.player.pos };

    this.drawMap();
    this.drawMonsters();
    this.playerView = this.createPlayerView();
    this.syncPlayerView(1);

    this.add
      .text(8, 6, "WASD / 方向键：移动", {
        fontFamily: "sans-serif",
        fontSize: "16px",
        color: "#e8f1f5",
      })
      .setDepth(10);

    const kb = this.input.keyboard;
    if (!kb) throw new Error("键盘输入不可用");
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = {
      up: [kb.addKey(K.W), kb.addKey(K.UP)],
      down: [kb.addKey(K.S), kb.addKey(K.DOWN)],
      left: [kb.addKey(K.A), kb.addKey(K.LEFT)],
      right: [kb.addKey(K.D), kb.addKey(K.RIGHT)],
    };

    if (SMOKE_HOOKS) {
      // 只存在于冒烟测试构建：让测试读到规则层状态。
      (window as unknown as Record<string, unknown>)["__yuananSmoke"] = {
        getState: (): GameState => JSON.parse(JSON.stringify(this.state)) as GameState,
      };
    }
  }

  override update(_time: number, delta: number): void {
    this.collectInput();

    const ticks = this.loop.advance(delta);
    for (let i = 0; i < ticks; i++) {
      this.prevPlayerPos = { ...this.state.player.pos };
      step(this.state, this.pending, this.content);
      this.pending = [];
    }
    this.syncPlayerView(this.loop.alpha);
  }

  /** 键盘状态转成 move 指令；方向没变就不重复提交。 */
  private collectInput(): void {
    const down = (list: Phaser.Input.Keyboard.Key[]): boolean => list.some((k) => k.isDown);
    const x = (down(this.keys.right) ? 1 : 0) - (down(this.keys.left) ? 1 : 0);
    const y = (down(this.keys.down) ? 1 : 0) - (down(this.keys.up) ? 1 : 0);
    const key = `${x},${y}`;
    if (key === this.lastDirKey) return;
    this.lastDirKey = key;
    this.pending.push({ type: "move", dir: x === 0 && y === 0 ? null : { x, y } });
  }

  private drawMap(): void {
    const map = this.content.getMap(MAP_ID);
    const g = this.add.graphics();
    map.tiles.forEach((row, ty) => {
      [...row].forEach((cell, tx) => {
        const solid = cell === "#";
        g.fillStyle(solid ? 0x5c6770 : (tx + ty) % 2 === 0 ? 0xd8c9a3 : 0xd0c09a, 1);
        g.fillRect(tx * TILE, ty * TILE, TILE, TILE);
      });
    });
  }

  private drawMonsters(): void {
    for (const monster of this.state.monsters) {
      const cx = monster.pos.x * TILE;
      const cy = monster.pos.y * TILE;
      const g = this.add.graphics();
      g.fillStyle(0x000000, 0.2).fillEllipse(cx, cy + 18, 40, 14); // 影子
      g.fillStyle(0x7a5230, 1).fillRect(cx - 5, cy - 14, 10, 34); // 木桩
      g.fillStyle(0xc9a35a, 1).fillCircle(cx, cy - 20, 14); // 草人头
      g.fillStyle(0xa9442f, 1).fillRect(cx - 14, cy - 4, 28, 6); // 横木与红布
      this.add
        .text(cx, cy + 30, "训练木桩", {
          fontFamily: "sans-serif",
          fontSize: "14px",
          color: "#2b2118",
        })
        .setOrigin(0.5, 0);
    }
  }

  private createPlayerView(): Phaser.GameObjects.Container {
    const body = this.add.circle(0, 0, 14, 0x2f6f9f).setStrokeStyle(3, 0xf2c14e);
    const nose = this.add.circle(0, 8, 4, 0xf2c14e);
    return this.add.container(0, 0, [body, nose]).setDepth(5);
  }

  /** 状态到画面：按 alpha 在上一 tick 和当前 tick 的位置之间插值。 */
  private syncPlayerView(alpha: number): void {
    const from = this.prevPlayerPos;
    const to = this.state.player.pos;
    const x = from.x + (to.x - from.x) * alpha;
    const y = from.y + (to.y - from.y) * alpha;
    this.playerView.setPosition(x * TILE, y * TILE);
  }
}

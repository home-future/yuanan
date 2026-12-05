import Phaser from "phaser";
import type { ContentDb } from "../../content";
import { fromSaveFile, type SaveStore } from "../../save";
import {
  createNewGame,
  getMonster,
  step,
  type Command,
  type GameState,
  type SimEvent,
  type Vec2,
} from "../../sim";
import { SMOKE_HOOKS } from "../config/flags";
import { InputController } from "../input/InputController";
import { CLASS_ID, HUD_HEIGHT, MAP_ID, START_LEVEL, TILE } from "../layout";
import { GameLoop } from "../loop/GameLoop";
import { SaveScheduler } from "../save/SaveScheduler";
import { buildHudModel, type HudModel } from "../ui/hudModel";
import { Hud } from "../ui/Hud";
import { floatText } from "../view/floatText";
import { MonsterView } from "../view/MonsterView";
import { PALETTE } from "../view/placeholderArt";
import type { WorldInit } from "./BootScene";

/** 提示文字显示多久（毫秒）。 */
const PROMPT_MS = 1600;
/** 点选怪物时，点击点离怪物中心多少格以内算点中。 */
const CLICK_RADIUS_TILES = 0.7;

export class WorldScene extends Phaser.Scene {
  private readonly loop = new GameLoop();
  private state!: GameState;
  private content!: ContentDb;
  private store: SaveStore | null = null;
  private pending: Command[] = [];
  private input_!: InputController;
  private hud!: Hud;
  private scheduler: SaveScheduler | null = null;
  private overlay!: Phaser.GameObjects.Graphics;
  private playerView!: Phaser.GameObjects.Container;
  private readonly monsterViews = new Map<number, MonsterView>();
  private readonly prevPos = new Map<number, Vec2>();
  private skillIds: string[] = [];
  private prompt: { text: string; until: number } | null = null;
  private lastHud: HudModel | null = null;
  private cleanupVisibility: (() => void) | null = null;

  constructor() {
    super("World");
  }

  init(data: WorldInit): void {
    this.content = data.content;
    this.store = data.store;
    this.createState(data);
  }

  private createState(data: WorldInit): void {
    const seed = SMOKE_HOOKS ? 1 : Date.now() >>> 0;
    if (data.save) {
      this.state = fromSaveFile(data.save, this.content, { mapId: MAP_ID, seed });
    } else {
      this.state = createNewGame(this.content, {
        mapId: MAP_ID,
        classId: CLASS_ID,
        name: this.content.text("ui.player.name"),
        seed,
        level: START_LEVEL,
      });
    }
    if (SMOKE_HOOKS) {
      // 冒烟测试构建：把怪物血量调低，让测试能在几秒内打死它（ADR 0006）
      for (const m of this.state.monsters) {
        m.maxHp = 30;
        m.hp = 30;
      }
    }
  }

  create(): void {
    const map = this.content.getMap(MAP_ID);
    this.skillIds = this.content.getClass(this.state.player.classId).skills.map((s) => s.skillId);

    this.drawMap();
    this.overlay = this.add.graphics().setDepth(5);
    this.playerView = this.createPlayerView();
    this.hud = new Hud(this, this.content, this.skillIds.length, map);
    this.input_ = new InputController(this, this.skillIds.length);
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => this.onPointerDown(pointer));
    this.snapshotPositions();

    if (this.store) {
      this.scheduler = new SaveScheduler(
        this.store,
        () => this.state,
        (error) => this.onSaveError(error),
      );
      const onVisibility = (): void => {
        if (document.visibilityState === "hidden") void this.scheduler?.flush();
      };
      const onPageHide = (): void => void this.scheduler?.flush();
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("pagehide", onPageHide);
      this.cleanupVisibility = () => {
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("pagehide", onPageHide);
      };
    }

    if (SMOKE_HOOKS) {
      // 只存在于冒烟测试构建：让测试读到规则层状态和界面数据。
      (window as unknown as Record<string, unknown>)["__yuananSmoke"] = {
        getState: (): GameState => JSON.parse(JSON.stringify(this.state)) as GameState,
        getHud: () => ({
          hud: this.lastHud,
          prompt: this.currentPrompt(),
        }),
        world: { tile: TILE, width: map.width * TILE, height: map.height * TILE + HUD_HEIGHT },
      };
    }
  }

  override update(time: number, delta: number): void {
    const skillCommands = this.input_.collect(this.skillIds, this.state.player.cast !== null);
    this.pending.push(...skillCommands);

    const ticks = this.loop.advance(delta);
    for (let i = 0; i < ticks; i++) {
      this.snapshotPositions();
      const events = step(this.state, this.pending, this.content);
      this.pending = [];
      this.handleEvents(events, time);
      this.scheduler?.handleEvents(events);
    }
    void this.scheduler?.flush();

    this.syncViews(this.loop.alpha, time);
  }

  shutdown(): void {
    this.cleanupVisibility?.();
  }

  // ---- 事件 -> 提示与飘字 ----

  private handleEvents(events: readonly SimEvent[], time: number): void {
    const player = this.state.player;
    for (const event of events) {
      switch (event.type) {
        case "damage": {
          const targetPos = this.positionOf(event.targetId);
          if (!targetPos) break;
          const onPlayer = event.targetId === player.id;
          floatText(
            this,
            targetPos.x * TILE,
            targetPos.y * TILE - 30,
            `${onPlayer ? "-" : ""}${event.amount}`,
            onPlayer ? PALETTE.textWarn : PALETTE.textGood,
            onPlayer ? 18 : 20,
          );
          break;
        }
        case "castInterrupted":
          if (event.entityId === player.id) {
            this.setPrompt(this.content.text(`ui.interrupted.${event.reason}`), time);
          }
          break;
        case "commandRejected":
          this.setPrompt(this.content.text(`ui.reject.${event.reason}`), time);
          break;
        case "levelUp":
          this.setPrompt(
            this.content.text("ui.levelUp").replace("{level}", String(event.level)),
            time,
          );
          break;
        default:
          break;
      }
    }
  }

  private setPrompt(text: string, time: number): void {
    this.prompt = { text, until: time + PROMPT_MS };
  }

  private currentPrompt(): string | null {
    return this.prompt && this.time.now < this.prompt.until ? this.prompt.text : null;
  }

  private onSaveError(error: unknown): void {
    console.warn("存档失败", error);
    this.setPrompt(this.content.text("ui.save.failed"), this.time.now);
  }

  private positionOf(id: number): Vec2 | null {
    if (id === this.state.player.id) return this.state.player.pos;
    return getMonster(this.state, id)?.pos ?? null;
  }

  // ---- 输入 ----

  private onPointerDown(pointer: Phaser.Input.Pointer): void {
    const wx = pointer.x / TILE;
    const wy = pointer.y / TILE;
    let best: { id: number; dist: number } | null = null;
    for (const m of this.state.monsters) {
      if (m.dead) continue;
      const dist = Math.hypot(m.pos.x - wx, m.pos.y - wy);
      if (dist <= CLICK_RADIUS_TILES && (!best || dist < best.dist)) best = { id: m.id, dist };
    }
    if (best) this.pending.push({ type: "selectTarget", targetId: best.id });
  }

  // ---- 画面 ----

  private drawMap(): void {
    const map = this.content.getMap(MAP_ID);
    map.tiles.forEach((row, ty) => {
      [...row].forEach((cell, tx) => {
        const key =
          cell === "#" ? "tile-reef" : (tx + ty) % 2 === 0 ? "tile-sand-a" : "tile-sand-b";
        this.add
          .image(tx * TILE, ty * TILE, key)
          .setOrigin(0, 0)
          .setDepth(0);
      });
    });
  }

  private createPlayerView(): Phaser.GameObjects.Container {
    const body = this.add.circle(0, 0, 14, 0x2f6f9f).setStrokeStyle(3, PALETTE.lamp);
    const hat = this.add
      .triangle(0, -14, -12, 8, 12, 8, 0, -12, 0x9fc3d6)
      .setStrokeStyle(2, 0x2f4f66);
    const nose = this.add.circle(0, 8, 4, PALETTE.lamp);
    return this.add.container(0, 0, [body, nose, hat]).setDepth(5);
  }

  private snapshotPositions(): void {
    this.prevPos.set(this.state.player.id, { ...this.state.player.pos });
    for (const m of this.state.monsters) this.prevPos.set(m.id, { ...m.pos });
  }

  private interpolated(id: number, current: Vec2, alpha: number): Vec2 {
    const from = this.prevPos.get(id) ?? current;
    return { x: from.x + (current.x - from.x) * alpha, y: from.y + (current.y - from.y) * alpha };
  }

  private syncViews(alpha: number, time: number): void {
    const state = this.state;
    const now = Math.max(0, state.tick - 1 + alpha);

    const p = this.interpolated(state.player.id, state.player.pos, alpha);
    this.playerView.setPosition(p.x * TILE, p.y * TILE).setVisible(!state.player.dead);

    this.overlay.clear();
    for (const monster of state.monsters) {
      let view = this.monsterViews.get(monster.id);
      if (!view) {
        view = new MonsterView(this, monster.id);
        this.monsterViews.set(monster.id, view);
      }
      view.update(
        this.overlay,
        monster,
        this.content,
        this.interpolated(monster.id, monster.pos, alpha),
        state.player.targetId === monster.id,
        now,
      );
    }
    // 消失的怪物销毁视图（M1-01 地图上的怪物不会消失，保留 id 差异同步的写法）
    for (const [id, view] of this.monsterViews) {
      if (!state.monsters.some((m) => m.id === id)) {
        view.destroy();
        this.monsterViews.delete(id);
      }
    }

    this.lastHud = buildHudModel(state, this.content, alpha);
    this.hud.update(
      this.lastHud,
      this.prompt && time < this.prompt.until ? this.prompt.text : null,
      state.player.dead,
    );
  }
}

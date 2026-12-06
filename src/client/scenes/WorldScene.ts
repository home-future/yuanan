import Phaser from "phaser";
import type { ContentDb, PresentationDb, RenderMapData } from "../../content";
import { fromSaveFile, type SaveStore } from "../../save";
import {
  distance,
  escortOfNpc,
  getCombatant,
  getMonster,
  step,
  type Command,
  type Combatant,
  type GameState,
  type SimEvent,
  type Vec2,
} from "../../sim";
import { lineClear } from "../../sim/geometry";
import { SMOKE_HOOKS } from "../config/flags";
import { InputController } from "../input/InputController";
import { depthKey, occluderAlpha, project, unproject } from "../iso/iso";
import { MAP_ID } from "../layout";
import { GameLoop } from "../loop/GameLoop";
import { SaveScheduler } from "../save/SaveScheduler";
import { REJECT_FLASH_MS, rejectText } from "../ui/feedback";
import { ACTION_BAR_SLOTS, buildHudModel, type HudModel } from "../ui/hudModel";
import { deathNotice } from "../ui/death";
import { levelUpNotice } from "../ui/levelUp";
import {
  bagSummary,
  LOOT_GLOW_COLOR,
  lootObjects,
  nearestLoot,
  pickedText,
  soldText,
} from "../ui/loot";
import { dialogueModel, nearestNpc, npcLabel, questEventText, shopModel } from "../ui/dialogue";
import { NpcPanel, type DialogueQuestInfo } from "../ui/dialogueWindow";
import { inventoryModel, type InventoryModel } from "../ui/inventory";
import { InventoryWindow } from "../ui/inventoryWindow";
import { QuestLogWindow } from "../ui/questLogWindow";
import {
  npcQuestMarker,
  QUEST_MARKER_FRAME,
  questLog,
  questRewards,
  questTracker,
  type QuestMarker,
} from "../ui/quests";
import { hudRegions, UiScene, type UiFrame } from "../ui/UiScene";
import { EntityView, registerSpriteAnims } from "../view/EntityView";
import { Vfx } from "../view/Vfx";
import { GROUND_TEXTURE, TILEMAP_KEY, type WorldInit } from "./BootScene";

const PROMPT_MS = 1600;
const INTERRUPT_MS = 900;
/** 升级提示和新技能在技能栏上的高亮持续多久。 */
const LEVEL_UP_MS = 4000;

/** 绘制顺序（程序设计 §6.2）：地面 → 贴花 → 阴影与光圈 → 深度排序组（0–1000）→ 弹道、粒子、飘字。 */
const DEPTH = { ground: -3000, decals: -2900, shadows: -2800 } as const;

const SCHOOL_COLOR: Record<string, string> = {
  physical: "#ffffff",
  frost: "#a8e4ff",
  fire: "#ffa04a",
};

interface PropView {
  img: Phaser.GameObjects.Image;
  cell: { x: number; y: number };
  frame: string;
  depth: number;
  rect: { x: number; y: number; w: number; h: number };
}

export interface RenderSnapshot {
  entities: {
    id: number;
    spriteId: string;
    anim: string;
    dir: string;
    depth: number;
    /** 当前动画还在播（不循环的动画播完后为 false）。 */
    playing: boolean;
  }[];
  liveParticles: number;
  missingFrames: string[];
  /** 当前因遮挡淡出（alpha < 1）的墙和道具。 */
  fadedProps: { cell: { x: number; y: number }; frame: string; alpha: number }[];
}

export class WorldScene extends Phaser.Scene {
  private readonly loop = new GameLoop();
  private state!: GameState;
  private content!: ContentDb;
  private view!: PresentationDb;
  private render!: RenderMapData;
  private store: SaveStore | null = null;
  private pending: Command[] = [];
  private input_!: InputController;
  private scheduler: SaveScheduler | null = null;
  private overlay!: Phaser.GameObjects.Graphics;
  private shadows!: Phaser.GameObjects.Graphics;
  private vfx!: Vfx;
  private readonly entities = new Map<number, EntityView>();
  private readonly prevPos = new Map<number, Vec2>();
  private props: PropView[] = [];
  /** 地上的陷阱：GroundObject id -> 贴地标记（VfxDef.groundMark 的帧）。 */
  private readonly groundMarks = new Map<number, Phaser.GameObjects.Image>();
  /** 地上的掉落物：GroundObject id -> 物品图标（M1-12）。 */
  private readonly lootIcons = new Map<number, Phaser.GameObjects.Image>();
  private missingFrames: string[] = [];
  private prompt: { text: string; until: number } | null = null;
  private interrupted: UiFrame["interrupted"] = null;
  private rejectFlash: Record<string, number> = {};
  /** 只在冒烟测试构建里记录：玩家指令被拒的原因、技能和提示文字。 */
  private readonly rejectLog: { reason: string; skillId: string | null; text: string }[] = [];
  private levelUp: UiFrame["levelUp"] = null;
  /** 技能 id -> 新解锁高亮到这个时刻（ms）。 */
  private newSkillGlow: Record<string, number> = {};
  private lastHud: HudModel | null = null;
  /** 只在冒烟测试构建里会被打开：规则层不随真实时间推进，由测试调用 stepTicks 推进。 */
  private manualClock = false;
  private cleanup: (() => void)[] = [];
  /** 对话窗口与出售入口（M1-14）。 */
  private npcPanel: NpcPanel | null = null;
  /** 最近一次 shopOpened 的商人；玩家关掉出售界面或走远后为 null。 */
  private shopNpcId: number | null = null;
  /** 背包与装备栏（M1-13）。 */
  private inventoryWindow: InventoryWindow | null = null;
  /** B 键打开的背包；在商人处打开出售界面时也会打开。 */
  private bagOpen = false;
  /** 任务日志（M1-20），L 键打开；和背包（装备栏在同一位置）不同时打开。 */
  private questLogWindow: QuestLogWindow | null = null;
  private questLogOpen = false;
  /** 点了"交付任务"、还没确认：对话窗口显示奖励和"确认交付"（M1-20）。 */
  private turnInPreview: { npcId: number; questId: string } | null = null;
  /** NPC 头顶的任务标记：NPC 的 EntityId -> 图片。 */
  private readonly questMarkers = new Map<
    number,
    { img: Phaser.GameObjects.Image; marker: QuestMarker | null }
  >();

  constructor() {
    super("World");
  }

  init(data: WorldInit): void {
    this.content = data.content;
    this.view = data.view;
    this.store = data.store;
    const render = data.view.renderMaps[MAP_ID];
    if (!render) throw new Error(`地图 ${MAP_ID} 没有等距表现数据`);
    this.render = render;
    this.createState(data);
  }

  private createState(data: WorldInit): void {
    const seed = SMOKE_HOOKS ? 1 : Date.now() >>> 0;
    // 继续的旧存档和刚创建的新角色都走读档路径（CharacterCreate 场景）
    this.state = fromSaveFile(data.save, this.content, { mapId: MAP_ID, seed });
    if (SMOKE_HOOKS) {
      // 冒烟测试构建：把怪物血量调低，让测试能在几秒内打死它（ADR 0006）
      for (const m of this.state.monsters) {
        m.maxHp = 30;
        m.hp = 30;
      }
    }
  }

  create(): void {
    for (const sprite of Object.values(this.view.sprites)) {
      this.missingFrames.push(...registerSpriteAnims(this, sprite));
    }
    this.drawMap();
    this.shadows = this.add.graphics().setDepth(DEPTH.shadows);
    this.overlay = this.add.graphics().setDepth(9500);
    this.vfx = new Vfx(this, this.view);
    this.input_ = new InputController(this, ACTION_BAR_SLOTS);
    this.npcPanel = new NpcPanel(this.content, this.view, {
      onChoice: (npcId, choiceId) => this.pending.push({ type: "dialogueChoice", npcId, choiceId }),
      onQuest: (npcId, questId, action) => {
        // 交付先显示奖励，确认后才发指令（M1-20）
        if (action === "turnIn") this.turnInPreview = { npcId, questId };
        else this.pending.push({ type: "acceptQuest", questId, npcId });
        this.syncPanels();
      },
      onConfirmTurnIn: (npcId, questId) => {
        this.turnInPreview = null;
        this.pending.push({ type: "turnInQuest", questId, npcId });
      },
      onCancelTurnIn: () => {
        this.turnInPreview = null;
        this.syncPanels();
      },
      onCloseDialogue: () => this.pending.push({ type: "closeDialogue" }),
      onCloseShop: () => {
        this.shopNpcId = null;
        this.bagOpen = false;
      },
    });
    this.cleanup.push(() => this.npcPanel?.destroy());
    this.inventoryWindow = new InventoryWindow(this.content, this.view, this.game.canvas, {
      onEquip: (inventoryIndex) => this.pending.push({ type: "equip", inventoryIndex }),
      onUnequip: (slot) => this.pending.push({ type: "unequip", slot }),
      onSell: (inventoryIndex, npcId) => this.pending.push({ type: "sell", inventoryIndex, npcId }),
      onClose: () => {
        this.bagOpen = false;
        this.shopNpcId = null;
      },
    });
    this.cleanup.push(() => this.inventoryWindow?.destroy());
    this.questLogWindow = new QuestLogWindow(this.content, this.view, this.game.canvas, () => {
      this.questLogOpen = false;
    });
    this.cleanup.push(() => this.questLogWindow?.destroy());
    this.input.on("pointerdown", (pointer: Phaser.Input.Pointer) => this.onPointerDown(pointer));
    this.snapshotPositions();
    this.syncViews(1, 0);

    const map = this.content.getMap(MAP_ID);
    const cam = this.cameras.main;
    cam.setRoundPixels(true);
    const left = -map.height * 32;
    const right = map.width * 32;
    const bottom = (map.width + map.height) * 16;
    cam.setBounds(left - 200, -260, right - left + 400, bottom + 420);
    const player = this.entities.get(this.state.player.id);
    if (player) cam.startFollow(player.sprite, true, 0.12, 0.12);

    this.scene.launch("UiOverlay", {
      content: this.content,
      view: this.view,
      source: (): UiFrame | null => this.uiFrame(),
    });

    if (this.store) {
      this.scheduler = new SaveScheduler(
        this.store,
        () => this.state,
        (error) => this.onSaveError(error),
        { content: this.content },
      );
      // 页面隐藏或关闭时请求一次存档（ADR 0003）；战斗中仍然不存
      const saveNow = (): void => {
        this.scheduler?.request();
        void this.scheduler?.flush();
      };
      const onVisibility = (): void => {
        if (document.visibilityState === "hidden") saveNow();
      };
      const onPageHide = (): void => saveNow();
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("pagehide", onPageHide);
      this.cleanup.push(() => {
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("pagehide", onPageHide);
      });
    }

    if (SMOKE_HOOKS) {
      // 只存在于冒烟测试构建：让测试读到规则层状态、界面数据和画面快照。
      (window as unknown as Record<string, unknown>)["__yuananSmoke"] = {
        getState: (): GameState => JSON.parse(JSON.stringify(this.state)) as GameState,
        getHud: () => ({
          hud: this.lastHud,
          prompt: this.currentPrompt(),
          death: deathNotice(this.content, this.state),
          /** 画面正中死亡提示的 Phaser 文字对象当前显示的内容。 */
          deathText: (this.scene.get("UiOverlay") as UiScene).deathText(),
          levelUp: this.levelUp && this.levelUp.untilMs > this.time.now ? this.levelUp : null,
          bag: bagSummary(this.content, this.state),
          quests: questTracker(this.content, this.state),
          dialogue: dialogueModel(this.content, this.state),
          shop: shopModel(this.content, this.state, this.shopNpcId),
          inventory: this.currentInventory(),
          flashing: Object.keys(this.rejectFlash).filter(
            (id) => (this.rejectFlash[id] ?? 0) > this.time.now,
          ),
        }),
        getRejects: () => [...this.rejectLog],
        renderSnapshot: (): RenderSnapshot => this.renderSnapshot(),
        fps: (): number => this.game.loop.actualFps,
        /** 打开或关闭手动时钟，返回之前的设置。 */
        setManualClock: (on: boolean): boolean => {
          const was = this.manualClock;
          this.manualClock = on;
          return was;
        },
        stepTicks: (n: number): void => this.stepTicksForSmoke(n),
        /**
         * 测试布置（M1-08）：把玩家放到离某只怪 dist 格、可走且视线通畅的位置，并回满生命和资源，
         * 让冒烟测试能依次打地图各处的每种怪。返回是否找到了位置。
         */
        placePlayerNear: (entityId: number, dist: number): boolean =>
          this.placePlayerNearForSmoke(entityId, dist),
        /**
         * 测试布置（M1-22）：让玩家倒下（生命归零），死亡在下一个逻辑步由规则层统一处理。
         * 冒烟构建把怪物血量调低了，靠怪打死玩家既慢又不稳定，冒烟测试用它代替。
         */
        killPlayer: (): void => {
          this.state.player.hp = 0;
          this.state.player.dead = true;
        },
        /**
         * 测试布置（M1-13）：把一件物品放进背包第一个空格，返回格下标；背包满时返回 -1。
         * 冒烟测试用它代替打怪拾取。
         */
        giveItem: (defId: string, quality: "common" | "fine" | "rare"): number => {
          const index = this.state.player.inventory.findIndex((slot) => slot === null);
          if (index >= 0) this.state.player.inventory[index] = { defId, quality };
          this.syncPanels();
          return index;
        },
        /** 右侧任务追踪当前画在画面上的文字（UiScene 的 Phaser 文字对象）。 */
        trackerText: (): string[] => (this.scene.get("UiOverlay") as UiScene).trackerLines(),
        /** NPC 头顶的任务标记：画面上的图片帧和是否显示（M1-20）。 */
        questMarkers: () =>
          this.state.npcs.map((npc) => {
            const m = this.questMarkers.get(npc.id);
            return {
              npcId: npc.id,
              defId: npc.defId,
              marker: m?.marker ?? null,
              frame: m?.img.visible ? m.img.frame.name : null,
            };
          }),
        /**
         * 测试布置（M1-20）：把这些任务记为已交付，用来满足前置任务。
         * 冒烟测试用它代替把前面的任务线走一遍。
         */
        completeQuests: (ids: string[]): void => {
          for (const id of ids) {
            if (!this.state.quests.completed.includes(id)) this.state.quests.completed.push(id);
          }
          this.syncPanels();
          this.syncViews(1, this.time.now);
        },
        /** 界面层各组件的画面矩形（UiScene 的 hudRegions）。 */
        hudRegions: () => hudRegions(this.scale.width, this.scale.height),
        /** 已从键盘收集、还没被逻辑步消费的指令。 */
        pendingCommands: (): Command[] => JSON.parse(JSON.stringify(this.pending)) as Command[],
      };
      (window as unknown as Record<string, unknown>)["__yuananTest"] = {
        renderSnapshot: (): RenderSnapshot => this.renderSnapshot(),
      };
    }
  }

  override update(time: number): void {
    // 数字键对应技能栏上的技能（只有已解锁的），与界面上看到的顺序一致
    const slotSkills = this.lastHud?.slots.map((s) => s.skillId) ?? [];
    const panelOpen =
      dialogueModel(this.content, this.state) !== null ||
      this.shopNpcId !== null ||
      this.bagOpen ||
      this.questLogOpen;
    const skillCommands = this.input_.collect(
      slotSkills,
      this.state.player.cast !== null,
      panelOpen,
    );
    // Esc 在对话窗口、出售界面或背包打开时先关掉它们
    if (skillCommands.some((c) => c.type === "closeDialogue")) {
      this.shopNpcId = null;
      this.bagOpen = false;
      this.questLogOpen = false;
    }
    this.pending.push(...skillCommands);
    // B：打开或关闭背包；在商人处关背包也就离开了出售界面
    if (this.input_.bagPressed()) {
      this.bagOpen = !this.bagOpen;
      if (!this.bagOpen) this.shopNpcId = null;
      else this.questLogOpen = false;
    }
    // L：打开或关闭任务日志；它和装备栏在同一位置，打开时关掉背包
    if (this.input_.questLogPressed()) {
      this.questLogOpen = !this.questLogOpen;
      if (this.questLogOpen) {
        this.bagOpen = false;
        this.shopNpcId = null;
      }
    }
    // F：和最近的掉落物或 NPC 交互（拾取 / 对话）；太远或背包已满由规则层拒绝并提示
    if (this.input_.interactPressed()) {
      const loot = nearestLoot(this.state);
      const npc = nearestNpc(this.state);
      const lootDist = loot ? distance(this.state.player.pos, loot.pos) : Infinity;
      if (npc && npc.dist < lootDist) this.pending.push({ type: "interact", targetId: npc.npc.id });
      else if (loot) this.pending.push({ type: "interact", targetId: loot.id });
    }

    // 规则层按真实时间推进（程序设计 §3.1），用未平滑的帧间隔 rawDelta，上限由 GameLoop 管：
    // Phaser 平滑后的 delta 在启动和切回标签页后的 120 帧内被压到 16.7 ms，单帧超过 200 ms 时
    // 也会换成历史值。帧率低（CI 约 7 fps）时规则层会变成慢动作，开局十几秒只走几个逻辑步。
    // 手动时钟（只在冒烟测试构建里会打开）：渲染帧照常收集输入、画画面，但不推进规则层
    const ticks = this.manualClock ? 0 : this.loop.advance(this.game.loop.rawDelta);
    for (let i = 0; i < ticks; i++) this.runTick(time);
    void this.scheduler?.flush();
    this.syncPanels();

    this.vfx.update(time);
    this.syncViews(this.manualClock ? 1 : this.loop.alpha, time);
  }

  /** 推进规则层一个逻辑步，消费本步之前收集到的指令。 */
  private runTick(time: number): void {
    this.snapshotPositions();
    const events = step(this.state, this.pending, this.content);
    this.pending = [];
    this.handleEvents(events, time);
    this.scheduler?.handleEvents(events);
  }

  /**
   * 冒烟测试用：同步推进 n 个逻辑步，再按最新状态刷新画面和界面数据。
   * CI 上帧率很低（约 7 fps），按真实时间推进时两次读取之间会走过好几个逻辑步；
   * 手动推进让测试能逐步检查规则层状态，结果和帧率无关。
   */
  private stepTicksForSmoke(n: number): void {
    const time = this.time.now;
    for (let i = 0; i < n; i++) this.runTick(time);
    this.syncPanels();
    this.syncViews(1, time);
  }

  /**
   * 对话窗口、出售界面与背包跟着状态走。玩家走远或倒下时出售界面关闭，背包回到穿脱装备的模式；
   * 对话窗口打开时背包不显示（和对话窗口叠在一起时点选容易误卖）。
   */
  private syncPanels(): void {
    const shop = shopModel(this.content, this.state, this.shopNpcId);
    if (!shop) this.shopNpcId = null;
    const dialogue = dialogueModel(this.content, this.state);
    // 交付确认只在和同一位 NPC 的对话里、这个任务仍可交付时有效
    const preview = this.turnInPreview;
    if (
      preview &&
      (dialogue?.npcId !== preview.npcId ||
        !dialogue.quests.some((q) => q.questId === preview.questId && q.action === "turnIn"))
    ) {
      this.turnInPreview = null;
    }
    const info: DialogueQuestInfo = { rewards: {}, preview: null };
    for (const q of dialogue?.quests ?? [])
      info.rewards[q.questId] = questRewards(this.content, q.questId);
    if (this.turnInPreview) {
      const questId = this.turnInPreview.questId;
      info.preview = { questId, name: this.content.text(this.content.getQuest(questId).nameKey) };
    }
    this.npcPanel?.update(dialogue, shop, info);
    // 背包或出售界面打开时任务日志关闭（同一位置）
    if (this.bagOpen || shop) this.questLogOpen = false;
    this.questLogWindow?.update(
      this.questLogOpen && !dialogue ? questLog(this.content, this.state) : null,
    );
    const player = this.state.player;
    this.inventoryWindow?.update(dialogue ? null : this.currentInventory(), {
      name: player.name,
      levelText: this.content.text("ui.bag.level").replace("{level}", String(player.level)),
      spriteId: this.content.getClass(player.classId).spriteId,
    });
  }

  /** 背包界面的数据；背包没打开时为 null。 */
  private currentInventory(): InventoryModel | null {
    const shop = shopModel(this.content, this.state, this.shopNpcId);
    if (!this.bagOpen && !shop) return null;
    return inventoryModel(
      this.content,
      this.state,
      shop ? { npcId: shop.npcId, name: shop.name } : null,
    );
  }

  private placePlayerNearForSmoke(entityId: number, dist: number): boolean {
    const monster =
      this.state.monsters.find((m) => m.id === entityId) ??
      this.state.npcs.find((n) => n.id === entityId);
    if (!monster) return false;
    const map = this.content.getMap(this.state.mapId);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const pos = { x: monster.pos.x + dist * Math.cos(a), y: monster.pos.y + dist * Math.sin(a) };
      if (map.tiles[Math.floor(pos.y)]?.[Math.floor(pos.x)] !== ".") continue;
      if (!lineClear(map, pos, monster.pos)) continue;
      const player = this.state.player;
      player.pos = pos;
      player.hp = player.maxHp;
      if (player.resource) player.resource.value = player.resource.max;
      this.syncViews(1, this.time.now);
      return true;
    }
    return false;
  }

  shutdown(): void {
    for (const fn of this.cleanup) fn();
  }

  // ---- 地图 ----

  private drawMap(): void {
    const tilemap = this.make.tilemap({ key: TILEMAP_KEY });
    const tileset = tilemap.addTilesetImage("shore-ground", GROUND_TEXTURE);
    for (const name of this.render.groundLayers) {
      if (!tileset) break;
      // Phaser 的等距图层把格 (0, 0) 的包围盒左上角放在原点；project() 以格 (0, 0) 的上角为原点
      const layer = tilemap.createLayer(name, tileset, -32, 0);
      layer?.setDepth(DEPTH.ground).setSkipCull(true);
    }
    const imageAt = (cell: Vec2, frame: string): Phaser.GameObjects.Image | null => {
      const atlas = this.view.frameAtlas[frame];
      if (!atlas) {
        this.missingFrames.push(frame);
        return null;
      }
      const s = project({ x: cell.x + 0.5, y: cell.y + 0.5 });
      return this.add.image(s.sx, s.sy, atlas, frame);
    };
    for (const decal of this.render.decals) {
      imageAt(decal.cell, decal.frame)?.setOrigin(0.5, 0.5).setDepth(DEPTH.decals);
    }
    this.render.props.forEach((prop, i) => {
      const img = imageAt(prop.cell, prop.frame);
      if (!img) return;
      // 图块帧格 64×128，格中心在 (32, 112)
      img.setOrigin(0.5, 112 / 128);
      const depth = depthKey("prop", prop.cell, i);
      img.setDepth(depth);
      const b = img.getBounds();
      this.props.push({
        img,
        cell: prop.cell,
        frame: prop.frame,
        depth,
        rect: { x: b.x, y: b.y, w: b.width, h: b.height },
      });
    });
  }

  // ---- 事件 -> 表现 ----

  private handleEvents(events: readonly SimEvent[], time: number): void {
    const player = this.state.player;
    for (const event of events) {
      switch (event.type) {
        case "damage":
          this.onDamage(event, time);
          break;
        case "castInterrupted":
          if (event.entityId === player.id) {
            const text = this.content.text(`ui.interrupted.${event.reason}`);
            this.setPrompt(text, time);
            this.interrupted = { text, untilMs: time + INTERRUPT_MS };
          }
          break;
        case "loot":
          this.setPrompt(pickedText(this.content, event.item), time);
          break;
        case "itemSold":
          this.setPrompt(soldText(this.content, event.item, event.gold), time);
          break;
        case "dialogue":
          this.shopNpcId = null;
          break;
        case "questUpdated":
        case "questFailed": {
          const text = questEventText(this.content, event);
          if (text) this.setPrompt(text, time);
          break;
        }
        case "shopOpened":
          // 出售界面：打开背包，点选物品卖给这个商人
          this.shopNpcId = event.npcId;
          this.bagOpen = true;
          break;
        case "commandRejected": {
          const text = rejectText(this.content, event.reason, player.resource?.kind ?? null);
          this.setPrompt(text, time);
          if (event.skillId) this.rejectFlash[event.skillId] = time + REJECT_FLASH_MS;
          if (SMOKE_HOOKS) {
            this.rejectLog.push({ reason: event.reason, skillId: event.skillId ?? null, text });
          }
          break;
        }
        default:
          break;
      }
    }
    const notice = levelUpNotice(this.content, events);
    if (notice) {
      const untilMs = time + LEVEL_UP_MS;
      this.levelUp = { title: notice.title, detail: notice.detail, untilMs };
      for (const id of notice.skillIds) this.newSkillGlow[id] = untilMs;
    }
  }

  private onDamage(event: Extract<SimEvent, { type: "damage" }>, time: number): void {
    const target = this.entities.get(event.targetId);
    const source = this.entities.get(event.sourceId);
    if (!target) return;
    const vfx = event.skillId ? this.view.vfx[event.skillId] : undefined;
    const skill = event.skillId ? this.content.skills[event.skillId] : undefined;
    const school = skill?.effects.find((e) => e.kind === "damage");
    const onPlayer = event.targetId === this.state.player.id;
    const color = onPlayer
      ? "#ff5a4a"
      : (SCHOOL_COLOR[school?.kind === "damage" ? school.school : "physical"] ?? "#ffffff");
    target.pendingDamage += event.amount;
    target.pendingHits += 1;
    const arrive = (): void => {
      target.pendingDamage -= event.amount;
      target.pendingHits -= 1;
      const now = this.time.now;
      if (vfx?.impact?.flash ?? true) target.flash(now);
      else target.lastHitAtMs = now;
      const chest = target.chest();
      this.vfx.burst(vfx?.impact?.particles, chest.x, chest.y);
      const head = target.head();
      this.vfx.floatNumber(target.id, head.x, head.y, event.amount, color, onPlayer ? "-" : "");
    };
    // 持续伤害（状态效果）没有施法者的弹道：就地放出
    const fromStatus = skill === undefined || source === undefined;
    if (fromStatus || !vfx?.projectile) {
      arrive();
      return;
    }
    this.vfx.launch(vfx, source.chest(), () => target.chest(), time, arrive);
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

  // ---- 输入：点选实体（取深度最大的），点地面得到格坐标 ----

  private onPointerDown(pointer: Phaser.Input.Pointer): void {
    let best: EntityView | null = null;
    for (const m of this.state.monsters) {
      if (m.dead) continue;
      const v = this.entities.get(m.id);
      if (!v) continue;
      const r = v.rect();
      const inside =
        pointer.worldX >= r.x &&
        pointer.worldX <= r.x + r.w &&
        pointer.worldY >= r.y &&
        pointer.worldY <= r.y + r.h;
      if (inside && (!best || v.depth > best.depth)) best = v;
    }
    if (best) {
      this.pending.push({ type: "selectTarget", targetId: best.id });
      return;
    }
    // 点 NPC：交互（对话）
    for (const npc of this.state.npcs) {
      const v = this.entities.get(npc.id);
      if (!v) continue;
      const r = v.rect();
      const inside =
        pointer.worldX >= r.x &&
        pointer.worldX <= r.x + r.w &&
        pointer.worldY >= r.y &&
        pointer.worldY <= r.y + r.h;
      if (inside && (!best || v.depth > best.depth)) best = v;
    }
    if (best) {
      this.pending.push({ type: "interact", targetId: best.id });
      return;
    }
    // 点地上的掉落物：拾取（取画在最前面的那个）
    let picked: { id: number; depth: number } | null = null;
    for (const [id, icon] of this.lootIcons) {
      if (!icon.getBounds().contains(pointer.worldX, pointer.worldY)) continue;
      if (!picked || icon.depth > picked.depth) picked = { id, depth: icon.depth };
    }
    if (picked) {
      this.pending.push({ type: "interact", targetId: picked.id });
      return;
    }
    // 地面格坐标留给地面目标技能（M1 切片没有）
    void unproject({ sx: pointer.worldX, sy: pointer.worldY });
  }

  // ---- 状态 -> 画面 ----

  private snapshotPositions(): void {
    this.prevPos.set(this.state.player.id, { ...this.state.player.pos });
    for (const m of this.state.monsters) this.prevPos.set(m.id, { ...m.pos });
    for (const e of this.state.escorts) this.prevPos.set(e.id, { ...e.pos });
  }

  private interpolated(id: number, current: Vec2, alpha: number): Vec2 {
    const from = this.prevPos.get(id) ?? current;
    return { x: from.x + (current.x - from.x) * alpha, y: from.y + (current.y - from.y) * alpha };
  }

  private combatants(): { c: Combatant; spriteId: string; name: string | null }[] {
    const out: { c: Combatant; spriteId: string; name: string | null }[] = [
      {
        c: this.state.player,
        spriteId: this.content.getClass(this.state.player.classId).spriteId,
        name: null,
      },
    ];
    for (const m of this.state.monsters) {
      const def = this.content.getMonster(m.defId);
      out.push({
        c: m,
        spriteId: def.spriteId,
        name: `${this.content.text(def.nameKey)}  ${def.level}`,
      });
    }
    // 护送对象（M1-16）：用 NPC 的精灵和名字，有血条
    for (const e of this.state.escorts) {
      const def = this.content.getNpc(e.defId);
      out.push({ c: e, spriteId: def.spriteId, name: this.content.text(def.nameKey) });
    }
    return out;
  }

  private syncViews(alpha: number, time: number): void {
    const state = this.state;
    const tickNow = Math.max(0, state.tick - 1 + alpha);
    this.shadows.clear();
    this.overlay.clear();
    const alive = new Set<number>();

    for (const { c, spriteId, name } of this.combatants()) {
      alive.add(c.id);
      let view = this.entities.get(c.id);
      // 重生（死亡后复活）时创建新精灵
      if (view && view.isDeadShown && !c.dead) {
        view.destroy();
        this.entities.delete(c.id);
        view = undefined;
      }
      if (!view) {
        const def = this.view.sprites[spriteId];
        if (!def) continue;
        view = new EntityView(this, c.id, def, name);
        this.entities.set(c.id, view);
      }
      const pos = this.interpolated(c.id, c.pos, alpha);
      let facing = c.facing;
      if (c.cast?.targetId !== undefined && c.cast.targetId !== null && c.cast.targetId !== c.id) {
        const target = this.positionOf(c.cast.targetId);
        if (target) facing = { x: target.x - c.pos.x, y: target.y - c.pos.y };
      }
      view.update({ pos, facing, casting: c.cast !== null, dead: c.dead, nowMs: time });

      // 阴影与选中光圈
      if (!view.isDeadShown) {
        const { rx, ry } = view.def.shadow;
        this.shadows
          .fillStyle(0x0b1418, 0.35)
          .fillEllipse(view.screenX, view.screenY, rx * 2, ry * 2);
      }
      if (state.player.targetId === c.id && !c.dead) {
        const breathe = 1 + 0.06 * Math.sin(time / 260);
        const { rx, ry } = view.def.shadow;
        this.shadows
          .lineStyle(3, 0xe0463a, 0.95)
          .strokeEllipse(view.screenX, view.screenY, rx * 2.5 * breathe, ry * 2.5 * breathe);
        this.shadows
          .lineStyle(1, 0xffb0a0, 0.8)
          .strokeEllipse(view.screenX, view.screenY, rx * 2.2 * breathe, ry * 2.2 * breathe);
      }
      if (c.id !== state.player.id) {
        const shown = Math.min(c.maxHp, c.hp + view.pendingDamage);
        const cast = c.cast
          ? Math.min(
              1,
              Math.max(
                0,
                (tickNow - c.cast.startedAt) / Math.max(1, c.cast.endsAt - c.cast.startedAt),
              ),
            )
          : null;
        view.drawBars(this.overlay, shown, c.maxHp, cast);
      }
    }
    // NPC（M1-14）：只有待机和行走，头顶写名字和头衔，没有血条。正在被护送的 NPC 离开原位，不画
    for (const npc of state.npcs) {
      if (escortOfNpc(state, npc.id)) continue;
      alive.add(npc.id);
      let view = this.entities.get(npc.id);
      if (!view) {
        const def = this.view.sprites[this.content.getNpc(npc.defId).spriteId];
        if (!def) continue;
        view = new EntityView(this, npc.id, def, npcLabel(this.content, npc));
        this.entities.set(npc.id, view);
      }
      view.update({ pos: npc.pos, facing: npc.facing, casting: false, dead: false, nowMs: time });
      const { rx, ry } = view.def.shadow;
      this.shadows
        .fillStyle(0x0b1418, 0.35)
        .fillEllipse(view.screenX, view.screenY, rx * 2, ry * 2);
      this.syncQuestMarker(npc.id, npc.defId, view, time);
    }
    // 正在被护送的 NPC 不画，头顶标记也隐藏
    for (const [id, m] of this.questMarkers) {
      if (!alive.has(id)) m.img.setVisible(false);
    }
    for (const [id, view] of this.entities) {
      if (!alive.has(id)) {
        view.destroy();
        this.entities.delete(id);
      }
    }

    this.syncGroundMarks();
    this.syncLoot(time);

    // 施法时在施法者身上播放 castLoop 粒子（每 100 ms 一次）
    for (const { c } of this.combatants()) {
      if (!c.cast) continue;
      const vfx = this.view.vfx[c.cast.skillId];
      const v = this.entities.get(c.id);
      if (
        vfx?.castLoop &&
        v &&
        Math.floor(time / 100) !== Math.floor((time - this.game.loop.delta) / 100)
      ) {
        const chest = v.chest();
        this.vfx.burst(vfx.castLoop, chest.x + 10, chest.y - 10, 0.5);
      }
    }

    // 遮挡淡出：玩家在墙或道具之后且屏幕矩形相交
    const player = this.entities.get(state.player.id);
    if (player) {
      const rect = player.rect();
      for (const prop of this.props) {
        prop.img.setAlpha(occluderAlpha(player.depth, rect, prop.depth, prop.rect));
      }
    }

    this.lastHud = buildHudModel(state, this.content, alpha);
  }

  /**
   * NPC 头顶的任务标记（M1-20）：画在名字和头衔上方，缓慢上下浮动。
   * 可接取"!"、可交付"?"（暖黄），进行中"?"（灰）；没有任务时隐藏。
   */
  private syncQuestMarker(npcId: number, defId: string, view: EntityView, time: number): void {
    const marker = npcQuestMarker(this.content, this.state, defId);
    let entry = this.questMarkers.get(npcId);
    if (!marker) {
      if (entry) {
        entry.marker = null;
        entry.img.setVisible(false);
      }
      return;
    }
    const frame = QUEST_MARKER_FRAME[marker];
    const atlas = this.view.frameAtlas[frame];
    if (!atlas) {
      if (!this.missingFrames.includes(frame)) this.missingFrames.push(frame);
      return;
    }
    if (!entry) {
      entry = { img: this.add.image(0, 0, atlas, frame).setOrigin(0.5, 1), marker };
      this.questMarkers.set(npcId, entry);
    }
    if (entry.img.frame.name !== frame) entry.img.setTexture(atlas, frame);
    entry.marker = marker;
    // 名字两行（约 34 像素）画在 hitArea 顶上 14 像素处，标记再往上
    const bob = Math.round(2 * Math.sin(time / 320 + npcId));
    entry.img
      .setPosition(view.screenX, view.screenY - view.def.hitArea.h - 52 + bob)
      .setDepth(9001)
      .setVisible(true);
  }

  /** 陷阱画在贴花层（地面之上、阴影之下）；触发或到期后从状态里消失，标记随之销毁。 */
  private syncGroundMarks(): void {
    const present = new Set<number>();
    for (const obj of this.state.groundObjects) {
      if (obj.kind !== "trap") continue;
      present.add(obj.id);
      if (this.groundMarks.has(obj.id)) continue;
      const frame = this.view.vfx[obj.skillId]?.groundMark?.frame;
      const atlas = frame === undefined ? undefined : this.view.frameAtlas[frame];
      if (frame === undefined || !atlas) continue;
      const { sx, sy } = project(obj.pos);
      const img = this.add.image(sx, sy, atlas, frame).setDepth(DEPTH.decals + 1);
      this.groundMarks.set(obj.id, img);
    }
    for (const [id, img] of this.groundMarks) {
      if (present.has(id)) continue;
      img.destroy();
      this.groundMarks.delete(id);
    }
  }

  /**
   * 掉落物：物品图标立在倒下的位置稍靠前（画在尸体前面），脚下按品质画一圈微光。
   * 拾取后从状态里消失，图标随之销毁。
   */
  private syncLoot(time: number): void {
    const present = new Set<number>();
    for (const obj of lootObjects(this.state)) {
      present.add(obj.id);
      const at = { x: obj.pos.x + 0.35, y: obj.pos.y + 0.35 };
      const { sx, sy } = project(at);
      const pulse = 1 + 0.12 * Math.sin(time / 220 + obj.id);
      this.shadows
        .fillStyle(LOOT_GLOW_COLOR[obj.item.quality], 0.45)
        .fillEllipse(sx, sy, 34 * pulse, 16 * pulse);
      if (this.lootIcons.has(obj.id)) continue;
      const frame = this.content.items[obj.item.defId]?.iconId;
      const atlas = frame === undefined ? undefined : this.view.frameAtlas[frame];
      if (frame === undefined || !atlas) {
        if (frame !== undefined && !this.missingFrames.includes(frame)) {
          this.missingFrames.push(frame);
        }
        continue;
      }
      const img = this.add
        .image(sx, sy, atlas, frame)
        .setOrigin(0.5, 0.85)
        .setScale(0.6)
        .setDepth(depthKey("entity", at, obj.id));
      this.lootIcons.set(obj.id, img);
    }
    for (const [id, img] of this.lootIcons) {
      if (present.has(id)) continue;
      img.destroy();
      this.lootIcons.delete(id);
    }
  }

  private positionOf(id: number): Vec2 | null {
    if (id === this.state.player.id) return this.state.player.pos;
    return getCombatant(this.state, id)?.pos ?? null;
  }

  private uiFrame(): UiFrame | null {
    if (!this.lastHud) return null;
    const targetId = this.state.player.targetId;
    const target = targetId === null ? undefined : getMonster(this.state, targetId);
    const targetView = targetId === null ? undefined : this.entities.get(targetId);
    return {
      hud: this.lastHud,
      targetShownHp:
        target && targetView ? Math.min(target.maxHp, target.hp + targetView.pendingDamage) : null,
      playerSpriteId: this.content.getClass(this.state.player.classId).spriteId,
      targetSpriteId: target ? this.content.getMonster(target.defId).spriteId : null,
      prompt: this.currentPrompt(),
      deathNotice: deathNotice(this.content, this.state),
      interrupted: this.interrupted,
      rejectFlash: this.rejectFlash,
      levelUp: this.levelUp,
      newSkillGlow: this.newSkillGlow,
      nowMs: this.time.now,
      zoneName: this.content.text(`zone.${MAP_ID}.name`),
      bag: bagSummary(this.content, this.state),
      quests: questTracker(this.content, this.state),
    };
  }

  private renderSnapshot(): RenderSnapshot {
    return {
      entities: [...this.entities.values()].map((v) => ({
        id: v.id,
        spriteId: v.def.id,
        anim: v.anim,
        dir: v.dir,
        depth: v.depth,
        playing: v.sprite.anims.isPlaying,
      })),
      liveParticles: this.vfx.liveParticles(),
      missingFrames: [...this.missingFrames],
      fadedProps: this.props
        .filter((p) => p.img.alpha < 1)
        .map((p) => ({ cell: p.cell, frame: p.frame, alpha: p.img.alpha })),
    };
  }
}

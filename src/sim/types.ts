/**
 * 规则层核心类型（程序设计 §2）。
 * GameState 是纯数据：可 JSON.stringify，不含函数、类实例、Map、Set。
 * M1-01 只含雾术师打一只怪需要的字段，M1-03 补了嘲讽与减伤，M1-04 补了陷阱（groundObjects）；
 * M1-12 补了背包、金币和地上的掉落物；M1-13 补了穿脱装备的指令；M1-14 补了 NPC 与对话；任务等在后续工作项按程序设计补入。
 */

/** 非负整数。20 Hz，1 tick = 50 ms。 */
export type Tick = number;
export type EntityId = number;
export type ContentId = string;
/** 单位：格（可带小数）。 */
export type Vec2 = { x: number; y: number };

export type ResourceKind = "rage" | "mana" | "focus";
export type Slot = "weapon" | "head" | "chest" | "legs" | "trinket";
export type Quality = "common" | "fine" | "rare";

/** 物品实例只存定义 id 与品质，属性由内容重新算（程序设计 §2.2、§5）。 */
export interface ItemInstance {
  defId: ContentId;
  quality: Quality;
}

export interface CastState {
  skillId: ContentId;
  targetId: EntityId | null;
  startedAt: Tick;
  endsAt: Tick;
}

export interface StatusInstance {
  defId: ContentId;
  sourceId: EntityId;
  appliedAt: Tick;
  expiresAt: Tick;
  /** M1 不叠层，恒为 1。 */
  stacks: number;
  nextTickAt: Tick | null;
}

export interface Combatant {
  id: EntityId;
  pos: Vec2;
  facing: Vec2;
  hp: number;
  /** 派生值，升级或穿脱装备时重算。 */
  maxHp: number;
  resource: { kind: ResourceKind; value: number; max: number } | null;
  cast: CastState | null;
  gcdUntil: Tick;
  /** 技能 id -> 可再次使用的 tick。 */
  cooldowns: Record<ContentId, Tick>;
  statuses: StatusInstance[];
  /** 生效中的减伤（mitigation 效果）。多个同时生效时取最大的百分比，不叠加。 */
  mitigations: MitigationInstance[];
  dead: boolean;
  /** 死亡已处理后，等到这个 tick 复活 / 重生；null 表示还没处理死亡（或活着）。 */
  respawnAt: Tick | null;
}

export interface MitigationInstance {
  /** 来源技能；同一技能再次生效时刷新持续时间。 */
  skillId: ContentId;
  /** 受到的伤害降低这么多百分比（0–100）。 */
  percent: number;
  expiresAt: Tick;
}

export interface PlayerState extends Combatant {
  classId: ContentId;
  name: string;
  level: number;
  /** 当前等级内已累计的经验。满级后恒为 0。 */
  xp: number;
  /** 已穿戴的装备，按部位。属性由 stats.ts 聚合。 */
  equipment: Partial<Record<Slot, ItemInstance>>;
  /** 背包，长度恒为 INVENTORY_SIZE（20）；null 表示空格（程序设计 §2.2）。 */
  inventory: (ItemInstance | null)[];
  gold: number;
  targetId: EntityId | null;
  /** 当前移动方向（单位向量或 null）。由 move 指令设置，持续到下一条 move 指令。 */
  moveDir: Vec2 | null;
}

export interface ThreatEntry {
  sourceId: EntityId;
  value: number;
}

export interface MonsterState extends Combatant {
  defId: ContentId;
  /** 对应地图里的刷新点。 */
  spawnId: string;
  home: Vec2;
  ai: "idle" | "chase" | "fight" | "leash";
  /** 按 value 降序维护。 */
  threat: ThreatEntry[];
  /** 嘲讽：tick < forcedTargetUntil 且 forcedTargetId 存活时强制攻击它（程序设计 §3.4 的 4.4）。 */
  forcedTargetId: EntityId | null;
  forcedTargetUntil: Tick;
}

/** 地上的陷阱（placeTrap 效果放下，敌人进入触发范围时结算一次后移除）。 */
export interface TrapObject {
  kind: "trap";
  id: EntityId;
  trapId: ContentId;
  /** 放下陷阱的技能；触发时的伤害事件带这个技能 id，画面按它找特效。 */
  skillId: ContentId;
  ownerId: EntityId;
  pos: Vec2;
  placedAt: Tick;
  expiresAt: Tick;
}

/** 地上的掉落物（怪物死亡时按掉落表掷出，M1-12）。玩家拾取后移除；背包满时留在原地。 */
export interface LootObject {
  kind: "loot";
  id: EntityId;
  item: ItemInstance;
  pos: Vec2;
  /** 掉落它的怪物（只给画面和测试看来源）。 */
  sourceId: EntityId;
  droppedAt: Tick;
}

/**
 * NPC（M1-14）：位置与对话状态（程序设计 §2.2）。由地图的 NPC 位置生成，不进存档，读档后按内容重建。
 * NPC 不是战斗者：不能被选为目标，不受伤害，不挡路。
 */
export interface NpcState {
  id: EntityId;
  /** content/npcs/<defId>.json。 */
  defId: ContentId;
  pos: Vec2;
  facing: Vec2;
  /** 正在和谁对话、停在哪个节点；没在对话时为 null。 */
  dialogue: { withId: EntityId; nodeId: ContentId } | null;
}

/** 地面物体：陷阱（M1-04）与掉落物（M1-12）。 */
export type GroundObject = TrapObject | LootObject;

export interface GameState {
  tick: Tick;
  rng: { seed: number; state: number };
  nextEntityId: EntityId;
  mapId: ContentId;
  player: PlayerState;
  /**
   * 与玩家同一阵营、不受指令控制的其他战斗者，按 id 升序。M1 的游戏流程里不会产生（缺省即没有），
   * 只给单元测试构造"第二个战斗者"验证仇恨的多目标行为（程序设计 §3.4 的 4.4、§8），也是 M3 多人的前置。
   * 不进存档。
   */
  allies?: PlayerState[];
  /** 按 id 升序，保证遍历顺序可复现。 */
  monsters: MonsterState[];
  /** 按 id 升序，跟在怪物之后分配。不进存档。 */
  npcs: NpcState[];
  /** 按 id 升序（放下的先后）。不进存档。 */
  groundObjects: GroundObject[];
  /** 世界标记（程序设计 §2.2、§5.2），例如已击杀的首领 boss.<id>.defeated。按写入先后排列，不重复。 */
  world: WorldFlags;
}

export interface WorldFlags {
  flags: string[];
}

/** 渲染层不直接改状态，只提交指令。 */
export type Command =
  | { type: "move"; dir: Vec2 | null }
  | { type: "useSkill"; skillId: ContentId; targetId?: EntityId }
  | { type: "selectTarget"; targetId: EntityId | null }
  | { type: "cycleTarget" }
  /** 主动取消施法（Esc）。不触发 2 秒冷却（程序设计 §3.4 的 4.3）。 */
  | { type: "cancelCast" }
  /** 交互：对掉落物是拾取（M1-12），对 NPC 是开始对话（M1-14）；采集点在 M1-15 加入。 */
  | { type: "interact"; targetId: EntityId }
  /** 把背包第 inventoryIndex 格卖给商人（vendor 为 true 的 NPC）。 */
  | { type: "sell"; inventoryIndex: number; npcId: EntityId }
  /** 穿上背包第 inventoryIndex 格的装备（部位取物品定义）；原来那个部位的装备放回这一格（M1-13）。 */
  | { type: "equip"; inventoryIndex: number }
  /** 卸下 slot 上的装备，放进背包第一个空格；背包满时拒绝（M1-13）。 */
  | { type: "unequip"; slot: Slot }
  /** 在和 npcId 的对话里选当前节点上的 choiceId 选项。 */
  | { type: "dialogueChoice"; npcId: EntityId; choiceId: ContentId }
  /** 关掉当前的对话窗口（关闭按钮、Esc）。 */
  | { type: "closeDialogue" };

export type RejectReason =
  | "onGcd"
  | "onCooldown"
  | "noResource"
  | "outOfRange"
  | "noTarget"
  | "casting"
  | "dead"
  | "notUnlocked"
  /** 物品部位与要放入的装备槽不一致。 */
  | "wrongSlot"
  /** 背包 20 格已满：拾取被拒绝（物品留在地上），或卸下装备被拒绝（装备留在身上）。 */
  | "inventoryFull"
  /** 出售对象不是商人（不是 NPC，或 NPC 的 vendor 为 false）。 */
  | "notMerchant"
  | "invalid";

export type DialogueCloseReason = "choice" | "shop" | "closed" | "replaced" | "outOfRange" | "dead";

export type CastInterruptReason = "moved" | "interrupted" | "targetLost" | "cancelled";

/** 规则层返回事件供画面播放提示。事件不进存档。 */
export type SimEvent =
  | {
      type: "damage";
      sourceId: EntityId;
      targetId: EntityId;
      amount: number;
      skillId: ContentId | null;
    }
  | { type: "castStart"; entityId: EntityId; skillId: ContentId }
  | { type: "castComplete"; entityId: EntityId; skillId: ContentId }
  | {
      type: "castInterrupted";
      entityId: EntityId;
      skillId: ContentId;
      reason: CastInterruptReason;
    }
  | { type: "commandRejected"; reason: RejectReason; skillId?: ContentId }
  | { type: "death"; entityId: EntityId }
  | { type: "levelUp"; level: number; unlockedSkills: ContentId[] }
  /** 怪物死亡时掷出了掉落物，放在地上。 */
  | { type: "lootDropped"; objectId: EntityId; sourceId: EntityId; item: ItemInstance }
  /** 拾取：物品进了背包第 inventoryIndex 格。 */
  | { type: "loot"; item: ItemInstance; inventoryIndex: number }
  | { type: "itemSold"; item: ItemInstance; inventoryIndex: number; gold: number }
  /** 对话开始或转到新节点：画面显示 npcId 的 nodeId 节点。 */
  | { type: "dialogue"; npcId: EntityId; nodeId: ContentId }
  /** 玩家选了一个对话选项（对话类任务在 M1-16 订阅它）。 */
  | { type: "dialogueChoice"; npcId: EntityId; npcDefId: ContentId; choiceId: ContentId }
  /**
   * 对话结束。reason：choice 选了结束对话的选项，shop 选了打开出售界面的选项，closed 玩家关掉窗口，
   * replaced 和别的 NPC 开始了对话，outOfRange 走远了，dead 玩家倒下。
   */
  | { type: "dialogueClosed"; npcId: EntityId; reason: DialogueCloseReason }
  /** 打开商人的出售界面（界面本身是 M1-13）。 */
  | { type: "shopOpened"; npcId: EntityId }
  | { type: "saveRequested"; reason: "levelUp" | "kill" };

/**
 * 规则层核心类型（程序设计 §2）。
 * 骨架只含"角色移动 + 木桩"需要的字段；战斗相关字段（施法、冷却、仇恨等）在后续切片按程序设计补入。
 * GameState 是纯数据：可 JSON.stringify，不含函数、类实例、Map、Set。
 */

/** 非负整数。20 Hz，1 tick = 50 ms。 */
export type Tick = number;
export type EntityId = number;
export type ContentId = string;
/** 单位：格（可带小数）。 */
export type Vec2 = { x: number; y: number };

export interface Combatant {
  id: EntityId;
  pos: Vec2;
  facing: Vec2;
  hp: number;
  maxHp: number;
  dead: boolean;
}

export interface PlayerState extends Combatant {
  /** 当前移动方向（单位向量或 null）。由 move 指令设置，持续到下一条 move 指令。 */
  moveDir: Vec2 | null;
}

export interface MonsterState extends Combatant {
  defId: ContentId;
  /** 对应地图里的刷新点。 */
  spawnId: string;
  home: Vec2;
}

export interface GameState {
  tick: Tick;
  rng: { seed: number; state: number };
  nextEntityId: EntityId;
  mapId: ContentId;
  player: PlayerState;
  /** 按 id 升序，保证遍历顺序可复现。 */
  monsters: MonsterState[];
}

/** 渲染层不直接改状态，只提交指令。 */
export type Command = { type: "move"; dir: Vec2 | null };

export type RejectReason = "invalid";

/** 规则层返回事件供画面播放提示。事件不进存档。 */
export type SimEvent = { type: "commandRejected"; reason: RejectReason };

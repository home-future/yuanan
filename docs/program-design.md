# 远岸 · 程序设计（M1）

> 状态：待 tech lead 审批。依据 [GDD](gdd.md) 和 [ADR 0001–0009](adr/README.md)。画面为 2.5D 等距（ADR 0009）。
> 范围只含 M1。M2、M3 只保留接口缝。ADR 已定的技术选型本文不重复论证，只引用。
> 本文的类型只写签名，不写实现。数值（伤害公式的系数、怪物属性等）属于内容数据，不在本文里定。

## 1. 目录结构

在 ADR 0002 的顶层布局上细化。

```
src/
  sim/                      规则层。纯 TS，不引用 phaser / window / document / localStorage
    types.ts                GameState、Entity、Command、SimEvent 等核心类型
    step.ts                 step() 入口，按固定顺序调用下面各系统
    rng.ts                  可播种 PRNG（mulberry32）
    systems/
      commands.ts           校验并应用玩家指令
      movement.ts           格子移动与碰撞
      casting.ts            施法条、打断、公共冷却、技能冷却
      effects.ts            效果清单的解释器（damage/heal/applyStatus/taunt/interrupt/…）
      threat.ts             仇恨表与目标选择
      ai.ts                 怪物行为（待机、追击、战斗、回归、死亡）
      status.ts             状态效果（持续伤害、减益）的 tick
      resources.ts          怒意 / 法力 / 专注的获得与恢复
      progression.ts        经验、升级、技能解锁
      loot.ts               掉落与背包
      quests.ts             任务状态机与事件订阅
      spawn.ts              刷新与重生
    stats.ts                属性与装备聚合、伤害与减伤公式
  content/
    schema/                 每类内容一个 Zod Schema（classes、skills、monsters、quests、npcs、items、loot、maps、strings、sprites、vfx）
    ContentDb.ts            校验后的内存内容库（只读）与按 id 查询
    validate.ts             Schema 校验 + 引用完整性检查
    tiled.ts                Tiled JSON（isometric）转换成 MapData（给规则层）和 RenderMapData（给客户端）
    index.ts                导出类型
  save/
    SaveStore.ts            存储接口
    LocalStorageSaveStore.ts
    codec.ts                GameState <-> SaveFile 的转换
    schema.ts               SaveFile 的 Zod Schema（每个版本一份）
    migrations/             v1-to-v2.ts 等，每个版本一个文件
    exportImport.ts         导出 / 导入存档文本文件
  client/
    main.ts                 创建 Phaser.Game，注册场景
    scenes/                 Boot（加载进度条）、CharacterCreate、World、UiOverlay
    loop/                   GameLoop：固定步长累加器与插值
    iso/                    等距投影与反投影、深度键、屏幕方向与规则层方向互转、8 方向选择、动画状态选择（纯函数，不引用 Phaser）
    view/                   状态到画面的同步（地图与道具、精灵与动画、阴影、选中光圈、弹道与粒子、飘字、受击闪白、遮挡淡出）
    input/                  键鼠到 Command 的映射（WASD 按屏幕方向换算）、点选、键位配置
    ui/                     头像框、目标框、动作条、施法条、小地图占位、任务追踪、背包、致谢
    audio/
    config/                 构建开关（测试开关只在测试构建出现）
content/                    数据文件，结构见 ADR 0004；精灵与特效见 ADR 0009
assets/                     素材、LICENSES.csv、STYLE.md（ADR 0008、0009）
tools/
  sim/                      无界面数值模拟（run.ts、bots/、params.json、report.ts）
  check-assets/
  assets/                   render/（Blender 5.2 LTS 渲染脚本与相机参数）、调色板映射、图集打包（free-tex-packer-core）
tests/
  unit/                     镜像 src/ 的目录
  smoke/                    Playwright
  fixtures/                 测试用的最小内容集、旧版本存档样本
```

### 1.1 依赖方向

```
            content/schema  <---- content (ContentDb, validate, tiled)
                  ^                       ^
                  |  (只引用类型)           |
                 sim  <------- save       |
                  ^             ^         |
                  |             |         |
   tools/sim ---- + ----------- +         |
   client ------- + ----------- + --------+
```

规则：

1. `sim` 只依赖 `content` 的**类型**（`import type`）和自己。`sim` 的函数接收一个 `ContentDb` 参数，不自己加载文件。
2. `content` 不依赖 `sim`、`save`、`client`。
3. `save` 依赖 `sim/types` 和 `content` 的类型。
4. `client` 可依赖其他全部；其他层不得依赖 `client`。
5. `tools/` 依赖 `sim`、`content`、`save`，不依赖 `client`。
6. 文件系统读取（`fs`）只出现在 `tools/` 和测试里；浏览器侧用 Vite 的 JSON 导入。`content/` 目录下的 JSON 由一个薄的 `loadContentFromFs()`（放在 `tools/`）和 `loadContentFromBundle()`（放在 `client/`）分别装入同一个 `ContentDb`。
7. 以上用 ESLint `no-restricted-imports` 按目录写成规则（ADR 0002 已定），违反则 CI 失败。
8. `client/iso/` 不引用 `phaser`、`window`、`document`，只依赖 `sim` 与 `content` 的类型，以便在 Node 里单元测试。

## 2. 核心类型与接口

只写签名。所有时间以 tick 计（20 Hz，1 tick = 50 ms）。`1.0 秒公共冷却 = 20 tick`。

### 2.1 基础类型

```ts
type Tick = number;                  // 非负整数
type EntityId = number;              // 规则层自增整数，存入 GameState.nextEntityId
type ContentId = string;             // 内容文件名，如 "shield-bash"
type Vec2 = { x: number; y: number }; // 单位：格（可带小数）

type ResourceKind = "rage" | "mana" | "focus";
type Slot = "weapon" | "head" | "chest" | "legs" | "trinket";
type Quality = "common" | "fine" | "rare";
```

### 2.2 GameState

纯数据，可 `JSON.stringify`；无函数、类实例、Map、Set（ADR 0003）。数组按 id 升序，保证遍历顺序可复现。

```ts
interface GameState {
  tick: Tick;
  rng: { seed: number; state: number };
  nextEntityId: EntityId;
  mapId: ContentId;
  player: PlayerState;
  monsters: MonsterState[];          // 按 id 升序
  npcs: NpcState[];                  // 位置与对话状态
  groundObjects: GroundObject[];     // 陷阱、掉落物
  quests: QuestLogState;
  world: WorldFlags;                 // 已击杀的唯一怪、已触发的对话标记等
}

interface Combatant {
  id: EntityId;
  pos: Vec2;
  facing: Vec2;
  hp: number;
  maxHp: number;                     // 派生值，每次装备或升级变化时重算
  resource: { kind: ResourceKind; value: number; max: number } | null;
  cast: CastState | null;
  gcdUntil: Tick;
  cooldowns: Record<ContentId, Tick>; // 技能 id -> 可再次使用的 tick
  statuses: StatusInstance[];
  dead: boolean;
}

interface PlayerState extends Combatant {
  classId: ContentId;
  name: string;
  level: number;
  xp: number;
  equipment: Partial<Record<Slot, ItemInstance>>;
  inventory: (ItemInstance | null)[];   // 长度固定 20
  gold: number;
  targetId: EntityId | null;
  inCombatUntil: Tick;                  // 用于"战斗中不存档"和回血规则
}

interface MonsterState extends Combatant {
  defId: ContentId;
  spawnId: string;                      // 对应 Tiled 对象层里的刷新点
  home: Vec2;
  ai: "idle" | "chase" | "fight" | "leash" ;
  threat: ThreatEntry[];                // 按 value 降序维护
  forcedTargetUntil: Tick;              // 嘲讽生效到何时
  forcedTargetId: EntityId | null;
  respawnAt: Tick | null;
}

interface ThreatEntry { sourceId: EntityId; value: number }
interface CastState { skillId: ContentId; targetId: EntityId | null; startedAt: Tick; endsAt: Tick }
interface StatusInstance { defId: ContentId; sourceId: EntityId; appliedAt: Tick; expiresAt: Tick; stacks: number; nextTickAt: Tick | null }
interface ItemInstance { defId: ContentId; quality: Quality }
```

M1 玩家只有一个，但 `Combatant` 与 `PlayerState` 分开定义，M3 多人时 `players` 可以改成数组而不动战斗代码（战斗系统只依赖 `Combatant`）。M1 里的系统通过 `getCombatant(state, id)` 取实体，不直接写 `state.player`。

### 2.3 输入（Command）与输出（SimEvent）

渲染层不直接改状态，只提交指令。规则层返回事件供画面播放特效和提示。事件不进存档。

```ts
type Command =
  | { type: "move"; dir: Vec2 | null }                   // null 表示停止；单位向量
  | { type: "useSkill"; skillId: ContentId; targetId?: EntityId; groundPos?: Vec2 }
  | { type: "selectTarget"; targetId: EntityId | null }
  | { type: "cycleTarget" }                              // Tab：最近的敌人
  | { type: "interact"; targetId: EntityId }             // NPC、拾取、采集点
  | { type: "equip"; inventoryIndex: number }
  | { type: "unequip"; slot: Slot }
  | { type: "sell"; inventoryIndex: number; npcId: EntityId }
  | { type: "acceptQuest" | "turnInQuest"; questId: ContentId; npcId: EntityId }
  | { type: "dialogueChoice"; npcId: EntityId; choiceId: string };

type SimEvent =
  | { type: "damage"; sourceId: EntityId; targetId: EntityId; amount: number; skillId: ContentId | null }
  | { type: "heal"; sourceId: EntityId; targetId: EntityId; amount: number }
  | { type: "castStart" | "castComplete"; entityId: EntityId; skillId: ContentId }
  | { type: "castInterrupted"; entityId: EntityId; skillId: ContentId; reason: "moved" | "interrupted" | "targetLost" }
  | { type: "commandRejected"; reason: RejectReason; skillId?: ContentId }   // 例如冷却中、法力不足
  | { type: "death"; entityId: EntityId }
  | { type: "levelUp"; level: number; unlockedSkills: ContentId[] }
  | { type: "loot"; item: ItemInstance }
  | { type: "questUpdated"; questId: ContentId }
  | { type: "threatChanged"; monsterId: EntityId; topTargetId: EntityId | null }
  | { type: "saveRequested"; reason: "levelUp" | "turnIn" | "loot" | "safeZone" };

type RejectReason = "onGcd" | "onCooldown" | "noResource" | "outOfRange" | "noTarget" | "casting" | "dead" | "invalid";
```

`commandRejected` 是 GDD 验收 3（反馈明确）的数据来源：客户端据此闪烁技能栏或提示。

### 2.4 规则层入口

```ts
declare function createNewGame(content: ContentDb, params: { classId: ContentId; name: string; seed: number }): GameState;

declare function step(
  state: GameState,            // 就地修改并返回同一个对象，见 3.3
  commands: readonly Command[],
  content: ContentDb
): SimEvent[];

declare function canSave(state: GameState): boolean;   // 不在战斗中且玩家存活
```

`step` 每次推进**一个 tick**（50 ms）。时间推进由调用方控制（客户端累加器、模拟脚本）。接口里不出现 `dt` 和 `Date.now()`；这与 ADR 0003 草拟的 `step(state, inputs, dt)` 的差异，见第 10 节的第 4 条。

### 2.5 内容类型（从 Zod 推导，此处列要点）

```ts
type ClassDef = {
  id: ContentId;
  nameKey: string;
  resource: { kind: ResourceKind; max: number; startValue: number; regen: ResourceRegen };
  baseStats: StatBlock;
  perLevel: StatBlock;                // 每级成长
  skills: { skillId: ContentId; unlockLevel: number }[];   // 含 1 级基础攻击
  passive: { skillId: ContentId; unlockLevel: number };
  spriteId: ContentId;                // 只给客户端，规则层不读（ADR 0009）
};

type StatBlock = { maxHp: number; power: number; armor: number; /* 其余字段见 Schema */ };

type SkillDef = {
  id: ContentId;
  nameKey: string;
  iconId: string;
  castTicks: number;                  // 0 = 瞬发
  cooldownTicks: number;
  triggersGcd: boolean;
  cost: { kind: ResourceKind; amount: number } | null;
  gain: { kind: ResourceKind; amount: number } | null;       // 例如潮卫的攻击生成怒意
  range: number;                      // 格；0 = 自身
  target: "enemy" | "self" | "ground";
  movableWhileCasting: boolean;       // 默认 false
  interruptLockoutTicks: number;      // 被打断后的冷却，GDD 规定 40（2 秒），放数据里便于调整
  effects: Effect[];
};

type Effect =
  | { kind: "damage"; school: "physical" | "frost" | "fire"; base: number; powerCoef: number; threatMult?: number }
  | { kind: "heal"; base: number; powerCoef: number }
  | { kind: "applyStatus"; statusId: ContentId; durationTicks: number }
  | { kind: "taunt"; holdTicks: number }                     // GDD：3 秒 = 60 tick
  | { kind: "interrupt" }
  | { kind: "gainResource"; resource: ResourceKind; amount: number }
  | { kind: "blink"; distance: number }
  | { kind: "placeTrap"; trapId: ContentId }
  | { kind: "mitigation"; percent: number; durationTicks: number };   // 盾挡 / 坚守

type MonsterDef = {
  id: ContentId; nameKey: string; tier: "normal" | "elite" | "boss";
  level: number; stats: StatBlock;
  aggroRange: number; leashRange: number;
  skills: { skillId: ContentId; weight: number; minRange?: number }[];
  lootTableId: ContentId; xpReward: number;
  respawnTicks: number;               // boss 为 null：不重生
  spriteId: ContentId;                // 只给客户端，规则层不读；NPC 定义同样有此字段
};

type QuestDef = {
  id: ContentId; line: string; type: "kill" | "collect" | "escort" | "talk";
  giverNpcId: ContentId; turnInNpcId: ContentId;
  requiresLevel: number; requiresQuestIds: ContentId[];
  objectives: Objective[];            // 判别联合，按 type 区分
  rewards: { xp: number; gold: number; itemIds: ContentId[] };
  dialogueKeys: { offer: string; progress: string; complete: string };
};

type MapData = {
  id: ContentId; width: number; height: number;
  collision: Uint8Array | number[];   // 在内存中可用 Uint8Array；转换发生在 tiled.ts，不进 GameState
  playerSpawn: Vec2;
  safeZones: Rect[];
  monsterSpawns: { spawnId: string; monsterId: ContentId; pos: Vec2 }[];
  npcPlacements: { npcId: ContentId; pos: Vec2 }[];
  gatherPoints: { id: string; itemId: ContentId; pos: Vec2 }[];
};
```

### 2.6 表现层数据类型（ADR 0009）

这些类型只给客户端用。`sim` 不 import 它们；规则层的行为不因它们改变。

```ts
type Dir8 = "e" | "se" | "s" | "sw" | "w" | "nw" | "n" | "ne";   // 屏幕方向，n = 屏幕正上
type AnimName = "idle" | "walk" | "cast" | "hit" | "death";

type SpriteDef = {                    // content/sprites/<id>.json
  id: ContentId;
  atlas: string;                      // 图集 key，对应 assets/game/atlas/<atlas>.json
  mirrored: boolean;                  // true：只有 s、se、e、ne、n 五个方向的帧，其余水平翻转
  anchor: { x: number; y: number };   // 脚底点在帧内的归一化位置
  scale: number;
  shadow: { rx: number; ry: number }; // 椭圆阴影半径，像素
  hitArea: { w: number; h: number };  // 点选区域，像素，底边中点在脚底点
  anims: Partial<Record<AnimName, { frames: number; frameRate: number; loop: boolean }>>;
                                      // 职业与怪物五种都必须有；NPC 至少 idle、walk（由 content:check 检查）
  portraitFrame?: string;             // 头像框用的帧名
};
// 帧名约定：`<spriteId>/<anim>/<dir>/<nn>`，nn 从 00 开始，两位数

type ParticlePreset = {               // content/vfx/particles/<id>.json，Phaser 粒子配置的受限子集
  id: ContentId;
  frame: string;
  lifespanMs: [number, number];
  speed: [number, number];
  scale: { start: number; end: number };
  alpha: { start: number; end: number };
  tint?: number[];
  quantity: number;
  blend: "normal" | "add";
  maxAlive: number;
};

type VfxDef = {                       // content/vfx/skills/<skillId>.json，每个技能一份，可以只有 id
  id: ContentId;                      // 等于技能 id
  castLoop?: ContentId;               // 施法条进行中在施法者身上播放的粒子预设
  projectile?: { frame: string; flightMs: number; arcPx: number; trail?: ContentId };   // flightMs ≤ 300
  impact?: { particles: ContentId; flash: boolean };
  groundMark?: { frame: string; durationMs: number };   // 地面技能（如绊索陷阱）
};

type RenderMapData = {                // tiled.ts 从同一份 Tiled 文件产出，只给客户端
  tileW: 64; tileH: 32;
  groundLayers: string[];             // 交给 Phaser TilemapLayer 绘制的图层名
  props: { cell: Vec2; frame: string; layer: "walls" | "props" }[];   // 有高度的格子，逐个转成 Image
  decals: { cell: Vec2; frame: string }[];
};
```

### 2.7 等距工具函数（`client/iso/`）

```ts
declare function project(p: Vec2): { sx: number; sy: number };        // sx = (x − y)·32，sy = (x + y)·16
declare function unproject(s: { sx: number; sy: number }): Vec2;
declare function screenDirToSim(d: { dx: number; dy: number }): Vec2 | null;   // WASD 用；返回单位向量
declare function toDir8(facing: Vec2): Dir8;                         // 先投影到屏幕再按 45° 分区
declare function frameDir(sprite: SpriteDef, dir: Dir8): { dir: Dir8; flipX: boolean };
declare function depthKey(kind: "entity" | "prop", pos: Vec2, id: number): number;
                                      // entity：x + y；prop（格子 i, j）：i + j + 1；同值按 kind 再按 id 稳定排序

interface EntityAnimInput {
  dead: boolean; casting: boolean; moved: boolean;
  lastHitAtMs: number | null; nowMs: number;
}
declare function selectAnim(prev: AnimName, input: EntityAnimInput): AnimName;   // 优先级：death > hit > cast > walk > idle
```

### 2.8 存档接口

```ts
interface SaveStore {
  load(): Promise<SaveFile | null>;           // 异步，M2 云存档才不用改签名
  save(file: SaveFile): Promise<void>;
  clear(): Promise<void>;
}

interface SaveFile {
  schemaVersion: number;
  savedAt: string;                            // ISO 8601
  character: CharacterSave;
  inventory: InventorySave;
  quests: QuestsSave;
  world: WorldSave;
}

declare function toSaveFile(state: GameState, now: Date): SaveFile;
declare function fromSaveFile(file: SaveFile, content: ContentDb, seed: number): GameState;
declare function migrate(raw: unknown): SaveFile;   // 按序执行迁移并校验；失败抛 SaveError
```

## 3. 游戏主循环

### 3.1 客户端循环

```
每个渲染帧（Phaser update(time, delta)）：
  1. 把键鼠事件转成 Command，放进 pending 队列
  2. accumulator += delta（上限 250 ms，防止切回标签页后一次追几十 tick）
  3. while accumulator >= 50 ms:
        events = step(state, drain(pending), content)
        previous = snapshot 用于插值；accumulator -= 50 ms
        把 events 交给 view 层、UI 层、存档调度器
  4. alpha = accumulator / 50；view 层用 previous 与当前状态按 alpha 插值位置并绘制
```

- 失焦时暂停（`visibilitychange` 触发存档并停止累加），GDD 是单机游戏，没有理由让怪在后台打玩家。
- Command 在整个 tick 开始时一次性应用。同一 tick 内的多个 Command 按到达顺序处理。
- 存档调度器订阅 `saveRequested` 事件，检查 `canSave` 后异步写入；`visibilitychange` 为 `hidden` 时也尝试存。战斗中不存（ADR 0003）。如果玩家在战斗中关闭页面，丢失的是最近一次自动存档之后的进度。

### 3.2 `step()` 内部顺序

顺序固定，因为它决定同一 tick 内各事件的先后，数值模拟和游戏必须一致。

1. `commands`：校验并应用指令。校验失败产生 `commandRejected`，不改状态。
2. `movement`：玩家按指令移动；怪物按 AI 移动；碰撞检测。
3. `casting`：对移动中的施法者判定中断；推进施法条；到点则结算技能（进入 4.2）。
4. `ai`：怪物选目标（仇恨）、决定使用技能或普攻。怪物的指令走与玩家相同的 `useSkill` 校验路径，保证冷却规则一致。
5. `status`：持续伤害与状态到期。
6. `resources`：资源恢复与衰减。
7. `deaths`：处理死亡、经验、掉落、任务事件。
8. `spawn`：到期的怪重生。
9. 返回事件列表。

### 3.3 状态更新方式

`step` 就地修改 `state` 并返回事件。理由：每 tick 复制整份状态在 20 Hz 下浪费，而状态本身很小（几十个怪）；就地修改加固定顺序已经足够可测。代价是渲染层的插值需要自己保存上一帧位置。这一条列入第 10 节。

### 3.4 战斗结算流程（一次技能使用）

**4.1 使用请求（`useSkill`）**，任何一步失败都返回 `commandRejected` 并带原因：

1. 施法者存活，且当前没有施法中（`casting`）。
2. 技能已解锁（等级 ≥ `unlockLevel`）。
3. 技能自身冷却已过：`tick >= cooldowns[skillId]`。
4. 如果 `triggersGcd`：`tick >= gcdUntil`。
5. 资源足够（`cost`）。
6. 目标合法且在射程内，视线无阻挡（M1 用格子射线，被碰撞格挡住则 `outOfRange`）。
7. 通过后：
   - `triggersGcd` 则 `gcdUntil = tick + 20`。
   - `castTicks == 0`：立即进入 4.2。
   - 否则设置 `cast`，产生 `castStart`；资源在**施法完成时**扣除（避免被打断时退还的特殊逻辑）。

**4.2 结算（`resolveSkill`）**，一次性、确定性：

1. 再次检查目标仍存活且在射程内；否则施法失败，产生 `castInterrupted(targetLost)`，不扣资源，**不**触发 2 秒打断冷却。
2. 扣除 `cost`，应用 `gain`。
3. 设置 `cooldowns[skillId] = tick + cooldownTicks`。
4. 按 `effects` 顺序逐个解释：
   - `damage`：`raw = base + powerCoef * attacker.power`；按防御方 `armor` 和伤害类型减伤，取整，最低 1；扣血。仇恨增加 `amount * threatMult`（默认 1）。
   - `heal`：加血，不超过 `maxHp`；给在场、正在对付受益者的怪物加仇恨（M1 没有治疗职业，此项只为法力涌流之类以后的自疗留位，M1 可不实现）。
   - `applyStatus`：新增或刷新状态；同一来源同一状态刷新持续时间，不叠层（M1）。
   - `taunt`：对目标怪设置 `forcedTargetId = 施法者`、`forcedTargetUntil = tick + holdTicks`，并把施法者的仇恨值抬到当前最高值以上。
   - `interrupt`：若目标正在施法，取消，产生 `castInterrupted(interrupted)`，并设置被打断技能的冷却为 `tick + interruptLockoutTicks`（GDD：2 秒）。
   - 其余按类型解释。
5. 受伤的怪若不在战斗状态，进入 `fight`，并把攻击者放入仇恨表。
6. 若目标 `hp <= 0`，标记 `dead`，该 tick 的第 7 步统一处理死亡。

**4.3 施法中断规则**（`casting.ts`）：

- 施法者本 tick 位置变化（`move` 指令生效）且技能 `movableWhileCasting == false`：中断，原因 `moved`，并设置该技能 `interruptLockoutTicks` 冷却（GDD：移动或被打断都进入 2 秒冷却）。
- 受到 `interrupt` 效果：同上，原因 `interrupted`。
- 主动取消（再次点技能、按 Esc）：中断，不触发 2 秒冷却。GDD 没规定主动取消，见第 10 节待确认项。

**4.4 仇恨与目标选择**（`threat.ts`）：

- 怪物每个 tick 选目标：若 `tick < forcedTargetUntil` 且 `forcedTargetId` 存活，取之；否则取仇恨表最高者。
- 仇恨来源：伤害（乘 `threatMult`）；潮卫技能的 `threatMult` 取大于 1 的值，由数据决定；嘲讽见上。
- M1 只有一个玩家，仇恨系统在 M1 里只有一个目标，主要用来保证接口和数值测试到位，真正的多目标行为靠单元测试里构造的"第二个战斗者"来验证（见第 8 节）。

**4.5 死亡处理（第 7 步）**：

- 怪物死亡：发放经验（`xpReward`，随玩家与怪物等级差缩放，缩放函数放在 `progression.ts`，参数在 `content/` 里的一个全局表）；掷掉落表（用 `state.rng`）；更新击杀类任务进度；设置 `respawnAt`。
- 玩家死亡：GDD 未规定死亡惩罚。设计里先实现"在最近的安全区复活，满血，无惩罚"，见第 10 节。

## 4. 内容数据

### 4.1 文件结构

沿用 ADR 0004 的目录。补充：

- 每个文件只含一个条目，文件内的 `id` 必须等于文件名（不含扩展名）。
- 每个文件顶层有 `"$schema": "../../schema/<kind>.json"` 之类的可选字段不要求；`pnpm content:schemas` 可由 Zod 导出 JSON Schema，供编辑器提示。M1 不强制。
- 数值常量集中放 `content/balance/global.json`（公共冷却 tick、打断冷却、经验曲线、减伤公式系数、死亡规则、休息阈值），不散落在代码里。公共冷却的 20 tick 在这里，不在代码里。
- 表现层数据（ADR 0009）：`content/sprites/<id>.json`（`SpriteDef`）、`content/vfx/skills/<skillId>.json`（`VfxDef`，每个技能一份）、`content/vfx/particles/<id>.json`（`ParticlePreset`）。字段见 §2.6。它们和规则数据一样用 Zod 校验，但 `sim` 不读取。

示例（技能，仅示意字段，数值不代表平衡结果）：

```json
{
  "id": "frost-bolt",
  "nameKey": "skill.frost-bolt.name",
  "iconId": "icon.frost-bolt",
  "castTicks": 30,
  "cooldownTicks": 0,
  "triggersGcd": true,
  "cost": { "kind": "mana", "amount": 12 },
  "range": 8,
  "target": "enemy",
  "movableWhileCasting": false,
  "interruptLockoutTicks": 40,
  "effects": [
    { "kind": "damage", "school": "frost", "base": 10, "powerCoef": 1.0 }
  ]
}
```

### 4.2 校验

`pnpm content:check`（`tools/` 里的脚本，也在 Vitest 里调用）按顺序做：

1. **Schema 校验**：每个文件用对应 Zod Schema 解析；未知字段报错（`.strict()`）。
2. **文件名与 id 一致**，全局同类 id 不重复。
3. **引用完整性**，列表：
   - 职业 → 技能；技能 → 状态、陷阱；怪物 → 技能、掉落表；掉落表 → 物品；
   - 任务 → NPC、怪物、物品、前置任务；NPC → 任务、商品；
   - 地图刷新点 → 怪物；NPC 位置 → NPC；采集点 → 物品；
   - 所有 `*Key` → `strings/zh-CN.json`；
   - 所有 `iconId` / 精灵 id → 图集清单（`assets/game/atlas.json`）；
   - 职业、怪物、NPC 的 `spriteId` → `content/sprites/`；每个 `SpriteDef` 要求的动画（职业与怪物五种，NPC 至少 `idle`、`walk`）在每个所需方向（`mirrored` 时 5 个，否则 8 个）上都有 `frames` 张帧，帧名在图集里存在；
   - 每个技能都有 `content/vfx/skills/<skillId>.json`；其中的粒子预设 id 和帧名都存在；`projectile.flightMs ≤ 300`；
   - 地图 `walls` 图层的每个非空格在 `collision` 图层上都是不可走格（`props` 图层不满足时只给警告）。
4. **GDD 数量约束**（作为"内容完整度"检查，M1 完成时才开启，开发中以 warning 输出）：3 个职业；每职业 4 个主动加 1 个被动，解锁等级 2、4、6、8；6 种怪（3 普通、2 精英、1 首领）；12 个任务、3 条任务线、四种类型都出现；8 个 NPC；装备 5 个部位、3 个品质。
5. **可达性检查**：每个任务的前置链无环；每个任务的交付 NPC 存在于地图；每个击杀目标在地图上有刷新点；每个收集物品有掉落源或采集点。
6. **数值合理性检查**（警告级）：技能冷却、施法时间为 tick 整数；怪物等级在 1–10；经验曲线单调。

校验通过的内容在构建时打包进 JS。运行时不再校验（ADR 0004）。

### 4.3 地图

`content/maps/lighthouse-bay.json` 是 Tiled 导出文件，地图方向 `isometric`，图块 64×32（ADR 0009）。`tiled.ts` 转换为两份数据：给规则层的 `MapData`（结构不变）和给客户端的 `RenderMapData`（§2.6）。

- 图层 `ground`：平地图块（沙、礁石、木栈道、水面），客户端用 Phaser TilemapLayer 绘制。
- 图层 `decals`：贴在地面上的平面装饰（裂纹、水渍、路标影子），画在地面之上、阴影之下。
- 图层 `walls`、`props`：有高度的图块（墙、礁石柱、箱子、灯柱），图块图像可以高于 32 像素。客户端不把它们当 TilemapLayer 画，而是每格转成一个 Image，与角色一起按深度排序。多格的道具在 Tiled 里拆成 1×1 的格子画。
- 图层 `collision`：瓦片属性 `solid=true` 的格为不可走，是规则层碰撞的唯一来源；游戏里不显示。
- 对象层 `spawns`、`npcs`、`zones`、`gather`：对象的自定义属性里写 id（如 `monsterId`）。Tiled 在 isometric 地图里把对象坐标存成"每格 tileheight × tileheight 像素"的未投影坐标，`tiled.ts` 除以 `tileheight`（32）得到格坐标；单元测试用一个已知位置的对象核对这条换算。
- 转换时做一遍校验：对象必须落在可走格上；出生点和每个 NPC 之间可通行（对格子做一次洪水填充）。

## 5. 存档格式与版本迁移

### 5.1 存什么、不存什么

存：角色（职业、名字、等级、经验、已装备）、背包与金币、任务进度、世界标记（已击杀的首领、已触发的对话、玩家位置与所在安全区）、种子的当前值。

不存：战斗状态（施法、冷却、状态效果、仇恨、怪物的位置和血量）。读档后用内容重建世界：怪物回到刷新点满血，玩家出现在上次存档时所在的安全区（或最近的安全区）。这样存档只在不在战斗时写入，格式也和战斗规则的细节解耦，改战斗规则不会破坏存档。

### 5.2 文件结构（`schemaVersion: 1`）

```json
{
  "schemaVersion": 1,
  "savedAt": "2026-12-05T10:00:00.000Z",
  "character": { "classId": "mist-mage", "name": "…", "level": 4, "xp": 120, "equipment": { "weapon": { "defId": "…", "quality": "common" } } },
  "inventory": { "gold": 35, "slots": [ { "defId": "…", "quality": "fine" }, null, null ] },
  "quests": { "active": [ { "questId": "…", "progress": { "objectiveIndex": 0, "count": 2 } } ], "completed": ["…"] },
  "world": { "mapId": "lighthouse-bay", "pos": { "x": 12.5, "y": 8 }, "flags": ["boss.rust-anchor.defeated"], "rngState": 123456789 }
}
```

- 背包 `slots` 长度恒为 20；`null` 表示空格。
- 物品只存 `defId` 和 `quality`，不存派生属性，读档时由内容重新算。
- 存档里的 id 都是内容 id，不含运行时的 `EntityId`。

### 5.3 存储键与多版本

- localStorage 键保持 `yuanan.save.v1`。键里的 `v1` 表示存储布局版本（一个键放一个 JSON）；文件内容的演进由 `schemaVersion` 管理，两者不同。键名只在改存储布局（例如换成 IndexedDB 或多槽位）时升级。
- 写入时先写入 `yuanan.save.v1.tmp`，再读回校验通过后写 `yuanan.save.v1`，并保留上一份为 `yuanan.save.v1.bak`。localStorage 的单键写入是同步的，不会出现半个文件；使用临时键和备份是防止序列化出错或磁盘配额满时把好档覆盖掉。

### 5.4 迁移

- `migrations/` 下每个文件导出 `{ from: number; to: number; run(raw: unknown): unknown }`。
- `migrate(raw)`：读出 `schemaVersion`，按 `from → to` 逐个执行直到最新版，再用最新 Schema 做 Zod 校验。
- 版本高于当前代码已知的最高版本（用户打开了较旧的构建）：拒绝加载，不覆盖，提示"存档来自更新的版本"。
- 校验失败或 JSON 损坏：不删除，把原文保留为 `yuanan.save.v1.corrupt`，提示用户可导出损坏文件，并允许新开角色。新开角色前要求确认，因为会覆盖主键。
- 存档中引用的内容 id 在当前内容里已不存在（例如策划删了一件装备）：`fromSaveFile` 用"替换为同品质占位物品 / 丢弃并记日志"的规则处理，不崩溃。规则写在 `codec.ts`，有测试。
- 每次改 `SaveFile` 结构：加一个迁移文件、更新最新 Schema、在 `tests/fixtures/saves/` 里加上一份旧版样本，测试"旧样本迁移后 == 期望对象"。

### 5.5 导出与导入

导出的文件内容就是 `SaveFile` 的 JSON（`yuanan-save-<日期>.json`）。导入走与读档相同的 `migrate` 路径。这个格式也是 M2 云端存档的传输格式（ADR 0003）。

## 6. 渲染层与规则层的衔接

画面是 2.5D 等距（ADR 0009）。规则层不变：位置、碰撞、射程仍以格为单位在 `sim` 里计算；渲染层只把格坐标投影到屏幕，并从 `GameState` 与 `SimEvent` 推导出动画和特效。

### 6.1 通用规则

- `view/` 为每个 `EntityId` 维护一个 Phaser 精灵（按 id 做 diff：新增创建，消失销毁）。精灵位置每帧由插值得出的格坐标经 `project()` 算出。精灵上不保存任何游戏状态。
- 血条、施法条、冷却转圈、飘字全部从 `GameState` 和 `SimEvent` 画出。
- 测试构建开关（固定种子、降低怪物血量）通过 `config/` 在构建时注入，正式构建通过 Vite 的 `define` 把它们替换为 `false` 并由 tree-shaking 去除。冒烟测试检查正式产物里不含测试开关字符串。
- 测试构建额外暴露 `window.__yuananTest.renderSnapshot()`，返回 `{ entities: { id, spriteId, anim, dir, depth }[]; liveParticles: number; missingFrames: string[] }`，供冒烟测试断言。正式构建同样去除。

### 6.2 投影、相机与绘制顺序

- 投影：`sx = (x − y) · 32`，`sy = (x + y) · 16`（§2.7）。相机跟随玩家，开启 `roundPixels` 避免图块接缝闪烁。
- 绘制顺序（从下到上）：
  1. `ground` TilemapLayer；
  2. `decals`；
  3. 阴影（每个实体一个椭圆，大小取 `SpriteDef.shadow`）与选中光圈；
  4. 深度排序组：`walls`、`props` 的 Image 与所有实体精灵，深度取 `depthKey()`；
  5. 弹道、粒子、飘字；
  6. UiOverlay 场景（不随相机移动）。
- 深度键：实体取脚底点 `x + y`；墙和道具（格 `i, j`）取 `i + j + 1`；相同时道具在实体之前，再按 id 稳定排序。这条规则在"实体半径小于半格、道具都是 1×1"时成立，所以 Tiled 里多格道具必须拆格（§4.3）。
- 遮挡淡出：玩家脚底点在某个墙或道具之后（深度更小）且两者的屏幕矩形相交时，把该墙或道具的透明度降到 0.5，离开后恢复。

### 6.3 朝向与动画

- 朝向：读 `Combatant.facing`，经 `toDir8()` 换成屏幕 8 方向；`facing` 为零向量时保持上一帧方向。施法中如果 `facing` 没有指向目标，渲染层按 `CastState.targetId` 的位置自行朝向目标，这只影响画面，不写回状态。
- `mirrored` 的精灵用 `frameDir()` 把 sw、w、nw 映射到 se、e、ne 并 `flipX`。
- 动画由 `selectAnim()` 决定，优先级 `death > hit > cast > walk > idle`：
  - `death`：实体 `dead`；播完停在最后一帧，2 秒后淡出；重生时创建新精灵。
  - `hit`：收到以它为目标的 `damage` 事件（弹道到达后，见 6.4），播一次；不打断 `cast` 和 `death`。
  - `cast`：实体有 `CastState` 时循环；瞬发技能在 `castComplete` 时播一次。
  - `walk`：插值位置本帧移动超过 0.01 格。
  - 其余为 `idle`。
- 怪物的普攻与玩家技能走同一条路径（`castStart` / `castComplete` / `damage`），不另设攻击动画；需要时在 M1-08 里给怪物的 `cast` 换成攻击动作的帧。

### 6.4 战斗表现

- 弹道：`damage` 事件的 `skillId` 对应的 `VfxDef` 有 `projectile` 时，从施法者胸口位置飞向目标，用时 `flightMs`（≤ 300 ms），可带抛物线 `arcPx` 和拖尾粒子。规则层已经在结算 tick 扣了血；渲染层为每个实体维护一个"显示血量"，弹道到达时才把伤害数字、闪白、血条下降和 `hit` 动画一起放出。没有弹道的技能立即放出。死亡动画也等最后一发弹道到达后再开始。
- 命中：`impact.particles` 在目标身上发射一次；`impact.flash` 为 true 时 `setTintFill(0xffffff)` 约 80 ms 后 `clearTint()`。
- 施法：施法条进行中在施法者身上播放 `castLoop` 粒子；`castInterrupted` 时立刻停止。
- 浮动伤害数字：在目标头顶生成，800 ms 内上浮约 40 像素并淡出；颜色按伤害类型（物理白、冰霜浅蓝、火焰橙），玩家受到的伤害为红，治疗为绿；同一目标同时最多 6 个，超出时合并成一个数字。
- 选中光圈：`targetId` 对应的实体脚下画椭圆光圈，敌对红、中立黄、友好绿，带缓慢呼吸缩放。
- 粒子预算：同屏存活粒子总数上限 400，每个预设另有 `maxAlive`；超出时不再发射新粒子。

### 6.5 输入

- WASD 按屏幕方向移动：先得到屏幕方向（W 为正上），再用 `screenDirToSim()` 换成规则层的单位向量，提交 `move`。W 对应规则层 `(−1, −1)/√2`，D 对应 `(1, −1)/√2`。规则层的 `move` 指令格式不变。
- 鼠标点选：每个实体精灵按 `SpriteDef.hitArea` 设置可交互区域，多个重叠时取深度最大的（最靠前的）。点地面时用 `unproject()` 得到格坐标，供地面目标技能使用。
- Tab 切换目标由规则层的 `cycleTarget` 处理，不变。
- 技能栏 1–6 号键对应当前已解锁技能的栏位顺序，栏位配置存在客户端的本地设置里（不属于存档 `schemaVersion` 1；M1 先用默认顺序，不做自定义）。

### 6.6 界面布局（UiOverlay 场景）

界面接近经典 MMO 的布局，界面框的美术按 ADR 0009 的来源规则选取，不仿任何具体游戏的界面图形。

| 位置 | 组件 | 数据来源 |
|---|---|---|
| 左上 | 头像框：头像（`portraitFrame`）、名字、等级、血条、资源条（怒意红、法力蓝、专注黄） | `player` |
| 头像框右侧 | 目标框：头像、名字、等级、血条（显示血量）、目标的施法条；无目标时隐藏 | `targetId` 对应的实体 |
| 底部中间 | 动作条 6 格：技能图标（`iconId`）、快捷键文字、冷却转圈（取 `max(gcdUntil, cooldowns[skillId])` 的剩余比例）、资源不足或距离不够时变暗、`commandRejected` 时闪烁 | `cooldowns`、`gcdUntil`、`commandRejected` |
| 动作条上方 | 玩家施法条：技能名、进度；被打断时变红并显示原因 | `cast`、`castInterrupted` |
| 右上 | 小地图：M1 只画空框和区域名，不画内容 | `mapId` |
| 右侧、小地图下方 | 任务追踪 | `quests` |

M1-01 已有的公共冷却转圈、施法条、被打断提示和头像血条迁移到上表的组件里，逻辑不变。

### 6.7 素材管线

规则沿用 ADR 0008（台账、白名单、`assets/source/` 与 `assets/game/`），来源和渲染方式按 ADR 0009。

```
assets/source/<pack>/...            原件（3D 模型、2D 图块、界面框、粒子贴图），台账登记
tools/assets/render/
  camera.json                       正交相机：俯角 30°、水平 45°，像素比例对应 64×32 图块
  render_sprite.py                  Blender 5.2 LTS 无界面脚本：模型 × 动画 × 方向 → 帧 PNG
  render_tiles.py                   场景套件 → 地面与有高度图块 PNG
  jobs/<spriteId>.json              每个精灵的渲染任务：原件路径、动画名映射、帧数、是否翻转、帧尺寸
tools/assets/palette.ts             调色板映射（STYLE.md 的色板）
tools/assets/pack.ts                free-tex-packer-core → assets/game/atlas/<atlas>.{png,json}，并更新 atlas.json 清单
assets/game/                        打包后的图集，台账登记（modified=yes，notes 写原件与 jobs 文件）
```

- 命令：`pnpm assets:render <spriteId>`（调用本机 Blender，路径由环境变量 `BLENDER_BIN` 给出）、`pnpm assets:pack`、`pnpm assets:check`（即 `tools/check-assets`）。CI 只跑 `assets:check` 和 `content:check`，不渲染。
- `jobs/*.json` 里的"动画名映射"把模型自带的动作名（如 `Attack`、`HitReact`）映射到我们的五种动画；模型缺某个动作时，映射到替代动作并在 `notes` 写明。
- `STYLE.md` 写明：色板、描边宽度、灯光方向、图块 64×32、人形角色约 72 像素高、帧格 128×128（打包时裁边）、每个精灵一页 2048×2048 以内、M1 图集总下载量 12 MB 以内。
- 程序生成的占位图形（M1-01 的格子和圆点）在 M1-29 替换后删除，台账同步删除对应行。

## 7. 数值模拟（`tools/sim`）

### 7.1 结构

```ts
interface SimParams {                  // tools/sim/params.json
  runsPerScenario: number;             // >= 200
  seeds: number[];
  monsterDensityPerScreen: number;     // 每屏怪数量，GDD 未给，需要确认
  travelTicksBetweenMobs: number;      // 两只怪之间的平均移动 tick
  restThresholdHpPercent: number;      // 低于它算"需要休息"
  restRegenTicks: number;              // 休息回满需要的 tick（模拟用）
  questXpShare: number;                // 任务经验占总经验的比例
}

interface Bot {
  classId: ContentId;
  decide(state: Readonly<GameState>, content: ContentDb): Command[];   // 优先级列表，无随机
}

interface ScenarioResult {
  classId: ContentId; level: number;
  killTicks: { mean: number; p10: number; p90: number };
  hpLeftAfterNKills: number[];         // 连续击杀 1..N 只后的平均剩余血量百分比
  ticksToLevel: Record<number, number>;
}
```

- 模拟用 `createNewGame`、`step`，与游戏同一份内容数据。机器人只提交 `Command`，不改状态。
- 机器人是"技能优先级列表 + 简单走位规则"。每个职业一个文件，放在 `tools/sim/bots/`。优先级只写合理打法，不做优化搜索。
- 输出 JSON 与文本表格。偏离 GDD §7 目标时退出码非 0。

### 7.2 要验证的 GDD 目标

| GDD 目标（§7） | 模拟场景 | 断言 |
|---|---|---|
| 同级单怪击杀 8–12 秒 | 每职业在 1–10 级各级，打同级普通怪，每格 ≥ 200 次 | 平均击杀时间在 160–240 tick（8–12 秒） |
| 三职业差距不超过 20% | 同上 | `(max − min) / min ≤ 0.20`，按每个等级分别判定 |
| 满血连打 3 只同级怪后需要休息 | 每职业连续打怪，不休息，记录每只后的血量 | 打完第 3 只时 `hp% ≤ restThresholdHpPercent`，且第 2 只后仍高于该阈值 |
| 1→2 级约 3 分钟，9→10 级约 12 分钟 | 用 `xpToNext(level)`、怪物 `xpReward`、击杀时间、`travelTicksBetweenMobs` 和 `restRegenTicks` 估算 | 1→2 为 2.5–3.5 分钟；9→10 为 10–14 分钟（"约"取 ±17% 的容差，需确认） |
| GDD §10-4：1 到 10 级共 60–90 分钟，且没有必须重复刷同一种怪超过 5 分钟的地方 | 累加各级 `ticksToLevel`；检查每一级在"只靠刷怪"时对同一种怪的需求时长 | 总和 60–90 分钟；单种怪累计需求不超过 5 分钟（任务经验被计入） |

两处说明：

- "需要休息"在 GDD 里没有量化。设计里定义为"血量低于 `restThresholdHpPercent`（初始假设 30%）"，该值放入 `balance/global.json`，由 tech lead 或制作人确认。
- 升级时间依赖怪物密度和移动速度，GDD 没给，来自 `params.json`。因此"升级时间"这一项验证的是内容数据与我们假设的一致性，不是玩家实际体验；真实时长靠制作人试玩确认（验收 4）。

### 7.3 不用模拟验证的

GDD §10 的验收 2（"打得爽"）、3（视觉反馈）、6（锈锚战体验）需要人试玩。模拟只检查它们的数据基础：例如锈锚战里潮卫的受击分布是否合理（模拟里让"一个潮卫加一个输出职业"打首领，检查首领是否一直打坦克而不是输出）。

## 8. 测试计划

按 ADR 0006 的三层。下面写每个模块测什么。规则层测试全部用固定种子，不碰浏览器。

| 模块 | 测什么 | 层 |
|---|---|---|
| `rng` | 同种子同序列；序列在 Node 与浏览器一致（用固定期望值） | 单元 |
| `commands` / `casting` | 公共冷却 20 tick 内第二个技能被拒（`onGcd`）；不触发公共冷却的技能不受限；技能自身冷却；资源不足；射程；移动打断；被打断后 40 tick 冷却；主动取消不触发冷却；目标死亡时施法失败且不扣资源；同一 tick 多个 Command 的顺序 | 单元 |
| `effects` | 每种效果各一个用例：伤害减伤取整与最低 1、治疗不超上限、状态刷新不叠层、嘲讽、打断、闪现不穿墙、陷阱触发 | 单元 |
| `threat` | 仇恨表排序；嘲讽 60 tick 内强制目标，到期恢复按仇恨选目标；构造两名战斗者的场景（M3 的前置） | 单元 |
| `ai` | 仇恨半径触发；追击超出 `leashRange` 后回归并回血；死亡后在 `respawnTicks` 重生 | 单元 |
| `resources` | 怒意获得、法力与专注恢复、不超上限 | 单元 |
| `progression` | 经验曲线、升级、在 2、4、6、8 级解锁技能、满级不再涨经验、等级差经验缩放 | 单元 |
| `loot` | 掉落表按种子可复现；背包 20 格满时的拒绝与提示；出售给商人 | 单元 |
| `quests` | 四种任务类型的状态机（击杀、收集、护送、对话）；前置任务；重复交付拒绝；背包满时的奖励处理；任务线推进 | 单元 |
| `step`（整体） | 同种子同指令序列跑 1000 tick，两次结果逐字节相等（`JSON.stringify` 比较）；`GameState` 可往返序列化 | 单元 |
| `content` | Schema 通过；故意写坏的 fixture（悬空 id、重复 id、缺字段、未知字段）必须报错；`content:check` 对真实内容通过 | 单元 |
| `tiled` | 转换 `lighthouse-bay.json`；出生点可达所有 NPC；对象落在可走格 | 单元 |
| `save` | 往返（`fromSaveFile(toSaveFile(s))` 与原状态在存档字段上相等）；每个迁移函数用旧样本测试；高版本拒绝；损坏文件被保留；内容 id 缺失的容错；导出再导入等价 | 单元 |
| `SaveStore` | `LocalStorageSaveStore` 用内存版 `Storage` 替身：临时键、备份键、配额满时不覆盖旧档 | 单元 |
| `tools/sim` | 3.1 的各项断言；机器人对同一种子结果可复现 | 模拟（CI 独立步骤） |
| `check-assets` | 台账缺行、多行、白名单外授权会失败；图集总大小超过预算时给警告 | 单元 |
| `client/iso` | `unproject(project(p)) ≈ p`；WASD 四个键和斜向组合换算出的规则层方向；`toDir8` 在 8 个分区边界上的取值；`frameDir` 的翻转映射；`depthKey` 的典型位置关系（实体在墙前、墙后、左右相邻，同值时的稳定顺序） | 单元 |
| `client/iso` 动画 | `selectAnim` 的优先级：死亡不被受击打断、受击不打断施法、停止移动回到待机 | 单元 |
| `content`（表现层） | 缺精灵、缺某方向某动画的帧、技能缺 `VfxDef`、粒子预设悬空、`flightMs > 300`、墙格没有碰撞格，各有一个必须报错的 fixture | 单元 |
| `tiled`（等距） | 已知位置的对象换算成正确的格坐标；`walls`、`props` 图层转成 `RenderMapData.props` | 单元 |
| 客户端 | 页面无控制台错误；创建角色；击杀第一只怪；刷新后存档仍在；正式产物不含测试开关 | Playwright 冒烟 |
| 客户端画面 | 待机、施法中、击杀后三个时刻各截一张图，作为 CI 产物保存供人看（不做基准对比）；截图画面非空（像素方差超过阈值）；`renderSnapshot()` 显示施法时玩家动画为 `cast`、击杀后怪物动画为 `death`，`missingFrames` 为空 | Playwright 冒烟 |

约定：

- `tests/fixtures/` 里放一份最小内容集（1 个职业、2 个技能、1 只怪），单元测试用它，不依赖真实内容的数值，避免调数值时测试大面积失败。数值断言只在 `tools/sim` 里。
- 规则层覆盖率目标不设数字门槛；以"上表每一行都有测试"为完成标准。

## 9. 第一个垂直切片："一个职业打一只怪"

### 9.1 目的

在铺内容之前验证 GDD §12 里排第一的风险：战斗手感。同时把规则层、内容管线、渲染层、存档、测试、CI、预览环境全部走通一遍。

### 9.2 范围

**包含**

- 职业：**雾术师**（选它是因为它同时覆盖施法条、移动打断和法力三个机制；潮卫的仇恨机制要有多目标才有意义，放到下一个切片）。固定 4 级的角色，不做创建界面。
- 技能：1 级基础攻击（带施法条）、霜矢（2 级）、火种（4 级，持续伤害）。
- 一只普通怪（"潮裔爬行者"，名字待内容确认），有一个近战普攻和一个可被打断的施法技能。
- 一张小地图（约 1 屏，一个出生点、一个刷新点，Tiled 制作），无 NPC，无任务，无背包。
- 规则层：`step` 的第 1–8 步里与上述内容相关的部分；`rng`；`commands`、`casting`、`effects`（damage、applyStatus）、`ai`、`resources`、`status`、`deaths`（只发经验）。
- 内容：Schema 全部类型的定义可以只先写职业、技能、怪物、地图和字符串；其余 Schema 在后续切片补。`content:check` 的引用完整性针对这些类型。
- 客户端：加载进度条、一个场景、WASD 移动、鼠标点选与 Tab 目标、技能栏（1–3 号键）、公共冷却转圈、施法条、被打断提示、头像血条、怪物血条、飘字。
- 存档：只存角色等级与经验（`schemaVersion: 1` 的子集），验证存、读、迁移的管线。
- 测试：第 8 节里与以上模块对应的行；`tools/sim` 仅对雾术师打一只同级怪，断言击杀时间在 8–12 秒；Playwright 冒烟 3 条（加载、击杀怪、刷新后等级仍在）。
- CI 全链路（ADR 0006 的顺序）和 Cloudflare Pages 预览。

**不包含**

- 潮卫、潮猎；仇恨与嘲讽的多目标行为；装备、背包、掉落、商人；任务、NPC、对话；多只怪与重生以外的刷新逻辑；音频；致谢界面与素材台账之外的素材处理（用程序生成的占位图形，台账登记）。

### 9.3 完成标准

1. 在预览地址上可以：移动、选中怪、用三个技能打死它、看到公共冷却和施法条、移动时施法被打断并有提示、怪的施法能被（任何形式的）打断机制中断或至少被观察到。
2. 单元测试覆盖 3.4 的 4.1–4.3 每个分支。
3. `tools/sim` 对雾术师 4 级打同级怪：平均击杀 8–12 秒（200 次以上）。
4. 刷新页面后等级和经验仍在；人为改坏存档后得到明确提示，不白屏。
5. 制作人试玩后给出手感反馈：基本的"公共冷却—施法—移动"节奏是否成立。这条不通过就先调这条，再铺内容。

### 9.4 2.5D 等距改造（M1-29）

制作人试玩 M1-01 后认为画面太简单，要求 2.5D（ADR 0009）。M1-29 在 M1-01 的同一个战斗切片上完成改造，再铺其他内容：

- 范围：切片地图改成 isometric Tiled 地图（加墙和障碍）；`client/iso/` 全部函数；§6.2–6.6 的绘制顺序、深度排序、遮挡淡出、朝向与五种动画、弹道与命中粒子、伤害数字、闪白、选中光圈、阴影、新界面布局；雾术师和切片怪物的精灵（经 §6.7 管线渲染）；三个技能的 `VfxDef`；`sprites`、`vfx` 的 Schema 与 `content:check`；§8 新增的测试行。
- 不改：`src/sim/` 的任何文件；存档格式；`tools/sim`。
- 完成后，M1-07（地图）、M1-08（怪物）、M1-13（背包界面）、M1-14（NPC）、M1-21（动作条）、M1-26（美术统一）都按 2.5D 的格式和管线做。

## 10. 最没把握的设计决定

1. **规则层要不要包含位置和碰撞，以及怎么表示。**
   现在的设计：规则层包含位置、格子碰撞和射程判定，因为"移动打断施法""后跃""雾隐闪现""走位射击""怪物追击与回归"都依赖位置，把它放在渲染层会让数值模拟失真。代价：规则层要写自己的寻路和碰撞，工作量比"只算数字"大。
   不确定的点：寻路用最简单的贪心直线 + 绕障碍的格子 A*，还是只要直线加简单的"沿墙滑行"。M1 地图小，先用后者；如果怪物卡墙的情况在试玩中频繁出现，要换成 A*，改动局限在 `movement.ts`。

2. **`step` 单 tick 就地修改的接口，与 ADR 0003 里 `step(state, inputs, dt)` 的差异。**
   ADR 0003 草拟了带 `dt` 的签名；本设计去掉 `dt`，固定每次一个 tick，原因是 ADR 0001 已规定固定 20 Hz，可变 `dt` 会让模拟和游戏产生分叉。若 tech lead 更希望保持不可变（每次返回新状态）以方便做回放或 M3 的回滚，那需要重写 `systems/` 的写法；越晚改越贵。建议在写代码前定下来。

3. **存档只在安全区、战斗外写入，战斗状态不存。**
   这简化了格式，也避免了战斗规则变化时存档不兼容。代价：玩家在野外打到一半关页面，会回到上一次存档点（升级、交任务、拾取装备、进入安全区）。GDD 验收 5 只要求"角色、背包、任务进度都在"，没有要求位置精确还原，但玩家可能觉得丢了进度（比如打了 5 分钟没升级、没拾取）。需要制作人确认能接受，或者把"每 N 分钟脱战时存档"加进触发条件（这是一个很小的改动，但属于对 ADR 0003 触发条件的补充）。

4. **效果清单的表达力是否够 12 个技能和首领「锈锚」。**
   清单（damage、heal、applyStatus、taunt、interrupt、gainResource、blink、placeTrap、mitigation）按 GDD §6 的 12 个技能列出，但首领的机制（阶段切换、召唤小怪、地面范围攻击）GDD 没写。如果「锈锚」需要阶段或召唤，需要加 `summon`、`areaDamage`、阶段触发器，这影响 Schema 和规则层。建议在垂直切片之后、做首领之前，由制作人确认「锈锚」的机制清单。

5. **数值模拟的机器人能不能代表"合理打法"，以及 GDD 数值目标的容差。**
   机器人用优先级列表，不会走位、不会躲技能，所得击杀时间会偏悲观或偏乐观，视职业而定（潮猎的走位射击收益在机器人里为零）。如果三职业"≤ 20% 差距"只在机器人下成立而试玩时差距很大，这个断言就在误导。缓解：把这条断言当作"数据健康度检查"，验收仍以试玩为准；给机器人增加一个"理想走位"版本和一个"粗心"版本，分别给出区间。是否需要这个区间，还没有把握。

6. **深度排序用"x + y 加 1×1 拆格"的简单规则是否够用。**
   这条规则在实体半径小于半格、道具都是 1×1 时正确，代价是 Tiled 里大道具（船、灯塔底座）要拆格画，拆错会出现角色"穿进"道具的画面。如果灯塔湾需要大量跨格的大物件，要改成按包围盒做拓扑排序，改动局限在 `client/iso/depthKey` 和 `view/` 的排序组。遮挡淡出（0.5 透明度）也可能不如描边轮廓好看，要看试玩。

7. **弹道飞行期间血条晚于规则层至多 300 ms。**
   为了不改规则层，弹道只是表现，规则层在结算 tick 已扣血。渲染层用"显示血量"把数字、闪白、血条一起推迟到弹道到达。风险是怪物在弹道飞行中已被判定死亡、或玩家在这 300 ms 内看到的血量与实际不同。如果试玩觉得别扭，有两条路：缩短 `flightMs`，或在规则层加"弹道飞行时间"让伤害晚几个 tick 结算；后者会改变数值模拟的击杀时间，需要单独的 ADR。

8. **Blender 离线渲染管线的成本和风格效果。**
   离线渲染要锁定 Blender 版本、维护渲染脚本，并依赖开发机渲染；CC0 模型不一定都有施法动作，替代动作或动画重定向的工作量现在估不准。精灵帧多，图集显存估计 100 MB 以上，首次加载更长。M1-29 只做雾术师和一只怪，完成后应先核对实际图集大小和渲染耗时，再决定其余角色是否全部走 8 方向。

## 11. GDD 未规定、设计里做了假设的事项

以下不是在发明产品范围，而是为了让规则层能写出来而取的默认值，每一条都放在数据里，可以不改代码就调整。

| 事项 | GDD 现状 | 本文假设 | 影响 |
|---|---|---|---|
| 1 级的技能 | §6 说 4 个主动技能在 2、4、6、8 级解锁，没说 1 级有什么 | 每个职业有一个 1 级基础攻击，不计入"4 个主动" | 若无基础攻击，1 级无法打怪，GDD 验收 1 无法满足 |
| 玩家死亡 | 未提 | 在最近安全区复活，满血，无惩罚 | 影响 §7 的"需要休息"含义和难度 |
| "需要休息" | 未量化 | 血量低于 30% | 影响数值模拟断言 |
| 暴击、闪避、命中 | 未提 | M1 不做，伤害确定（仅由公式决定） | 减少模拟方差，也减少"手感"变化来源 |
| 怪物是否能打断玩家 | §7 只写"被打断" | 怪物技能可带 `interrupt` 效果；玩家的打断技能没有列在 §6 的 12 个技能里，M1 不为玩家提供 | 玩家如何打断怪物的施法需要制作人确认，否则怪物的"可被打断施法"在 M1 无人能用 |
| 主动取消施法 | 未提 | 允许，不触发 2 秒冷却 | 手感细节 |
| 怪物等级与经验缩放 | 未提 | 等级差越大经验越低，函数放数据里 | 影响"没有必须重复刷同一种怪"的验收 |
| 目标浏览器 | 只写"桌面浏览器" | 同 ADR 0001：Chrome、Edge、Firefox 最近两个版本 | 影响冒烟测试范围 |

## 12. 实施顺序建议

1. 项目初始化：pnpm、TS、Vite、ESLint 边界规则、三份 tsconfig、CI 骨架、Cloudflare Pages 预览。
2. 规则层核心（`types`、`rng`、`step`、`commands`、`casting`）和最小内容集 fixture，先有测试。
3. 内容 Schema 与 `content:check`（职业、技能、怪物、地图）。
4. 垂直切片的其余部分（第 9 节）。
5. 制作人试玩，决定是否进入铺内容阶段。通过后按职业、任务、物品、首领的顺序拆 issue，每个 issue 对应 GDD 的一条。
6. 2.5D 等距改造（M1-29，§9.4）。它排在其他铺内容的工作项之前；地图、怪物、NPC、界面和美术统一相关的工作项等它完成后按 2.5D 做。

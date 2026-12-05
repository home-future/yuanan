# 远岸 · 程序设计（M1）

> 状态：待 tech lead 审批。依据 [GDD](gdd.md) 和 [ADR 0001–0008](adr/README.md)。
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
    schema/                 每类内容一个 Zod Schema（classes、skills、monsters、quests、npcs、items、loot、maps、strings）
    ContentDb.ts            校验后的内存内容库（只读）与按 id 查询
    validate.ts             Schema 校验 + 引用完整性检查
    tiled.ts                Tiled JSON 转换成 MapData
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
    view/                   状态到画面的同步（精灵、血条、施法条、飘字）
    input/                  键鼠到 Command 的映射、键位配置
    ui/                     技能栏、头像血条、任务追踪、背包、致谢
    audio/
    config/                 构建开关（测试开关只在测试构建出现）
content/                    数据文件，结构见 ADR 0004
assets/                     素材、LICENSES.csv、STYLE.md（ADR 0008）
tools/
  sim/                      无界面数值模拟（run.ts、bots/、params.json、report.ts）
  check-assets/
  assets/                   调色板映射、图集打包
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

### 2.6 存档接口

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
   - 所有 `iconId` / 精灵 id → 图集清单（`assets/game/atlas.json`）。
4. **GDD 数量约束**（作为"内容完整度"检查，M1 完成时才开启，开发中以 warning 输出）：3 个职业；每职业 4 个主动加 1 个被动，解锁等级 2、4、6、8；6 种怪（3 普通、2 精英、1 首领）；12 个任务、3 条任务线、四种类型都出现；8 个 NPC；装备 5 个部位、3 个品质。
5. **可达性检查**：每个任务的前置链无环；每个任务的交付 NPC 存在于地图；每个击杀目标在地图上有刷新点；每个收集物品有掉落源或采集点。
6. **数值合理性检查**（警告级）：技能冷却、施法时间为 tick 整数；怪物等级在 1–10；经验曲线单调。

校验通过的内容在构建时打包进 JS。运行时不再校验（ADR 0004）。

### 4.3 地图

`content/maps/lighthouse-bay.json` 是 Tiled 导出文件。`tiled.ts` 转换为 `MapData`：

- 图层 `ground`、`decor`：只给客户端用。
- 图层 `collision`：瓦片属性 `solid=true` 的格为不可走。
- 对象层 `spawns`、`npcs`、`zones`、`gather`：对象的自定义属性里写 id（如 `monsterId`）。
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

- `view/` 为每个 `EntityId` 维护一个 Phaser 精灵（按 id 做 diff：新增创建，消失销毁）。精灵位置每帧由插值得出。精灵上不保存任何游戏状态。
- 血条、施法条、冷却转圈、飘字全部从 `GameState` 和 `SimEvent` 画出。
- UI 的技能栏读取 `cooldowns` 与 `gcdUntil` 计算剩余比例。
- 输入层把键位映射到 Command；技能栏 1–6 号键对应当前已解锁技能的栏位顺序，栏位配置存在客户端的本地设置里（不属于存档 `schemaVersion` 1；M1 先用默认顺序，不做自定义）。
- 测试构建开关（固定种子、降低怪物血量）通过 `config/` 在构建时注入，正式构建通过 Vite 的 `define` 把它们替换为 `false` 并由 tree-shaking 去除。冒烟测试检查正式产物里不含测试开关字符串。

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
| `check-assets` | 台账缺行、多行、白名单外授权会失败 | 单元 |
| 客户端 | 页面无控制台错误；创建角色；击杀第一只怪；刷新后存档仍在；正式产物不含测试开关 | Playwright 冒烟 |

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

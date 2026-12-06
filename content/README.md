# 内容数据

每个条目一个 JSON 文件，文件名（不含扩展名）就是 `id`。Schema 在 `src/content/schema/`，用 `pnpm content:check` 校验。

`pnpm content:check` 的内容完整度检查（程序设计 §4.2 第 4 条，M1-27 起是错误，CI 不过）要求 GDD 的 M1 数量：3 个职业；每职业 1 级基础攻击之外有 4 个主动技能，分别在 2、4、6、8 级解锁，另有 1 个被动；6 种怪（3 普通、2 精英、1 首领）；12 个任务、3 条任务线、击杀 / 收集 / 护送 / 对话四种类型都出现；8 个 NPC；装备 5 个部位 × 3 个品质。删减内容前先确认 GDD 已改。

JSON 不能写注释，字段含义看 Schema。

- `maps/`：Tiled 导出的 isometric 地图（64×32 图块，图层约定见 `src/content/tiled.ts` 和程序设计 §4.3）。`lighthouse-bay` 是游戏里的灯塔湾；`landing-beach` 是一屏的切片地图，留给单元测试和数值模拟。
- `monsters/`：怪物。`tier` 为 normal / elite / boss；`lootTableId` 指向 `loot/` 里的掉落表。`pnpm content:check` 要求至少 3 种普通怪、2 种精英怪，非首领都有刷新点；首领的 `respawnTicks` 写 `null`（不重生，死后写入世界标记 `boss.<id>.defeated`），非首领必须写重生时间；精英怪的 maxHp 和 power 高于同级及以下的普通怪并至少有一个读条技能。
- `loot/`：掉落表。每次击杀以 `dropChance` 的概率掉一件，按 `weight` 从 `entries` 里抽（物品 + 品质）；掷骰与背包在 M1-12 实现。
- `items/`：装备。每件写部位（`slot`）、图标（`iconId`）和各品质的属性加成（`qualities`）；品质越高属性越高，5 个部位 × 3 个品质都要有装备（`pnpm content:check` 检查）。采集物（`driftwood`、`sea-kelp`，收集任务用）也写成只有普通品质的饰品，因为物品定义只有装备一种。
- `npcs/`：NPC（M1-14）。名字、头衔和对话文字都写成 `strings/zh-CN.json` 的键；`dialogue` 是对话节点列表，第一个是开场白，每个选项写 `next`（转到另一个节点）或 `opensShop: true`（打开出售界面，只有 `vendor: true` 的商人可以用），都不写就是结束对话。位置在地图的 `npcs` 对象层；`pnpm content:check` 要求正好 8 个 NPC、都在地图上有位置，商人的对话里必须有出售选项。精灵 `npc-<id>` 由 `pnpm assets:render` 生成，只有 idle、walk。
- `quests/<任务线>/`：任务（M1-15）。`type` 为 `kill`、`collect`、`escort` 或 `talk`（护送目标写 `npcId`、`destination` 格坐标、到达半径 `radius` 和护送对象血量 `maxHp`；对话目标写 `npcId` 和该 NPC 的对话选项 `choiceId`，两者都没有 `count`），`objectives` 的每个目标的 `kind` 要与 `type` 一致，按顺序完成；`giverNpcId` / `turnInNpcId` 指向 `npcs/`，`requiresLevel` 与 `requiresQuestIds`（必须已交付）决定能否接取；`rewards` 写经验、金币和物品 id（按物品最低品质发放，每件占一格背包，背包放不下时拒绝交付）。收集目标在交付时从背包收走对应件数。`nameKey` 和 `dialogueKeys` 都是 `strings/zh-CN.json` 的键。地图 `gather` 图层的采集点 interact 一次给一件物品，`balance/global.json` 的 `gatherRespawnTicks` 后才能再采。`pnpm content:check` 的可达性检查（M1-17）要求：前置链无环；发布、交付和对话目标的 NPC 在地图上；击杀目标有刷新点；收集物品在地图上某个怪的掉落表里或有采集点。`quests/lighthouse/` 是任务线一「灯塔修复」（镇门守卫 → 灯塔守望者 → 铁匠），第一个任务 `gate-crawlers` 兼作新手引导。`quests/tide-kin/` 是任务线二「潮裔调查」（潮洞斥候 → 镇门守卫 → 潮洞斥候）：护送斥候回镇 → 打藤壶巨蟹 → 打潮雾祭司 → 打首领锈锚（`anchor-depths`，9 级且前一个任务交付后才能接）。`quests/fishing-village/` 是任务线三「渔村委托」（港务长 → 药师 → 旅店老板娘），偏收集与对话：替港务长去灯塔问话 → 捡两块浮木（`driftwood`）→ 替药师采两把礁缝海藻（`sea-kelp`）→ 把药膏送给温婶。
- `traps/`：陷阱（`placeTrap` 效果引用），敌人进入触发范围时结算一次。
- `sprites/`：精灵定义（ADR 0009），由 `pnpm assets:render` 与图集一起生成。
- `vfx/skills/`：每个技能一份特效定义；`vfx/particles/`：粒子预设。

# 内容数据

每个条目一个 JSON 文件，文件名（不含扩展名）就是 `id`。Schema 在 `src/content/schema/`，用 `pnpm content:check` 校验。

JSON 不能写注释，字段含义看 Schema。

- `maps/`：Tiled 导出的 isometric 地图（64×32 图块，图层约定见 `src/content/tiled.ts` 和程序设计 §4.3）。`lighthouse-bay` 是游戏里的灯塔湾；`landing-beach` 是一屏的切片地图，留给单元测试和数值模拟。
- `monsters/`：怪物。骨架里只有一只训练木桩。
- `items/`：装备。每件写部位（`slot`）、图标（`iconId`）和各品质的属性加成（`qualities`）；品质越高属性越高，5 个部位 × 3 个品质都要有装备（`pnpm content:check` 检查）。
- `traps/`：陷阱（`placeTrap` 效果引用），敌人进入触发范围时结算一次。
- `sprites/`：精灵定义（ADR 0009），由 `pnpm assets:render` 与图集一起生成。
- `vfx/skills/`：每个技能一份特效定义；`vfx/particles/`：粒子预设。

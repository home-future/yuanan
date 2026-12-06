# 内容数据

每个条目一个 JSON 文件，文件名（不含扩展名）就是 `id`。Schema 在 `src/content/schema/`，用 `pnpm content:check` 校验。

JSON 不能写注释，字段含义看 Schema。

- `maps/`：地图。骨架阶段用字符行（`#` 不可走，`.` 可走），正式地图按 ADR 0004 改用 Tiled 导出。
- `monsters/`：怪物。骨架里只有一只训练木桩。
- `items/`：装备。每件写部位（`slot`）、图标（`iconId`）和各品质的属性加成（`qualities`）；品质越高属性越高，5 个部位 × 3 个品质都要有装备（`pnpm content:check` 检查）。
- `traps/`：陷阱（`placeTrap` 效果引用），敌人进入触发范围时结算一次。
- `sprites/`：精灵定义（ADR 0009），由 `pnpm assets:render` 与图集一起生成。
- `vfx/skills/`：每个技能一份特效定义；`vfx/particles/`：粒子预设。

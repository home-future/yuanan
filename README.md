# 远岸 Yuanan

一款魔兽风格的原创网页 RPG：职业、技能栏、打怪升级、任务、副本。世界观、名字和美术素材全部原创，不使用任何暴雪的知识产权。

这个仓库由 Crew Factory 驱动：需求、设计和代码由 agent 起草，人在审批门做决定。立项从 [docs/brief.md](docs/brief.md) 开始。

## 现状

M1 垂直切片：一张约一屏的小地图上，4 级雾术师打一只潮裔爬行者（普通怪）。可以走动、点选或 Tab 选中怪、用 1–3 号键放三个技能，界面上有公共冷却转圈、施法条、被打断提示、头像与怪物血条和飘字。施法中移动会打断施法，该技能进入 2 秒冷却。等级和经验自动存进浏览器的 localStorage，刷新后仍在；存档损坏或来自更新的版本时页面会给出提示。任务、背包、创建角色、音频还没有实现，设计见 [docs/program-design.md](docs/program-design.md) 和 [docs/adr/](docs/adr/README.md)。

操作：WASD 或方向键移动，鼠标点怪或 Tab 选中，1–3 号键放技能，Esc 取消施法。

## 环境

- Node.js 22（见 `.nvmrc`）
- pnpm 10（`package.json` 的 `packageManager` 字段锁定为 10.34.9；装了 corepack 的话会自动用对的版本）

## 安装

```sh
pnpm install
```

## 运行

```sh
pnpm dev
```

打开终端里显示的地址（默认 http://localhost:5173），操作见上面的"现状"。

## 测试与检查

| 命令                 | 作用                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `pnpm typecheck`     | 三份 tsconfig（客户端、规则层与工具、测试）各跑一遍 `tsc`                                                         |
| `pnpm lint`          | ESLint（含规则层边界）和 Prettier 检查；`pnpm format` 自动格式化                                                  |
| `pnpm content:check` | 校验 `content/` 下全部数据（Schema、文件名与 id、引用完整性）                                                     |
| `pnpm test`          | Vitest 单元测试（规则层、存档、内容校验、界面数据、固定步长循环、数值模拟工具）                                   |
| `pnpm sim`           | 无界面数值模拟：4 级雾术师打同级怪 200 次，平均击杀时间不在 8–12 秒时退出码非 0                                   |
| `pnpm build`         | 类型检查并构建到 `dist/`                                                                                          |
| `pnpm test:smoke`    | Playwright 浏览器冒烟测试：加载无控制台错误、角色能走动、选中并打死怪、刷新后等级和经验仍在、正式产物不含测试开关 |

冒烟测试会先用 `--mode smoke` 构建带测试开关的 `dist-smoke/` 并启动预览服务；它还会检查 `dist/`，所以要先运行 `pnpm build`。

第一次跑冒烟测试需要安装浏览器：

```sh
pnpm exec playwright install --with-deps chromium
```

本机已有 Google Chrome、不想下载 Chromium 时，用环境变量指定：

```sh
PW_CHANNEL=chrome pnpm test:smoke
```

## 目录

```
src/sim/       规则层：纯 TS，不引用 Phaser 或 DOM
src/content/   内容 Schema（Zod）与校验
src/client/    Phaser 场景、固定步长循环、输入
content/       数据文件（JSON）
tools/         命令行脚本：内容校验、数值模拟
tests/         unit/ 单元测试，smoke/ 浏览器冒烟，fixtures/ 最小内容集
docs/          GDD、ADR、程序设计
```

## 预览环境

按 ADR 0007 用 Cloudflare Pages 的 Git 集成部署，仓库里不需要部署工作流：在 Cloudflare 控制台把本仓库连到一个 Pages 项目，构建命令填 `pnpm install --frozen-lockfile && pnpm build`，输出目录 `dist`，环境变量 `NODE_VERSION=22`。之后每个 PR 会在检查里出现一个预览地址，`main` 部署到固定站点。`public/_headers` 让 `index.html` 不被缓存，带哈希的资源长期缓存。

存档在各自浏览器的 localStorage 里，不同预览地址之间不互通；试玩时请一直用同一个地址。

## CI

`.github/workflows/ci.yml` 在 pull request 和 main 上依次运行：安装（`--frozen-lockfile`）、类型检查、lint、内容校验、单元测试、数值模拟、构建、浏览器冒烟测试。

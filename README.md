# 远岸 Yuanan

一款魔兽风格的原创网页 RPG：职业、技能栏、打怪升级、任务、副本。世界观、名字和美术素材全部原创，不使用任何暴雪的知识产权。

这个仓库由 Crew Factory 驱动：需求、设计和代码由 agent 起草，人在审批门做决定。立项从 [docs/brief.md](docs/brief.md) 开始。

## 现状

项目骨架：浏览器里有一张地图，一个可以用键盘走动的角色，旁边有一只训练木桩。战斗、任务、存档等还没有实现，设计见 [docs/program-design.md](docs/program-design.md) 和 [docs/adr/](docs/adr/README.md)。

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

打开终端里显示的地址（默认 http://localhost:5173）。用 WASD 或方向键移动角色。

## 测试与检查

| 命令                 | 作用                                                                          |
| -------------------- | ----------------------------------------------------------------------------- |
| `pnpm typecheck`     | 三份 tsconfig（客户端、规则层与工具、测试）各跑一遍 `tsc`                     |
| `pnpm lint`          | ESLint（含规则层边界）和 Prettier 检查；`pnpm format` 自动格式化              |
| `pnpm content:check` | 校验 `content/` 下全部数据（Schema、文件名与 id、引用完整性）                 |
| `pnpm test`          | Vitest 单元测试（规则层、内容校验、固定步长循环）                             |
| `pnpm sim`           | 无界面数值模拟入口（骨架里只演示角色移动，战斗数值断言以后加在这里）          |
| `pnpm build`         | 类型检查并构建到 `dist/`                                                      |
| `pnpm test:smoke`    | Playwright 浏览器冒烟测试：页面无控制台错误、角色能走动、正式产物不含测试开关 |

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

## CI

`.github/workflows/ci.yml` 在 pull request 和 main 上依次运行：安装（`--frozen-lockfile`）、类型检查、lint、内容校验、单元测试、数值模拟、构建、浏览器冒烟测试。

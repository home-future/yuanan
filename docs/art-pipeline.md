# M1-29 美术管线与性能记录

## 与 ADR 0009 的差别

ADR 0009 定的管线是"CC0 3D 模型 → Blender 5.2 LTS 无界面渲染 → free-tex-packer-core 打包"。这次实现没有走这条路，原因：

- 开发机上没有 Blender，agent 也不能在仓库外安装软件或下载第三方模型。
- 第三方 CC0 模型入库要人工核对授权页面（ADR 0008），agent 不能代替这一步。

替代做法（`tools/assets/procgen/`）：

- 渲染器：`render.ts`，一个无依赖的正交光线求交渲染器。相机与 ADR 0009 相同（俯角 30°、水平 45°，1 格 = 64×32 菱形），4 级明暗加 1 像素描边，与 `src/client/iso` 的 `project()` 用同一套坐标。
- 模型：`models.ts`，用椭球和长方体搭的原创模型（雾术师、潮裔爬行者、礁石墙），五种动画是参数化的姿势。
- 打包：`image.ts` 里的 PNG 编码器和货架式打包器，输出 Phaser JSON hash 图集，裁边后保留 `sourceSize`，锚点不变。
- 授权：全部为 `project`，台账 `assets/LICENSES.csv` 每个文件一行。

输出的帧名、目录（`assets/game/atlas/`、`assets/game/atlas.json`）、`content/sprites/*.json` 与程序设计 §2.6、§6.7 一致。以后换成 Blender 渲染的 CC0 模型时，只要按同样的帧名重新生成图集，客户端和 `content:check` 不用改。

## 渲染耗时、图集尺寸与下载量

在开发机（Apple Silicon，Node 22）上运行 `pnpm assets:render`，全部素材约 3.5 秒（含 tsx 启动）。

| 图集           | 帧数 | 渲染耗时 | 图集尺寸 | PNG      | 帧表 JSON |
| -------------- | ---- | -------- | -------- | -------- | --------- |
| `mist-mage`    | 111  | 0.62 秒  | 1024×460 | 131.5 KB | 19.1 KB   |
| `tide-crawler` | 111  | 1.29 秒  | 1024×456 | 136.4 KB | 19.4 KB   |
| `shore`        | 7    | —        | 256×148  | 2.1 KB   | 1.3 KB    |
| `fx`           | 12   | —        | 256×84   | 5.7 KB   | 2.0 KB    |
| `shore-ground` | 4    | —        | 256×32   | 1.1 KB   | —         |
| `ui`（M1-26）  | 6    | —        | 256×228  | 11.8 KB  | 1.1 KB    |

每个精灵 111 帧 = 5 个方向 × 22 帧（idle 4、walk 6、cast 4、hit 3、death 5）+ 1 张头像。

`assets/game/` 合计约 0.32 MB，预算 12 MB。正式构建 `dist/` 合计约 1.7 MB，其中 Phaser 1.2 MB（gzip 后 332 KB），游戏代码与内容（含帧表）218 KB（gzip 后约 63 KB），图片 280 KB；小于 4 KB 的图片被 Vite 内联进 JS。

## 帧率

冒烟测试（`tests/smoke/iso.smoke.ts`）在打怪全程结束后读取 Phaser 的 `game.loop.actualFps` 并作为测试附件保存。开发机上用本机 Google Chrome 无界面运行（`PW_CHANNEL=chrome pnpm test:smoke`）为 60.3 fps，即达到显示器上限。

这不是"参考机器"上的数字：程序设计没有定义参考机器的配置，无界面浏览器的帧率也不完全代表有界面的情况。请制作人或 tech lead 指定参考机器后，在预览环境里按 F12 → 性能面板或 Phaser 的帧率读数补测，记在 PR 里。

## M1-26 补充：界面框、占位检查与致谢

- 新图集 `ui`（6 帧，256×228，PNG 11.8 KB）：头像座（友方、目标）、等级徽记、九宫格面板、动作条空格、小地图圆框。`UiScene` 改用这些图，不再用 Graphics 画框；技能栏去掉了"找不到图标时画纯色方块"的兜底（`placeholderArt.ts` 的 `ICON_COLORS`），文件改名为 `src/client/view/palette.ts`，只留界面颜色。
- `content:check` 新增图集清单检查（`src/content/atlasManifest.ts`），规则见 `assets/STYLE.md`"占位图形"一节。
- 致谢界面（`src/client/ui/creditsWindow.ts`）在启动页打开，内容从台账生成。
- 全部素材仍是本项目程序生成（`project`），没有 CC0 / CC-BY 第三方素材入库，原因同上一节；致谢界面因此显示"当前版本没有使用 CC-BY 素材"。以后入库 CC-BY 素材时，台账登记即可出现在致谢里。
- `assets/game/` 合计约 2.0 MB（`pnpm assets:check` 输出），预算 12 MB。

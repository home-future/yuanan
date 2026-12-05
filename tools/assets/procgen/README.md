# 程序生成素材（procgen）

`pnpm assets:render` 运行 `generate.ts`，用 `render.ts` 里的正交等距光线求交渲染器，把 `models.ts` 里用椭球和长方体搭的原创模型渲染成精灵帧，再打包成 Phaser 的 JSON 图集。结果是确定的，同一份脚本每次输出相同的文件。

授权：这些素材全部由本仓库的脚本生成，不含第三方原件，台账里的授权写 `project`（ADR 0008）。它们和本仓库的代码同属本项目。

为什么不是 Blender：见 `docs/art-pipeline.md`。

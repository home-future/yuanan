# 部署与预览环境

依据 [ADR 0007](adr/0007-部署与预览环境.md)：静态文件发布到 Cloudflare Pages，不用 Workers 和函数。

- 每个 PR：`Preview` 工作流构建 `dist/` 并发布到 Pages 预览地址，然后在 PR 里贴出地址（同一条评论会随新提交更新）。
- `main`：发布到项目的正式地址 `https://yuanan-e87.pages.dev`（`yuanan.pages.dev` 已被别人占用，Cloudflare 自动加了后缀），作为“当前最新可玩版本”。
- 测试只在 `CI` 工作流里跑；`Preview` 不跑测试，也不阻止合并。

## 一次性配置

1. 在 Cloudflare 控制台 → My Profile → API Tokens → Create Token → Custom token，只给一项权限：
   **Account → Cloudflare Pages → Edit**，Account Resources 选你的账号。不要给 Zone、DNS 或 Workers 权限。
2. 记下 Account ID（控制台右侧栏，或 Workers & Pages 概览页）。
3. 把两个值存进 GitHub 环境 `preview`（不是仓库级 secret，这样只有部署 job 读得到）：

   ```sh
   gh secret set CLOUDFLARE_API_TOKEN  -R home-future/yuanan --env preview   # 粘贴 token，不会显示
   gh secret set CLOUDFLARE_ACCOUNT_ID -R home-future/yuanan --env preview
   ```

第一次部署时工作流会自动创建 Pages 项目 `yuanan`。没配置凭据时工作流跳过部署，只留一条提示。

## 安全边界

- 来自 fork 的 PR 不部署，拿不到凭据。
- token 只能管理 Pages 项目；泄露的最坏情况是有人改写或删除预览站点，碰不到域名和其他服务。
- factory 的开发 agent 改不了 `.github/`：代码 PR 改动这里会被 Crew Factory App 拒绝；工作流只能通过人审批的 `[Infra]` PR 修改。

## 试玩须知

存档在浏览器的 localStorage 里，按地址隔离：不同预览地址的存档互相看不到。试玩请一直用同一个地址。
回滚：Cloudflare 控制台 → Workers & Pages → yuanan → Deployments，选旧部署 → Rollback。

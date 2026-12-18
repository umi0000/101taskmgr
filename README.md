# 101taskmgr (115taskmgr-cloudflare-worker)

基于 **Cloudflare Workers（Static Assets 前后端一体）+ Cloudflare D1** 的工作室任务与资源发放面板。

## 核心特性
- **单 Worker 前后端一体 + 网页零命令行部署**：
  - React + Tailwind CSS 前端构建至 `web/dist`，通过 Cloudflare Workers **Static Assets**（`run_worker_first: ["/api/*"]`）与 Hono 后端运行在同一个 Worker 中，静态资源零 Worker CPU 消耗、同源免跨域。
  - `wrangler.jsonc` 不硬编码 `database_id`，在 Cloudflare 网页连接 GitHub 仓库部署时自动创建并绑定 D1 实例；后续 `git push` 自动复用原 D1 并通过内置 `schema_migrations` 自动完成增量数据库迁移。
- **双通道认证与环境隔离**：
  - 唯一内置管理员（初始账密 `admin/admin`；`production` 环境首次登录强制修改账号名与密码，`preview` 环境保持 `admin/admin` 免改密）。
  - 工作室成员走 Keycloak OIDC（Authorization Code + PKCE，RS256/ES256 验签）。
- **配置全量入库**：站点标题/公告与 Keycloak OIDC 配置均存储于 D1，部署后直接在「系统设置」后台可视化配置与连通测试。
- **任务与资源分发台账**：
  - 管理员可向普通成员授予全局 `task:manage` 与 `resource:manage` 权限（D1 实时校验，撤权即刻生效）。
  - 任务采用卡片流首页 + 独立详情与表单页（无弹窗），支持招募中 / 已分配 / 已完成下架（本人参与过的已完成任务可在「我的任务」查看）。
  - 资源分发台账独立于任务系统，登记时支持关联 0、1 或多个任务。

## Cloudflare 网页部署方式

1. 将本仓库推送至 GitHub / GitLab。
2. 打开 Cloudflare Dashboard -> **Workers & Pages** -> **Create** -> **Import a repository** 选择本仓库。
3. 构建与部署命令设置：
   - **Build command**：`npm run build`
   - **Deploy command**（生产分支）：`npx wrangler deploy`
   - **Non-production branch deploy command**（可选预览环境，独立自动建预览 D1 且保持 `admin/admin`）：`npx wrangler deploy --env preview`
4. 部署完成后访问线上地址，使用默认内置管理员 `admin` / `admin` 登录，按引导修改账号密码，并在「系统设置」中配置站点信息与 Keycloak OIDC。

## 本地开发与测试

```bash
npm install

# 方式一：单进程构建前端并启动本地 Worker (Preview 模式，保持 admin/admin)
npm run dev

# 方式二：前后端热更新联动开发（两个终端分别运行）
npm run dev:worker   # 后端 Worker + 本地 D1 (默认 8787)
npm run dev:web      # 前端 Vite HMR (默认 5173，自动代理 /api -> 8787)

# 类型检查（后端 + 前端）
npm run typecheck

# 运行全链路 D1 集成测试
npm test
```

## 接口文档

完整 REST API 文档见：[docs/API.md](./docs/API.md)。

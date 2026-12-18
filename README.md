# 115taskmgr-cloudflare-worker

基于 **Cloudflare Workers + Cloudflare D1** 的工作室任务与资源发放面板后端服务。

## 核心特性
- **零命令行 Cloudflare 网页直连部署**：`wrangler.jsonc` 采用无 `database_id` 的 Automatic Resource Provisioning，首次从 Cloudflare 网页导入 GitHub 仓库部署即**自动创建并绑定 D1 实例**；后续 `git push` 自动复用原 D1 并通过内置 `schema_migrations` 自动完成增量数据库迁移。
- **双通道认证**：
  - 唯一内置管理员（账号密码登录，初始 `admin/admin`；`production` 环境首次登录强制修改账号与密码，`preview` 环境免改密保持 `admin/admin`）。
  - 工作室成员（Keycloak OIDC Authorization Code + PKCE 登录，RS256/ES256 验签）。
- **配置全量入库**：站点配置与 Keycloak OIDC 配置均存储于 D1（配合 Worker Isolate 内存缓存），部署后直接在后台可视化配置。
- **权限、任务与资源台账**：
  - 管理员可向普通用户授予全局 `task:manage` 与 `resource:manage` 权限（写操作 D1 实时校验，撤权秒级生效）。
  - 任务支持未指派（`recruiting` 招募中）、指派单人/多人（`assigned` 已分配）、标记完成下架（`completed`，管理员/任务授权用户/任务参与人本人可见）。
  - 资源分发台账独立于任务系统，登记发放时支持关联 0、1 或多个任务。

## Cloudflare 网页部署方式

1. 将本仓库推送至 GitHub / GitLab。
2. 打开 Cloudflare Dashboard -> **Workers & Pages** -> **Create** -> **Import a repository** 选择本仓库。
3. 生产分支保持默认部署命令 `npx wrangler deploy` 即可：
   - 首次部署自动创建并绑定生产 D1 实例，无需手动创建数据库或配置环境变量。
   - 若需要独立的预览环境（保持 `admin/admin` 免改密且不污染生产库），将非生产分支部署命令设为 `npx wrangler deploy --env preview`。
4. 部署完成后访问线上地址，使用默认内置管理员 `admin` / `admin` 登录，按引导修改管理员账号密码，并在后台配置站点信息与 Keycloak OIDC。

## 本地开发与测试

```bash
npm install

# 本地 Preview 模式开发（自动创建本地 SQLite D1，保持 admin/admin）
npm run dev

# 类型检查
npm run typecheck

# 运行全链路 D1 集成测试
npm test
```

## 接口文档

完整 REST API 文档见：[docs/API.md](./docs/API.md)。

# 工作室任务与资源发放面板 — 后端 API 接口文档

本文档面向前端开发与接口联调，完整描述基于 **Cloudflare Workers + Cloudflare D1** 的后端 HTTP REST API。

---

## 1. 通用规范

### 1.1 基础路径与格式
- **Base Path**: `/api`
- **编码与格式**: 请求体与响应体统一使用 `application/json; charset=utf-8`（OIDC 跳转接口除外）。
- **请求体上限**: 单次请求体不超过 `256KB`（超出返回 `413 PAYLOAD_TOO_LARGE`）。
- **时间戳格式**: 所有时间字段（如 `created_at`、`updated_at`、`due_at`、`granted_at`、`expires_at`、`completed_at`、`last_login_at`）统一为 **Unix 毫秒时间戳（`number`）**。

### 1.2 认证方式（同时兼容 Cookie 与 Bearer Token）
登录成功后，后端会同时：
1. 在响应 JSON 的 `data.access_token` 返回短期 Access JWT（默认有效期 **15 分钟**）。
2. 通过 `Set-Cookie` 写入 `HttpOnly; SameSite=Lax` Cookie：
   - `access_token`（`Path=/`）
   - `refresh_token`（`Path=/api/auth`，有效期 **14 天**）

前端调用受保护接口时，以下任一方式均可生效（优先级 `Authorization` > Cookie）：
- **同域 / 携带凭据（推荐浏览器前端）**：`fetch('/api/...', { credentials: 'include' })`
- **Bearer Token**：请求头附加 `Authorization: Bearer <access_token>`

当接口返回 `401 INVALID_TOKEN` 时，前端应调用 `POST /api/auth/refresh` 换取新的 `access_token` 并重试原请求；若刷新返回 `401 REFRESH_TOKEN_EXPIRED`，则跳转登录页。

### 1.3 统一响应结构

**成功响应**：
```json
{
  "ok": true,
  "data": { "...": "..." },
  "meta": {
    "has_more": true,
    "next_cursor": "eyJ0cyI6MTc2MDAwMDAwMDAwMCwiaWQiOiIwMUp..."
  }
}
```
*(仅分页列表接口包含 `meta` 字段。)*

**错误响应**：
```json
{
  "ok": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "请求参数校验失败",
    "details": [
      { "path": "title", "message": "任务标题不能为空" }
    ]
  }
}
```

### 1.4 游标分页（Cursor Pagination）
所有列表接口采用基于 `(created_at DESC, id DESC)` 的游标分页：
- Query 参数：`limit`（默认 `20`，最大 `100`）、`cursor`（首次不传，翻页传上一页返回的 `meta.next_cursor`）。
- 响应 `meta`: `{ has_more: boolean, next_cursor: string | null }`。

### 1.5 权限枚举说明
- `role`: `'admin'`（系统唯一内置管理员） | `'user'`（Keycloak OIDC 成员）
- `permissions`（字符串数组，仅对 `user` 可配置；`admin` 默认拥有全部权限及用户管理权）：
  - `"task:manage"`：全局增删查改任务、指派成员、修改任务状态（含标记完成下架）、查看所有历史已完成任务。
  - `"resource:manage"`：全局增删查改资源分发台账、按任务/成员筛选所有分发记录。

---

## 2. 健康检查与系统配置模块

### 2.1 健康检查
- **Endpoint**: `GET /api/health`
- **认证**: 公开
- **响应 `200`**:
```json
{
  "ok": true,
  "data": {
    "status": "ok",
    "env_mode": "production",
    "timestamp": 1766041200000
  }
}
```

### 2.2 获取站点公开配置（前端首屏加载）
- **Endpoint**: `GET /api/config/public`
- **认证**: 公开（边缘 Isolate 内存缓存）
- **响应 `200`**:
```json
{
  "ok": true,
  "data": {
    "env_mode": "production",
    "site": {
      "site_name": "101taskmgr",
      "site_subtitle": "工作室任务协作与资源分发台账",
      "logo_url": "",
      "announcement": "",
      "theme_color": "#F26BAA"
    },
    "oidc": {
      "enabled": false,
      "mode": "backend_proxy",
      "button_label": "使用 Keycloak 登录"
    }
  }
}
```
> 前端可根据 `data.oidc.enabled` 控制登录页是否展示 Keycloak 登录按钮；根据 `env_mode === "preview"` 可展示预览环境提示。

### 2.3 获取后台完整配置（站点 + Keycloak OIDC）
- **Endpoint**: `GET /api/admin/settings`
- **认证**: 仅内置管理员 (`admin`)
- **响应 `200`**:
```json
{
  "ok": true,
  "data": {
    "site": {
      "site_name": "工作室任务发放面板",
      "site_subtitle": "任务协作与资源分发台账",
      "logo_url": "",
      "announcement": "",
      "canonical_url": "https://panel.example.com"
    },
    "oidc": {
      "enabled": true,
      "issuer_url": "https://auth.example.com/realms/studio",
      "client_id": "studio-panel",
      "scopes": "openid profile email",
      "button_label": "使用 Keycloak 登录",
      "has_client_secret": true,
      "client_secret_masked": "••••9876",
      "redirect_uri": "https://panel.example.com/api/auth/oidc/callback"
    }
  }
}
```
> `redirect_uri` 由后端根据 `canonical_url` 或当前访问域名自动生成，前端可直接展示“一键复制”按钮供管理员填入 Keycloak 的 `Valid Redirect URIs`。

### 2.4 更新站点配置
- **Endpoint**: `PUT /api/admin/settings/site`
- **认证**: 仅内置管理员 (`admin`)
- **请求体**:
```json
{
  "site_name": "115 工作室任务面板",
  "site_subtitle": "内部协作与资源台账",
  "logo_url": "https://example.com/logo.png",
  "announcement": "每周五下午同步任务进度",
  "canonical_url": "https://panel.example.com",
  "theme_color": "#F26BAA"
}
```
- **字段说明**: `site_name` 必填（1~100 字符）；`theme_color` 可选（6 位十六进制颜色如 `#F26BAA`，默认 `#F26BAA`）；其余字段可选，留空传 `""`。
- **响应 `200`**: 返回更新后的 `site` 对象及最新的 `oidc_redirect_uri`。

### 2.5 更新 Keycloak OIDC 配置
- **Endpoint**: `PUT /api/admin/settings/oidc`
- **认证**: 仅内置管理员 (`admin`)
- **请求体**:
```json
{
  "enabled": true,
  "mode": "frontend_pkce",
  "issuer_url": "https://auth.example.com/realms/studio",
  "client_id": "studio-panel",
  "client_secret": "your-keycloak-client-secret",
  "clear_client_secret": false,
  "scopes": "openid profile email",
  "button_label": "使用工作室 SSO 登录",
  "authorization_endpoint": "https://auth.example.com/realms/studio/protocol/openid-connect/auth",
  "token_endpoint": "https://auth.example.com/realms/studio/protocol/openid-connect/token",
  "jwks_json": "{\"keys\":[...]}"
}
```
- **双模式说明**:
  - `mode = "backend_proxy"`（默认）：Worker 主动访问 Keycloak 拉取 Discovery / JWKS 并换取 Token，回调地址为 `/api/auth/oidc/callback`。
  - `mode = "frontend_pkce"`（Worker 零回源）：浏览器直接与 Keycloak 完成 PKCE 换取 `id_token`，Worker 仅使用 D1 中的 `jwks_json` 本地验签，回调地址为 `/auth/oidc/callback`（需填写 `authorization_endpoint`、`token_endpoint`、`jwks_json`，可在后台点击一键拉取）。
- **密钥更新规则**:
  - 省略 `client_secret` 或传 `""`（且 `clear_client_secret` 不为 `true`）：**保留数据库中已有的密钥不变**。
  - 传入非空 `client_secret`：覆盖更新为新密钥。
  - 传 `clear_client_secret: true`：清空密钥（适用于 Keycloak Public Client + PKCE 模式）。
  - `enabled: true` 时，`issuer_url` 与 `client_id` 不能为空，否则返回 `400 OIDC_CONFIG_INCOMPLETE`。
- **响应 `200`**: 返回更新后的脱敏 `oidc` 对象。

### 2.6 测试 Keycloak OIDC 连通性
- **Endpoint**: `POST /api/admin/settings/oidc/test`
- **认证**: 仅内置管理员 (`admin`)
- **请求体**:
```json
{
  "issuer_url": "https://auth.example.com/realms/studio"
}
```
- **响应 `200`**:
```json
{
  "ok": true,
  "data": {
    "reachable": true,
    "issuer": "https://auth.example.com/realms/studio",
    "authorization_endpoint": "https://auth.example.com/realms/studio/protocol/openid-connect/auth",
    "token_endpoint": "https://auth.example.com/realms/studio/protocol/openid-connect/token",
    "jwks_uri": "https://auth.example.com/realms/studio/protocol/openid-connect/certs",
    "signing_keys_count": 2
  }
}
```

---

## 3. 认证与会话模块

### 3.1 内置管理员登录
- **Endpoint**: `POST /api/auth/admin/login`
- **认证**: 公开
- **请求体**:
```json
{
  "username": "admin",
  "password": "admin"
}
```
- **响应 `200`**:
```json
{
  "ok": true,
  "data": {
    "require_credential_setup": true,
    "access_token": "eyJhbGciOiJIUzI1NiIs...",
    "expires_in": 600,
    "user": {
      "id": "admin_builtin",
      "role": "admin",
      "username": "admin",
      "display_name": "系统管理员",
      "email": null,
      "permissions": ["task:manage", "resource:manage"],
      "status": "active"
    }
  }
}
```
> **重要逻辑（Production vs Preview）**：
> - 在 **`production`** 环境下，若内置管理员尚未修改默认账密，`require_credential_setup` 为 `true`，此时签发的 Token 为**受限凭证**，访问除 `/api/auth/admin/setup-credentials`、`/api/auth/me`、`/api/auth/logout` 之外的所有接口都会返回 `403 ADMIN_SETUP_REQUIRED`。前端应立即弹出强制修改账号密码页面。
> - 在 **`preview`** 环境下，默认 `admin/admin` 直接返回 `require_credential_setup: false` 并签发完整权限会话。

### 3.2 修改内置管理员账号与密码（含首次强制改密）
- **Endpoint**: `POST /api/auth/admin/setup-credentials`
- **认证**: 内置管理员（允许受限 Setup Token 与正常管理员 Token）
- **请求体**:
```json
{
  "current_password": "admin",
  "new_username": "studio_admin",
  "new_password": "MyStrongPassword#2026",
  "display_name": "工作室负责人"
}
```
- **校验规则**:
  - `new_username`：2~64 字符，仅支持字母、数字、`.`、`_`、`-`。
  - 在 `production` 环境下：`new_username` 不能为 `admin`，`new_password` 不能为 `admin` 且长度至少 `8` 位。
- **响应 `200`**: 原子更新账密、注销旧会话并下发新的完整权限 `access_token` 与 `refresh_token` Cookie，`require_credential_setup` 变为 `false`。

### 3.3 发起 Keycloak OIDC 登录（普通用户）
- **Endpoint**: `GET /api/auth/oidc/login?redirect=/`
- **认证**: 公开
- **Query 参数**:
  - `redirect`（可选）：登录成功后跳转的前端站内相对路径（必须以 `/` 开头且非 `//`，默认 `/`）。
- **行为**: 写入短期签名 `oidc_state` Cookie（含 `state`、`nonce`、PKCE `code_verifier`），返回 `302` 重定向至 Keycloak 授权页。若管理员未启用 OIDC，返回 `400 OIDC_NOT_CONFIGURED`。

### 3.4 Keycloak OIDC 回调（服务端代理模式）
- **Endpoint**: `GET /api/auth/oidc/callback`
- **认证**: 公开（由 Keycloak 浏览器回调触发）
- **Query 参数**:
  - `code`、`state`（Keycloak 自动附带）
  - `format=json`（可选，仅用于自动化测试直接返回 JSON 而非 302 跳转）
- **行为**: 校验 state/nonce/PKCE 与 RS256/ES256 ID Token 签名，自动注册或更新普通成员账号（保留管理员此前授予的权限），写入 `access_token` 与 `refresh_token` Cookie，并 `302` 重定向至 `redirect` 路径。

### 3.4.1 前端 PKCE 直连模式：初始化 Nonce（Worker 零回源）
- **Endpoint**: `POST /api/auth/oidc/pkce-start`
- **认证**: 公开（需后台启用 `mode = "frontend_pkce"`）
- **行为**: 服务端签发一次性随机 `nonce` 写入签名 `HttpOnly` Cookie (`oidc_pkce_nonce`)，并返回 `nonce`、`authorization_endpoint`、`token_endpoint`、`client_id`、`scopes`、`redirect_uri`（`/auth/oidc/callback`）供前端浏览器发起 PKCE 跳转。

### 3.4.2 前端 PKCE 直连模式：提交 ID Token 本地验签登录
- **Endpoint**: `POST /api/auth/oidc/pkce-exchange`
- **认证**: 公开（需携带 `oidc_pkce_nonce` Cookie）
- **请求体**: `{ "id_token": "<Keycloak 签名的 RS256/ES256 ID Token>" }`
- **行为**: 消费并校验 `oidc_pkce_nonce` Cookie，使用 D1 中存储的 `jwks_json` 公钥在 Worker 本地完成 RS256/ES256 验签与 Claims 校验（全程 0 次出站网络请求），同步用户并签发系统会话与 Cookie。

### 3.5 刷新 Access Token
- **Endpoint**: `POST /api/auth/refresh`
- **认证**: 携带 `refresh_token` Cookie（或在 JSON 请求体传 `{ "refresh_token": "..." }`）
- **行为**: 轮换 Refresh Token 并从 D1 拉取最新权限重新签发 Access JWT。
- **响应 `200`**:
```json
{
  "ok": true,
  "data": {
    "access_token": "eyJhbGciOiJIUzI1NiIs...",
    "expires_in": 900,
    "user": { "...": "..." }
  }
}
```

### 3.6 退出登录
- **Endpoint**: `POST /api/auth/logout`
- **认证**: 公开/已登录均可
- **响应 `200`**: `{ "ok": true, "data": { "logged_out": true } }`，同时销毁 D1 会话并清除 Cookie。

### 3.7 获取当前登录用户信息
- **Endpoint**: `GET /api/auth/me`
- **认证**: 已登录（支持受限 Setup Token）
- **响应 `200`**:
```json
{
  "ok": true,
  "data": {
    "require_credential_setup": false,
    "user": {
      "id": "01J...",
      "role": "user",
      "username": "alice",
      "display_name": "Alice",
      "email": "alice@studio.test",
      "permissions": ["task:manage"],
      "status": "active"
    }
  }
}
```

---

## 4. 用户与权限管理模块

### 4.1 查询用户列表
- **Endpoint**: `GET /api/users`
- **认证**: `admin` / `task:manage` / `resource:manage`（D1 实时鉴权）
- **Query 参数**:
  - `q`（可选）：按 `username`、`display_name`、`email` 模糊搜索
  - `role`（可选，仅 `admin` 有效）：`admin` | `user`
  - `status`（可选，仅 `admin` 有效）：`active` | `disabled`
  - `limit`（默认 20，最大 100）、`cursor`
- **说明**:
  - `admin` 调用：返回完整管理字段（含 `permissions`、`last_login_at`、`created_at`、`updated_at`）。
  - 具备 `task:manage` 或 `resource:manage` 的普通用户调用：仅返回 `role = 'user' AND status = 'active'` 的轻量选人列表（`id`、`role`、`username`、`display_name`、`email`、`status`），供指派任务或登记资源发放时选择成员。

### 4.2 获取单个用户详情
- **Endpoint**: `GET /api/users/:id`
- **认证**: 仅 `admin`
- **响应 `200`**: 返回完整用户对象。

### 4.3 编辑普通用户权限与状态
- **Endpoint**: `PATCH /api/users/:id`
- **认证**: 仅 `admin`（禁止修改内置管理员 `admin_builtin`）
- **请求体**（字段均可选，至少提供 1 个）:
```json
{
  "permissions": ["task:manage", "resource:manage"],
  "status": "active",
  "display_name": "Alice (美术组)"
}
```
- **实时生效保障**:
  - 撤回 `task:manage` 或 `resource:manage` 后，该用户后续管理操作会被实时阻断。
  - 将 `status` 设为 `"disabled"` 时，后端会在同一事务中清空该用户全部 `sessions`。
- **响应 `200`**: 返回更新后的完整用户对象。

---

## 5. 任务管理模块

### 任务状态说明
- `recruiting`（招募中）：在公共任务面板上架展示；创建任务未指派成员时默认为此状态。
- `assigned`（已分配）：在公共任务面板上架展示；指派 1 个或多个成员时自动流转为此状态（也支持管理者手动改回 `recruiting` 边做边招）。
- `completed`（已完成）：从公共任务面板**下架**；仅 `admin`、`task:manage` 授权用户以及**曾被指派参与该任务的普通用户本人**可见。

### 5.1 查询任务发布者列表（用于任务首页「按发布者筛选」下拉框）
- **Endpoint**: `GET /api/tasks/publishers`
- **认证**: 已登录
- **响应 `200`**:
```json
{
  "ok": true,
  "data": [
    { "id": "admin_builtin", "username": "studio_admin", "display_name": "工作室负责人" },
    { "id": "01J...", "username": "alice", "display_name": "Alice" }
  ]
}
```

### 5.2 查询任务列表
- **Endpoint**: `GET /api/tasks`
- **认证**: 已登录
- **Query 参数**:
  - `scope`（可选，默认 `board`）：
    - `board`：公共任务面板，仅返回 `recruiting` 与 `assigned` 在架任务（禁止查 `status=completed`）。
    - `mine`：我的任务，返回当前用户被指派参与的全部任务（**包含本人已完成的 `completed` 任务**）。
    - `all`：全局管理视图，返回全部状态任务（仅 `admin` 或 `task:manage` 可用，否则 `403`）。
  - `status`（可选）：`recruiting` | `assigned` | `completed`
  - `created_by`（可选）：按发布者用户 ID 筛选
  - `assignee_id`（可选，在 `board` / `all` 下有效）：按指定参与人 ID 筛选
  - `q`（可选）：按任务标题或描述关键词模糊搜索
  - `limit`（默认 20，最大 100）、`cursor`
- **响应 `200`**:
```json
{
  "ok": true,
  "data": [
    {
      "id": "01J...",
      "title": "宣传片 3D 场景渲染",
      "description": "使用 Blender 4.2 输出 4K 序列帧",
      "status": "assigned",
      "due_at": 1766500000000,
      "completed_at": null,
      "created_by": {
        "id": "admin_builtin",
        "username": "studio_admin",
        "display_name": "工作室负责人"
      },
      "assignees": [
        { "id": "01J...", "username": "bob", "display_name": "Bob" },
        { "id": "01J...", "username": "carol", "display_name": "Carol" }
      ],
      "created_at": 1766041200000,
      "updated_at": 1766041200000
    }
  ],
  "meta": {
    "scope": "board",
    "has_more": false,
    "next_cursor": null
  }
}
```

### 5.3 获取单个任务详情
- **Endpoint**: `GET /api/tasks/:id`
- **认证**: 已登录
- **可见性规则**:
  - 任务状态为 `recruiting` / `assigned`：任意已登录成员可见。
  - 任务状态为 `completed`：仅 `admin`、`task:manage` 授权用户、或 `assignees` 中包含当前用户本人可见，其余成员返回 `403 FORBIDDEN`。
- **响应 `200`**: 包含任务全部字段，并附带 `linked_resource_grants`（关联到此任务的资源分发摘要列表；普通用户仅可见发给自己的关联记录，管理者可见全部）。

### 5.4 创建任务
- **Endpoint**: `POST /api/tasks`
- **认证**: `admin` 或 `task:manage`（D1 实时鉴权）
- **请求体**:
```json
{
  "title": "训练风格化 LoRA 模型",
  "description": "整理 200 张数据集并完成训练",
  "due_at": 1766600000000,
  "assignee_ids": ["01J_USER_ID_1", "01J_USER_ID_2"],
  "status": "assigned"
}
```
- **字段说明**:
  - `title`（必填，1~200 字符）
  - `description`（可选，默认 `""`，最长 20,000 字符）
  - `due_at`（可选，Unix 毫秒时间戳或 `null`）
  - `assignee_ids`（可选，用户 ID 数组，最多 100 人，默认 `[]`）
  - `status`（可选；不传时按 `assignee_ids` 是否为空自动设为 `"recruiting"` 或 `"assigned"`）
- **响应 `201`**: 返回创建后的完整任务对象。

### 5.5 编辑任务 / 修改指派人 / 变更状态（下架完成）
- **Endpoint**: `PATCH /api/tasks/:id`
- **认证**: `admin` 或 `task:manage`（D1 实时鉴权）
- **请求体**（字段均可选，至少提供 1 个）:
```json
{
  "title": "训练风格化 LoRA 模型 v2",
  "description": "补充验证集评测",
  "due_at": null,
  "assignee_ids": ["01J_USER_ID_1"],
  "status": "completed"
}
```
- **状态自动联动规则**:
  - 当传入 `assignee_ids` 且未显式传 `status`（且任务当前未处于 `completed`）时：非空自动置为 `assigned`，空数组 `[]` 自动退回 `recruiting`。
  - 若显式传入 `status`（如设为 `completed` 下架，或多人任务已有 1 人但手动保持 `recruiting`），优先按传入值生效；切为 `completed` 时自动记录 `completed_at`，重新开启为非 `completed` 时自动清空 `completed_at`。
- **响应 `200`**: 返回更新后的完整任务对象。

### 5.6 删除任务
- **Endpoint**: `DELETE /api/tasks/:id`
- **认证**: `admin` 或 `task:manage`（D1 实时鉴权）
- **说明**: 永久删除任务。与之关联的资源分发记录**不会被删除**，仅自动解除多对多关联关系。
- **响应 `200`**: `{ "ok": true, "data": { "deleted": true, "id": "..." } }`

---

## 6. 资源分发台账模块

资源分发系统与任务系统**完全解耦**，仅登记资源发放台账（不托管具体密钥或交付内容），发放时可关联 `0`、`1` 或多个任务。

### 6.1 查询资源分发列表
- **Endpoint**: `GET /api/resources/grants`
- **认证**: 已登录
- **Query 参数**:
  - `scope`（可选，默认 `auto`）：
    - `auto`：`admin` 与 `resource:manage` 用户看全局台账，普通用户自动仅看发给自己的记录。
    - `mine`：仅看发给当前登录人自己的记录。
    - `all`：强制查全局台账（无 `resource:manage` 权限返回 `403`）。
  - `recipient_id`（可选，全局视图下有效）：按接收人筛选
  - `task_id`（可选）：按关联的任务 ID 筛选
  - `status`（可选）：`active` | `expired` | `revoked`（支持惰性到期计算：若 `expires_at <= 当前时间`，即使定时任务尚未跑，也会准确归类为 `expired`）
  - `limit`（默认 20，最大 100）、`cursor`
- **响应 `200`**:
```json
{
  "ok": true,
  "data": [
    {
      "id": "01J...",
      "title": "A100-80G 显卡节点 2 号使用权",
      "spec": "2卡 × 7天",
      "recipient": {
        "id": "01J...",
        "username": "carol",
        "display_name": "Carol"
      },
      "granted_by": {
        "id": "01J...",
        "username": "bob",
        "display_name": "Bob"
      },
      "status": "active",
      "granted_at": 1766041200000,
      "expires_at": 1766646000000,
      "note": "用于渲染与模型微调",
      "tasks": [
        { "id": "01J_T1", "title": "宣传片 3D 场景渲染", "status": "assigned" },
        { "id": "01J_T2", "title": "训练风格化 LoRA 模型", "status": "completed" }
      ],
      "created_at": 1766041200000,
      "updated_at": 1766041200000
    }
  ],
  "meta": {
    "scope": "all",
    "has_more": false,
    "next_cursor": null
  }
}
```

### 6.2 获取单条资源分发详情
- **Endpoint**: `GET /api/resources/grants/:id`
- **认证**: `admin` / `resource:manage` / 接收人本人（其他用户返回 `403`）
- **响应 `200`**: 返回单条完整资源分发对象（含 `tasks` 数组）。

### 6.3 登记资源分发
- **Endpoint**: `POST /api/resources/grants`
- **认证**: `admin` 或 `resource:manage`（D1 实时鉴权）
- **请求体**:
```json
{
  "title": "Claude API 额度",
  "spec": "$50",
  "recipient_id": "01J_USER_ID",
  "status": "active",
  "granted_at": 1766041200000,
  "expires_at": 1768633200000,
  "note": "项目开发辅助额度",
  "task_ids": ["01J_TASK_1", "01J_TASK_2"]
}
```
- **字段说明**:
  - `title`（必填，1~200 字符）、`recipient_id`（必填，需为有效启用用户）
  - `spec`（可选，规格/额度描述，最长 200 字符）
  - `status`（可选，默认 `"active"`，支持 `"active"` | `"expired"` | `"revoked"`）
  - `granted_at`（可选，默认当前时间戳）、`expires_at`（可选，若非 `null` 必须晚于 `granted_at`）
  - `note`（可选，备注，最长 2,000 字符）
  - `task_ids`（可选，关联任务 ID 数组，可为 `[]` 表示不关联任何任务，最多 100 个）
- **响应 `201`**: 返回创建后的完整资源分发对象。

### 6.4 修改资源分发记录 / 调整关联任务 / 收回状态
- **Endpoint**: `PATCH /api/resources/grants/:id`
- **认证**: `admin` 或 `resource:manage`（D1 实时鉴权）
- **请求体**: 与 `POST` 相同，所有字段均可选（传 `task_ids` 时全量替换该条记录的关联任务列表，传 `[]` 清空关联）。
- **响应 `200`**: 返回更新后的完整资源分发对象。

### 6.5 删除资源分发记录
- **Endpoint**: `DELETE /api/resources/grants/:id`
- **认证**: `admin` 或 `resource:manage`（D1 实时鉴权）
- **响应 `200`**: `{ "ok": true, "data": { "deleted": true, "id": "..." } }`

---

## 7. 审计日志模块

### 7.1 查询系统操作审计日志
- **Endpoint**: `GET /api/admin/audit-logs`
- **认证**: 仅内置管理员 (`admin`)
- **Query 参数**:
  - `action`（可选）：按操作类型筛选（如 `admin.credentials_updated`、`settings.site_update`、`settings.oidc_update`、`user.update`、`task.create`、`task.complete`、`task.delete`、`resource.grant_create` 等）
  - `limit`（默认 30，最大 100）、`cursor`
- **响应 `200`**: 返回带操作人信息与 `detail` 对象的游标分页列表。

---

## 8. 常见错误码汇总

| HTTP 状态码 | `error.code` | 说明 |
| :---: | :--- | :--- |
| `400` | `INVALID_JSON` / `VALIDATION_ERROR` | JSON 格式错误或参数校验未通过 |
| `400` | `INVALID_CURSOR` | 分页游标 `cursor` 格式非法 |
| `400` | `WEAK_CREDENTIALS` | 生产环境管理员首次改密时仍使用 `admin` 或密码不足 8 位 |
| `400` | `OIDC_NOT_CONFIGURED` / `OIDC_CONFIG_INCOMPLETE` | Keycloak OIDC 未启用或配置不完整 |
| `400` | `INVALID_ASSIGNEES` / `INVALID_RECIPIENT` / `INVALID_TASK_IDS` | 关联的用户或任务 ID 不存在/已禁用 |
| `401` | `UNAUTHORIZED` / `INVALID_TOKEN` | 未登录或 Access JWT 已过期 |
| `401` | `INVALID_CREDENTIALS` | 管理员账号或密码错误 |
| `401` | `NO_REFRESH_TOKEN` / `REFRESH_TOKEN_EXPIRED` | 刷新会话失效，需重新登录 |
| `403` | `ADMIN_SETUP_REQUIRED` | 生产环境管理员首次登录未修改默认账密，需先调用 `/api/auth/admin/setup-credentials` |
| `403` | `USER_DISABLED` | 账号已被管理员禁用 |
| `403` | `FORBIDDEN` | 缺少对应操作或访问权限 |
| `404` | `NOT_FOUND` / `USER_NOT_FOUND` / `TASK_NOT_FOUND` / `GRANT_NOT_FOUND` | 路由或目标资源不存在 |
| `413` | `PAYLOAD_TOO_LARGE` | 请求体超过 256KB 上限 |
| `502` | `OIDC_UNREACHABLE` / `OIDC_UPSTREAM_ERROR` / `OIDC_TOKEN_EXCHANGE_FAILED` | Keycloak 上游服务不可达或返回异常 |

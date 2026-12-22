# 图片压缩偏好按账号持久化

[English](2026-12-22-persist-image-compression.md)

## 问题与范围

编辑器设置「压缩笔记内图片」此前只保存在浏览器 `localStorage`（`edgeever.imageCompressionEnabled`），从未写入账号数据。浏览器本地存储丢失、更换浏览器或设备、访问不同来源地址时，该开关会回落到默认开启状态。正文字体、正文排版等编辑器设置已按账号保存在 `users` 表并通过 `/api/v1/me/*` 读写，本次沿用同一模式。

范围为 Web/桌面共用工作区：新增可空列 `users.image_compression_enabled` 与 `GET/PUT /api/v1/me/image-compression`；工作区启动时读取账号值，切换时写回，`localStorage` 继续作为即时缓存、离线回退与独立笔记窗口同步通道。演示模式、无账号会话（禁用认证、API Token）与旧版本服务端保留现有本地行为；移动端与 iOS 不在本次变更内。

## 允许变更与验收

1. 新增 `migrations/0126_user_image_compression.sql`，只增不改，为 `users` 增加可空 INTEGER 列 `image_compression_enabled`：`NULL` 表示未设置（默认开启）、`1` 开启、`0` 关闭。D1、自托管 SQLite 与桌面 sidecar 共用 `migrations/`。
2. 新增 `GET/PUT /api/v1/me/image-compression`：`PUT` 接收 `{ imageCompressionEnabled: boolean }` 并返回同结构；`GET` 返回 `boolean | null`。仅交互式账号会话可用，无 `actorId` 返回 403 `image_compression_unavailable`，演示模式写入返回 403 `demo_mode_restricted`，用户不存在返回 404。每次请求仅一行 SELECT/UPDATE。
3. Web 工作区在挂载时读取服务端值并同步写入本地缓存；服务端为 `null` 且本地已有显式选择时自动上传迁移；请求失败保持本地值。切换时先更新本地缓存并乐观生效，再异步 PUT；过期响应不得覆盖更新后的选择；其他标签页通过既有 `storage` 事件同步。演示模式不访问服务端。
4. 新增 API 契约测试、客户端端点用例与本地偏好辅助函数用例，并通过类型检查与 Web 构建。

## 边界、风险与回滚

- 价值：开关跟随账号保存，重新部署、清缓存、换浏览器或设备后都能恢复用户选择。
- 影响范围：一条可空列迁移、两个轻量接口、工作区启动一次 GET 与切换一次 PUT；不改变上传压缩逻辑、笔记数据或其他设置。
- 最坏后果：迁移失败会阻塞部署（SQLite/D1 对可空 ADD COLUMN 兼容，代码中没有 `SELECT * FROM users`）；多设备同时修改为 last-write-wins；离线切换未同步成功时，联网重载会以服务端旧值覆盖本地乐观值。
- 回滚：回退代码即可；遗留可空列对旧代码无害，无需回滚迁移。

## 实现与验证结论

- `apps/api/src/me-preference-routes.ts` 提供接口并在 `apps/api/src/index.ts` 注册；`packages/shared` 增加 schema/类型；`packages/client` 增加读取与更新方法；`apps/web` 的 `useWorkspacePreferences` 负责加载、迁移、保存与跨标签页同步。
- `bun test apps/api/src/me-preference-routes.test.mjs`：6 项通过，覆盖空值读取、写入持久化、账号隔离、演示模式 403、无账号/Token 会话 403、请求体校验 400 与缺失用户 404。
- `bun test packages/client/src/index.test.mjs`（219 项）、`bun test apps/web/src/lib/app-helpers.test.mjs`（103 项）、`bun test apps/api/src/share-routes.test.mjs apps/api/src/user-routes.test.mjs`（60 项）通过。
- `bun run typecheck` 与 `bun run build:web` 通过。
- 本地自托管 Bun/SQLite 实测：新库自动应用 `0126`；`GET` 返回 `null` → `PUT false` 后数据库为 `0` → 停止并重启服务后 `GET` 仍为 `false` → `PUT true` 后数据库为 `1`。
- 未验证：真实 Cloudflare Workers Builds 部署及远程 D1、浏览器页面手动切换流程、桌面 sidecar `cargo test`、移动端/iOS；本次未部署服务端或发布客户端。
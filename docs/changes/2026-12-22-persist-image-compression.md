# Persist the image compression preference per account

[简体中文](2026-12-22-persist-image-compression.zh-CN.md)

## Problem and scope

The editor setting "Compress note images" was stored only in browser `localStorage` (`edgeever.imageCompressionEnabled`) and never written to account data. Losing browser storage, switching browsers or devices, or visiting a different origin falls back to the default enabled state. Editor settings such as note body font and note typography are already stored per account in the `users` table through `/api/v1/me/*`; this change follows the same pattern.

The scope is the shared Web/desktop workspace: add a nullable `users.image_compression_enabled` column and `GET/PUT /api/v1/me/image-compression`; load the account value on workspace startup and write it back on toggle, while `localStorage` remains the immediate cache, offline fallback and note-window sync channel. Demo mode, accountless sessions (disabled auth, API tokens) and older servers keep the existing local behavior. Mobile and iOS are out of scope.

## Allowed changes and acceptance

1. Add `migrations/0126_user_image_compression.sql` (additive only) adding a nullable INTEGER column `users.image_compression_enabled`: `NULL` means unset (default enabled), `1` enabled, `0` disabled. D1, self-hosted SQLite and the desktop sidecar share `migrations/`.
2. Add `GET/PUT /api/v1/me/image-compression`: `PUT` accepts `{ imageCompressionEnabled: boolean }` and echoes it; `GET` returns `boolean | null`. Only interactive account sessions are allowed: a missing `actorId` returns 403 `image_compression_unavailable`, demo-mode writes return 403 `demo_mode_restricted`, and a missing user returns 404. Each request performs one single-row SELECT or UPDATE.
3. The Web workspace loads the server value on mount and mirrors it into the local cache; when the server value is `null` and this browser has an explicit local choice, it uploads that choice as a migration; failed requests keep the local value. Toggling updates the local cache and applies optimistically before an async PUT; stale responses must not override a newer choice; other tabs stay in sync through the existing `storage` event. Demo mode does not call the server.
4. Add API contract tests, client endpoint cases and local preference helper cases, and pass typecheck and the Web build.

## Boundaries, risks and recovery

- Benefit: the toggle follows the account, so choices survive redeploys, cleared storage, and browser or device changes.
- Impact: one nullable-column migration, two lightweight endpoints, one startup GET and one PUT per toggle; upload compression logic, note data and other settings are unchanged.
- Worst case: a failed migration blocks deployment (SQLite/D1 support nullable ADD COLUMN, and no code does `SELECT * FROM users`); concurrent edits from multiple devices are last-write-wins; an offline toggle that fails to sync is replaced by the older server value on the next successful load.
- Rollback: revert the code; the leftover nullable column is harmless to older code and needs no migration rollback.

## Implementation and verification

- `apps/api/src/me-preference-routes.ts` provides the endpoints and is registered in `apps/api/src/index.ts`; `packages/shared` adds the schema/type; `packages/client` adds the read and update methods; `apps/web`'s `useWorkspacePreferences` handles loading, migration, saving and cross-tab sync.
- `bun test apps/api/src/me-preference-routes.test.mjs`: 6 passed, covering null reads, persisted writes, per-account isolation, demo-mode 403, accountless/token-session 403, request body validation 400 and missing-user 404.
- `bun test packages/client/src/index.test.mjs` (219), `bun test apps/web/src/lib/app-helpers.test.mjs` (103) and `bun test apps/api/src/share-routes.test.mjs apps/api/src/user-routes.test.mjs` (60) passed.
- `bun run typecheck` and `bun run build:web` passed.
- Local self-hosted Bun/SQLite check: a fresh database applied `0126`; `GET` returned `null` → `PUT false` stored `0` → after stopping and restarting the server `GET` returned `false` → `PUT true` stored `1`.
- Not verified: a real Cloudflare Workers Builds deployment and remote D1, manual browser toggle flow, desktop sidecar `cargo test`, mobile and iOS. No server was deployed and no client was released by this change.
# n8n Agent Chat Lite

Self-hosted, single-user chat frontend for n8n webhook agents, built on top of [`blrchen/chatgpt-lite`](https://github.com/blrchen/chatgpt-lite).

> **Deployment status:** Preparation & verification only (Checkpoint 4). Do not expose to the public internet without a TLS reverse proxy and explicit owner approval.

## Key Capabilities

- **n8n Server-Side Adapter (`POST /api/chat`):** The Next.js server acts as a single proxy to allowlisted n8n webhooks. Webhook URLs, auth headers, and secrets live exclusively on the server (`N8N_AGENTS_CONFIG_PATH` / `N8N_AGENTS_JSON` + env secrets).
- **Per-Chat Session Isolation:** Each chat creates and persists its own server-generated `sessionId`. Opening a new chat or running `Clear history` rotates `sessionId` and cancels/guards against stale in-flight replies.
- **Persistent SQLite Storage (`node:sqlite` + WAL):** Chats, messages, `reply_to_message_id` links, and persistent login rate-limit buckets are stored in SQLite on a Docker volume (`/data/chat.sqlite`), with cursor pagination.
- **Fail-Closed Single-User Auth (`AUTH_MODE=local`):** Protects all pages and `/api/*` routes (except `/api/health`, `/api/auth/login`, `/api/auth/logout`) with scrypt password hashing, HMAC-SHA256 `HttpOnly` session cookies, Same-Origin/Referer CSRF checks, and persistent per-IP login rate limiting.
- **Targeted Hebrew & RTL Support:** Preserves the original ChatGPT Lite layout, Pinned/Recent sidebar, themes, and controls while supporting RTL/mixed-direction text (`dir="auto"`).
- **Idempotency & Unknown-State Guard:** No automatic retries on ambiguous outcomes (`timeout`, `5xx`, network drop, or `abort`); agents default to `idempotencyVerified: false` until verified end-to-end.

## Quick Start (Isolated Local Verification with Mock Webhook)

1. Copy `.env.example` to `.env` (outside Git; `chmod 600 .env`) and fill:
   - `APP_AUTH_PASSWORD_HASH` via `node scripts/hash-password.mjs`
   - `APP_SESSION_SECRET` via `openssl rand -base64 32`
   - `APP_COOKIE_SECURE=false` **only** for isolated `http://127.0.0.1` testing (must be `true` behind TLS)
2. Prepare a runtime `agents.json` outside Git from `config/agents.example.json` and mount it read-only in `docker-compose.yml` (or set `N8N_AGENTS_JSON`).
3. Build and start with Docker Compose:

```bash
docker compose build
docker compose up -d app
curl -fsS http://127.0.0.1:3000/api/health
```

> **Security Warning:** `docker-compose.yml` binds `127.0.0.1:3000:3000` only. Never expose port `3000` directly on `0.0.0.0` to the internet; always terminate TLS and enforce proxy headers (`X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Host`) in a reverse proxy.

## Local Development

1. Install Node.js 22+.
2. Install dependencies: `npm ci`.
3. Configure `.env.local` (never commit `.env*` other than `.env.example`).
4. Run `npm run dev` or validate with:

```bash
npx tsc --noEmit
npm run lint
npm run build
```

## Documentation & Operations

- [Product Requirements (HE)](./docs/PRODUCT_REQUIREMENTS_HE.md)
- [Deployment Readiness Checklist, Reverse Proxy, Startup & Rollback (HE)](./docs/DEPLOYMENT_CHECKLIST_HE.md)
- [SQLite WAL-Safe Backup & Restore (HE)](./docs/BACKUP_RESTORE_HE.md)
- [Environment Template](./.env.example) & [Agents Allowlist Example](./config/agents.example.json)

## Acknowledgments & License

- Built on [`blrchen/chatgpt-lite`](https://github.com/blrchen/chatgpt-lite) and [`blrchen/chatgpt-minimal`](https://github.com/blrchen/chatgpt-minimal), licensed under the [MIT License](./LICENSE).
- Theme presets from [tweakcn](https://github.com/jnsahaj/tweakcn).

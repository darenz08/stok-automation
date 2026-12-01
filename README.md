# HOME DIGITAL — ChatGPT Claim Center

Production-oriented digital entitlement inventory, claim token, and customer claim management platform for authorized ChatGPT access fulfillment (off-platform verified payment).

> **Compliance Notice:** HOME DIGITAL is an independent digital entitlement fulfillment portal. It is **not** an official OpenAI website and does **not** include any payment gateway, QRIS, wallet, deposit, or marketplace. It strictly forbids storing or distributing shared ChatGPT passwords, session cookies, or OTPs.

## Architecture (Modular Monolith)

- **`apps/web`** — Next.js App Router (12-module Admin Dashboard + Customer Claim Portal + REST API)
- **`apps/telegram-bot`** — Optional, disabled-by-default `grammY` Telegram Admin Bot sharing `@home-digital/core` + Transactional Outbox worker
- **`packages/database`** — Prisma ORM schema (16 core domain models + PostgreSQL rate limit & Telegram deduplication), migrations, and seed
- **`packages/core`** — Shared domain services (Auth, Products, Inventory, FIFO Token Reservation, Atomic Customer Claim, Warranty/Replacement, Notification Outbox, Audit Logs, Health)
- **`packages/security`** — Argon2id, AES-256-GCM, 256-bit CSPRNG tokens, SHA-256 hashing, HMAC claim receipts, RFC 6238 TOTP 2FA, prohibited-credential compliance guard
- **`packages/validation`** — Shared Zod schemas
- **`packages/config`** — Validated environment config, Asia/Jakarta (WIB) formatters, redacting logger, RBAC permissions
- **`infrastructure/`** — Dockerfiles, Nginx & Caddy reverse proxy templates
- **`scripts/`** — Encrypted PostgreSQL backup/restore, VPS pre-deployment audit, secret scanner
- **`tests/`** — Vitest unit/integration tests and Playwright E2E tests

## Quick Start (Local Development)

1. Copy `.env.example` to `.env` and fill in strong random secrets (`ENCRYPTION_KEY_HEX`, `SESSION_SECRET`, `RECEIPT_SECRET`).
2. Start the isolated local PostgreSQL 16 container (port `5439`):
   ```bash
   docker compose up -d postgres
   ```
3. Install dependencies, generate Prisma Client, run migrations, and seed:
   ```bash
   npm install
   npm run db:generate
   npm run db:migrate:dev
   npm run db:seed
   ```
4. Run the Web Dashboard & Customer Claim Portal (`http://localhost:3100`):
   ```bash
   npm run dev:web
   ```
5. Open `/admin` to manage stock, issue tokens, review claims and manage warranties. The web server releases expired reservations every minute. With `TELEGRAM_BOT_ENABLED=false`, start only web and PostgreSQL. The bot remains available under the optional `telegram` Compose profile.

## Verification Commands

- `npm run security:scan` — Scan repository for leaked secrets
- `npm run typecheck` — TypeScript check across all 7 workspaces
- `npm test` — Vitest unit & integration test suite (including concurrency race-condition & idempotency tests)
- `npm run build` — Production build for Web & Telegram Bot
- `npm run test:e2e` — Playwright end-to-end tests (requires running web server)

## Documentation

- [Architecture & Threat Model](docs/ARCHITECTURE.md)
- [VPS Deployment, Backup, Restore & Rollback Guide](docs/DEPLOYMENT_AND_RECOVERY.md)

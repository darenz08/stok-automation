# HOME DIGITAL — Portal Klaim Produk Digital

Admin dashboard and customer portal for managing digital inventory, issuing claim codes, and fulfilling authorized digital products.

> **Compliance Notice:** HOME DIGITAL is an independent digital entitlement fulfillment portal. It is **not** an official OpenAI website and does **not** include any payment gateway, QRIS, wallet, deposit, or marketplace. It strictly forbids storing or distributing shared ChatGPT passwords, session cookies, or OTPs.

## Architecture (Modular Monolith)

- **`apps/web`** — Next.js App Router (12-module Admin Dashboard + Customer Claim Portal + REST API)
- **`packages/database`** — Prisma ORM schema (16 core domain models + PostgreSQL rate limit), migrations, and seed
- **`packages/core`** — Shared domain services (Auth, Products, Inventory, FIFO Token Reservation, Atomic Customer Claim, Warranty/Replacement, Notification Outbox, Audit Logs, Health)
- **`packages/security`** — Argon2id, AES-256-GCM, CSPRNG tokens, SHA-256 hashing, HMAC claim receipts, RFC 6238 TOTP 2FA, prohibited-credential compliance guard
- **`packages/validation`** — Shared Zod schemas
- **`packages/config`** — Validated environment config, Asia/Jakarta (WIB) formatters, redacting logger, RBAC permissions
- **`infrastructure/`** — Dockerfiles, Nginx & Caddy reverse proxy templates
- **`scripts/`** — Encrypted PostgreSQL backup/restore, VPS pre-deployment audit, secret scanner
- **`tests/`** — Vitest unit/integration tests and Playwright E2E tests

## Quick Start (Local Development)

Use Node.js 22.12 or later in the Node.js 22 LTS series, npm, and Docker Compose.

1. Copy `.env.example` to `.env` and fill in strong random secrets (`ENCRYPTION_KEY_HEX`, `SESSION_SECRET`, `RECEIPT_SECRET`).
2. Start the isolated local PostgreSQL 16 container (port `5439`):
   ```bash
   docker compose up -d postgres
   ```
3. Install dependencies, generate Prisma Client, run migrations, and seed:
   ```bash
   npm ci
   npm run db:generate
   node --env-file=.env node_modules/prisma/build/index.js migrate deploy --config packages/database/prisma.config.ts
   node --env-file=.env node_modules/tsx/dist/cli.mjs packages/database/prisma/seed.ts
   ```
4. Run the Web Dashboard & Customer Claim Portal (`http://localhost:3100`):
   ```bash
   node --env-file=.env node_modules/next/dist/bin/next dev apps/web -p 3100 --webpack
   ```
5. Open `/admin` to manage stock, issue tokens, review claims and manage warranties. The web server releases expired reservations every minute.

On Windows, `start.bat` can launch the database and web server after dependencies, Prisma migrations and the initial admin seed are ready.

## Upload to GitHub

Use Git from the project folder. Include the source, lockfile, `.env.example`, logo, Prisma schema, and migration files. Keep local `.env` copies, dependency folders, test output, database backups, and application logs on your machine.

## Verification Commands

- `npm run security:scan` — Scan repository for leaked secrets
- `npm run typecheck` — TypeScript check across all workspaces
- `npm test` — Vitest unit & integration test suite (including concurrency race-condition & idempotency tests)
- `npm run build` — Production build for the website
- `npm run test:e2e` — Playwright end-to-end tests (requires running web server)

## Documentation

- [Architecture & Threat Model](docs/ARCHITECTURE.md)
- [VPS Deployment, Backup, Restore & Rollback Guide](docs/DEPLOYMENT_AND_RECOVERY.md)

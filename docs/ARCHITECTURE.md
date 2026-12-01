# Phase 0 — Architecture, Risk Audit & System Design

## HOME DIGITAL — ChatGPT Claim Center

### 1. Executive Summary & Scope Boundaries

**HOME DIGITAL — ChatGPT Claim Center** is a production-oriented, modular-monolith digital entitlement inventory and claim management platform dedicated to authorized ChatGPT access fulfillment (where payment is verified off-platform by an administrator).

#### Non-Negotiable Compliance & Security Boundaries
- **No payments/marketplace:** No payment gateway, QRIS, Telegram Stars, wallet, deposit, cart, or checkout flow.
- **No unauthorized credential sharing:** Never store or distribute shared ChatGPT passwords, session cookies, OTPs, or unauthorized account credentials.
- **Authorized activation only:** Fulfillment supports official/authorized mechanisms only (e.g., workspace/team invite link, official redemption code/voucher, or admin-assisted official seat provisioning via `PENDING_ACTIVATION` -> `COMPLETED` workflow).
- **No false affiliation:** UI and copy clearly represent **HOME DIGITAL** as an independent fulfillment portal, not an official OpenAI service.
- **Single source of truth:** PostgreSQL (via Prisma ORM) handles transactional state, row-level locking (`SELECT ... FOR UPDATE`), rate limiting, and the transactional notification outbox. No Redis or unnecessary microservices.

---

### 2. Local Environment Audit

| Component | Detected Version / Status | Notes |
| --- | --- | --- |
| OS | Windows | PowerShell shell |
| Node.js | `v26.13.0` | Compatible with modern TypeScript/Next.js |
| npm | `11.20.0` | Native npm workspaces used for monorepo |
| Git | `2.56.0` | Available |
| Docker Engine | `29.9.3` (Running) | Used for local PostgreSQL 16 & Compose testing |
| Docker Compose | `v5.7.0` | Isolated project name, network, and volumes |

---

### 3. Monorepo Architecture (Modular Monolith)

```text
.
├── apps/
│   ├── web/                # Next.js App Router (Admin Dashboard + Customer Claim Portal + API Routes)
│   └── telegram-bot/       # Independent grammY Telegram Admin Bot sharing @home-digital/core
├── packages/
│   ├── config/             # Environment validation (Zod), constants, Asia/Jakarta timezone helpers
│   ├── database/           # Prisma schema, migrations, seed, typed PrismaClient singleton
│   ├── security/           # Argon2id, AES-256-GCM, SHA-256 token hashing, CSPRNG, TOTP 2FA, CSRF, rate limiter
│   ├── validation/         # Shared Zod schemas for inventory, tokens, claims, warranty, auth, settings
│   └── core/               # Shared domain services (Inventory, Token, Claim, Warranty, Notification, Audit, Health)
├── infrastructure/         # Dockerfiles, Nginx/Caddy reverse proxy templates, backup/restore scripts
├── scripts/                # Operational scripts (env audit, backup, restore, secret scan)
├── tests/                  # Vitest unit/integration tests & Playwright E2E tests
├── docs/                   # Architecture, deployment, VPS audit, recovery, readiness docs
└── .github/workflows/      # CI pipeline (lint, typecheck, test, build, secret/dependency scan)
```

---

### 4. Core Domain State Machines

#### InventorySlot Status
`AVAILABLE` -> `RESERVED` (atomic on token creation) -> `CLAIMED` (atomic on customer POST claim)
- `RESERVED` -> `AVAILABLE` (on token expiry/revocation via reservation release)
- `AVAILABLE` -> `EXPIRED` | `DISABLED`
- `CLAIMED` -> `REPLACED` (when replaced via Warranty & Replacement; never hard-deleted)

#### ClaimToken Status
`ACTIVE` -> `CLAIMED` | `EXPIRED` | `REVOKED`
- Minimum 128-bit (we use 256-bit / 32-byte) CSPRNG raw token.
- Only `SHA-256(rawToken)` is stored in `ClaimToken.tokenHash` + a non-sensitive short `tokenPrefix` for search/display.
- Plaintext token is returned **once** at creation time and never stored or logged.

#### ClaimTransaction & ActivationRequest
- `GET /claim/[token]` or `GET /api/claim/lookup` is **strictly read-only** (never mutates stock or reservation; safe against link previews, bots, and refreshes).
- `POST /api/claim/redeem` requires explicit user action + idempotency key + `SELECT ... FOR UPDATE` row-level locking inside a Serializable/ReadCommitted DB transaction:
  - Validates token hash, status (`ACTIVE`), expiration, active `StockReservation` rows, and `InventorySlot` rows (`RESERVED`).
  - If the product requires admin-assisted official activation (`activationMode = ADMIN_ASSISTED`), creates `ActivationRequest` with status `PENDING_ACTIVATION` and clearly informs the customer that admin action is required (never falsely claiming activation succeeded).
  - If the product provides an authorized self-service voucher/invite link (`activationMode = SELF_SERVICE`), decrypts the AES-256-GCM encrypted fulfillment payload only inside the authorized claim session and returns it.
  - Issues an HttpOnly, Secure, SameSite=Lax customer claim receipt cookie (`hd_claim_receipt`) scoped to that claim transaction so page refreshes reopen the exact same claim result without consuming new stock.

---

### 5. Threat Model & Risk Mitigations

| Risk / Threat | Mitigation |
| --- | --- |
| Double-claim / Race condition | PostgreSQL transaction with `SELECT ... FOR UPDATE`, unique constraint on `(claimTokenId)` in `ClaimTransaction`, and idempotency key enforcement. |
| Token leakage in URLs, Referrer, Logs | `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, strict CSP, redacting logger, hash-only storage, and POST-body token submission for redemption. |
| Link preview bots consuming tokens | `GET` endpoints never mutate state; redemption requires intentional `POST` action. |
| Admin account takeover | Argon2id password hashing, TOTP 2FA (mandatory option + recovery/setup flow), HttpOnly/Secure/SameSite=Strict sessions stored as hashed tokens in `AdminSession`, brute-force lockout, and session revocation. |
| Telegram bot spoofing | Strict `TelegramAdmin.telegramUserId` numeric ID whitelist + private chat (`chat.type === 'private'`) enforcement + RBAC. Never trust `@username`. |
| Telegram API outage blocking claims | Transactional `NotificationOutbox` written inside DB; background dispatcher delivers with exponential backoff and deduplication. Telegram failures never roll back claims. |
| Unauthorized warranty abuse | Max replacement limit per claim, mandatory reason + admin actor + original claim reference + audit log, distinct local revocation vs external provider status. |
| Production VPS collision | Isolated Docker Compose project name (`home-digital-claim`), dedicated bridge network, dedicated PostgreSQL volume, non-conflicting internal ports, and pre-deployment VPS audit checklist. |

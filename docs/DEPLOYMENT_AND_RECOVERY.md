# Deployment, Backup, Restore & Rollback Guide

## HOME DIGITAL — ChatGPT Claim Center

### 1. Pre-Deployment VPS Audit (Mandatory — Non-Destructive)

Before deploying to Tencent VPS, run the read-only audit script to confirm zero port, container, volume, or network collisions with existing services:

```bash
bash scripts/vps-predeploy-audit.sh
```

Verify:
- Ports `127.0.0.1:3100` (web) and `127.0.0.1:5439` (postgres) are free.
- No existing container uses `hd_claim_postgres`, or `hd_claim_web`.
- No existing Docker network uses `hd_claim_net` or volume `hd_claim_pgdata`.
- **Never** run global `docker system prune` or stop/restart unrelated containers.

---

### 2. GitHub Private Repository & VPS Staging/Production Deployment

1. Push repository to a **Private GitHub Repository** (verify `.env` and `backups/` are never tracked).
2. On the VPS, clone into an isolated directory (e.g., `/opt/home-digital-claim-center`):
   ```bash
   git clone git@github.com:<your-org>/home-digital-claim-center.git /opt/home-digital-claim-center
   cd /opt/home-digital-claim-center
   ```
3. Create `.env` from `.env.example` with strong production secrets:
   - `NODE_ENV=production`
   - `COOKIE_SECURE=true`
   - `APP_URL=https://claim.yourdomain.com`
   - `ENCRYPTION_KEY_HEX=$(openssl rand -hex 32)`
   - `SESSION_SECRET=$(openssl rand -hex 32)`
   - `RECEIPT_SECRET=$(openssl rand -hex 32)`
   - `POSTGRES_PASSWORD=$(openssl rand -hex 24)`
   - `BACKUP_ENCRYPTION_PASSPHRASE=$(openssl rand -hex 24)`
4. Build on CI or a separate machine for the VPS architecture. Tag and transfer the runner image (or publish it to your private registry). Set `HD_WEB_IMAGE` to the transferred image tag or registry digest.
   ```bash
   docker build -f infrastructure/docker/Dockerfile.web -t home-digital-claim-web:local .
   ```
5. On the VPS start PostgreSQL, then run migrations from a checkout with the matching lockfile and Prisma CLI (on a maintenance machine with private access to this database). Set its `DATABASE_URL` to this project's PostgreSQL and back up existing data first. Run the seed only for a new installation. Finally start the prebuilt web image on the VPS.
   ```bash
   docker compose up -d postgres
   # Maintenance checkout
   npm run db:migrate:deploy
   # VPS
   docker compose up -d --no-build web
   ```
6. Configure Cloudflare DNS (`A` record -> VPS IP, Proxied, SSL/TLS mode **Full (Strict)**) and attach the isolated Nginx or Caddy config from `infrastructure/reverse-proxy/` **only after confirming existing proxy configs remain untouched**.
7. Verify health:
   ```bash
   curl -fsS http://127.0.0.1:3100/api/health
   ```

---

### 3. Encrypted Database Backup & Restore

#### Automated Daily Backup (Cron on VPS)
```bash
chmod +x scripts/backup-db.sh scripts/restore-db.sh
# Example crontab (02:00 UTC daily):
# 0 2 * * * cd /opt/home-digital-claim-center && set -a && source .env && set +a && ./scripts/backup-db.sh >> /var/log/hd_claim_backup.log 2>&1
```

#### Restore Procedure
```bash
cd /opt/home-digital-claim-center
set -a && source .env && set +a
docker compose stop web
./scripts/restore-db.sh ./backups/hd_claim_YYYYMMDDTHHMMSSZ.sql.gz.enc
docker compose start web
```

---

### 4. Rollback Procedure

1. Identify the last known-good Git commit SHA: `git log -n 5 --oneline`
2. Check out the previous tag/commit: `git checkout <good-sha>`
3. Rebuild and restart only this project's containers:
   ```bash
   docker compose up -d --build web
   ```
4. If a database schema rollback is required, restore the pre-deploy encrypted backup using `scripts/restore-db.sh`.

#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# HOME DIGITAL — Authenticated & Encrypted PostgreSQL Backup Script
# Encrypt-then-MAC: pg_dump -> gzip -> OpenSSL AES-256-CBC (PBKDF2 200k)
#                   + keyed HMAC-SHA256 (.hmac) + SHA-256 checksum (.sha256)
# =============================================================================

CONTAINER_NAME="${POSTGRES_CONTAINER:-hd_claim_postgres}"
DB_NAME="${POSTGRES_DB:-home_digital_claim}"
DB_USER="${POSTGRES_USER:-hd_claim_user}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
PASSPHRASE="${BACKUP_ENCRYPTION_PASSPHRASE:-}"

if [[ -z "$PASSPHRASE" ]]; then
  echo "ERROR: BACKUP_ENCRYPTION_PASSPHRASE is required." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/hd_claim_${TIMESTAMP}.sql.gz.enc"

echo "[$(date -u -Iseconds)] Starting authenticated encrypted backup to ${OUT_FILE}..."

docker exec "$CONTAINER_NAME" pg_dump -U "$DB_USER" -d "$DB_NAME" --no-owner --no-acl \
  | gzip -9 \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_ENCRYPTION_PASSPHRASE -out "$OUT_FILE"

chmod 600 "$OUT_FILE"

# Cryptographic authenticity & integrity tag (Encrypt-then-MAC)
openssl dgst -sha256 -hmac "$PASSPHRASE" "$OUT_FILE" | awk '{print $NF}' > "${OUT_FILE}.hmac"
chmod 600 "${OUT_FILE}.hmac"
sha256sum "$OUT_FILE" > "${OUT_FILE}.sha256"

# Rotate old backups safely (only matching hd_claim_*.enc*)
find "$BACKUP_DIR" -maxdepth 1 -type f -name 'hd_claim_*.sql.gz.enc*' -mtime +"$RETENTION_DAYS" -delete

echo "[$(date -u -Iseconds)] Authenticated encrypted backup completed: ${OUT_FILE}"

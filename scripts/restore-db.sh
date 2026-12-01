#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# HOME DIGITAL — Authenticated Encrypted PostgreSQL Restore Script
# Verifies keyed HMAC-SHA256 BEFORE decrypting (Encrypt-then-MAC).
# Usage: BACKUP_ENCRYPTION_PASSPHRASE=... ./scripts/restore-db.sh <backup.sql.gz.enc>
# =============================================================================

BACKUP_FILE="${1:-}"
CONTAINER_NAME="${POSTGRES_CONTAINER:-hd_claim_postgres}"
DB_NAME="${POSTGRES_DB:-home_digital_claim}"
DB_USER="${POSTGRES_USER:-hd_claim_user}"
PASSPHRASE="${BACKUP_ENCRYPTION_PASSPHRASE:-}"

if [[ -z "$BACKUP_FILE" || ! -f "$BACKUP_FILE" ]]; then
  echo "Usage: $0 <path-to-backup.sql.gz.enc>" >&2
  exit 1
fi

if [[ -z "$PASSPHRASE" ]]; then
  echo "ERROR: BACKUP_ENCRYPTION_PASSPHRASE is required." >&2
  exit 1
fi

if [[ ! -f "${BACKUP_FILE}.hmac" ]]; then
  echo "ERROR: Missing HMAC authentication tag (${BACKUP_FILE}.hmac). Refusing unauthenticated restore." >&2
  exit 1
fi

EXPECTED_HMAC="$(cat "${BACKUP_FILE}.hmac")"
ACTUAL_HMAC="$(openssl dgst -sha256 -hmac "$PASSPHRASE" "$BACKUP_FILE" | awk '{print $NF}')"
if [[ "$EXPECTED_HMAC" != "$ACTUAL_HMAC" ]]; then
  echo "ERROR: HMAC verification FAILED! Backup file may be corrupted or tampered with." >&2
  exit 1
fi
echo "HMAC-SHA256 authenticity check PASSED."

if [[ -f "${BACKUP_FILE}.sha256" ]]; then
  sha256sum -c "${BACKUP_FILE}.sha256"
fi

echo "[$(date -u -Iseconds)] Restoring ${BACKUP_FILE} into ${CONTAINER_NAME}/${DB_NAME}..."
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE -in "$BACKUP_FILE" \
  | gunzip \
  | docker exec -i "$CONTAINER_NAME" psql -U "$DB_USER" -d "$DB_NAME" --set ON_ERROR_STOP=1

echo "[$(date -u -Iseconds)] Restore completed successfully."

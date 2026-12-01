#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# HOME DIGITAL — Non-Destructive Pre-Deployment VPS Audit
# Run on Tencent VPS before deploying to verify isolation and zero collisions.
# =============================================================================

echo "=== 1. System Resources (CPU / RAM / Disk) ==="
nproc || true
free -h || true
df -h / || true

echo ""
echo "=== 2. Listening Ports (check 3100 and 5439 are free) ==="
ss -tulpn | grep -E ':(80|443|3100|5432|5439)\b' || echo "No conflicts found on checked ports."

echo ""
echo "=== 3. Running Docker Containers & Networks (read-only) ==="
docker ps --format "table {{.Names}}\t{{.Status}}\t{{.Ports}}" || true
docker network ls || true

echo ""
echo "=== 4. Reverse Proxy Detection ==="
which nginx caddy traefik 2>/dev/null || echo "No standard reverse proxy binary found in PATH."

echo ""
echo "Audit complete. Verify no port/container/network conflicts before running docker compose up -d."

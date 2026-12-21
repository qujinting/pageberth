#!/usr/bin/env bash
# 对已经构建并加载到本机 Docker 的镜像做一次一次性的端到端冒烟。
#
#   PAGEBERTH_IMAGE=pageberth:ci bash deploy/docker/smoke-test.sh
#
# 使用独立的 Compose 项目名、数据卷与端口，不接触日常使用的 pageberth-data。
# 覆盖：Compose 配置、等待 healthy、初始化管理员、重启后会话仍有效、backup.js。
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/deploy/docker/compose.yaml"
IMAGE="${PAGEBERTH_IMAGE:-pageberth:ci}"
PORT="${PAGEBERTH_SMOKE_PORT:-13210}"
ORIGIN="http://127.0.0.1:${PORT}"
SMOKE_ID="${GITHUB_RUN_ID:-local}-$$"
PROJECT="pageberth-smoke-${SMOKE_ID}"
VOLUME="pageberth-smoke-${SMOKE_ID}"
TMP_DIR="$(mktemp -d)"
COOKIE_JAR="$TMP_DIR/cookies.txt"
RESPONSE_BODY="$TMP_DIR/response.json"

export PAGEBERTH_IMAGE="$IMAGE"
export PAGEBERTH_PORT="$PORT"
export PAGEBERTH_BIND="127.0.0.1"
export PUBLIC_ORIGIN="$ORIGIN"
export PAGEBERTH_DATA_VOLUME="$VOLUME"
export BACKUP_INTERVAL_SECONDS=86400
# 冒烟期间不让守护进程自动备份，由下面显式执行 backup.js。
export BOOT_DELAY_SECONDS=3600

compose() {
  docker compose -p "$PROJECT" -f "$COMPOSE_FILE" "$@"
}

cleanup() {
  local rc=$?
  if ((rc != 0)); then
    echo "[smoke] failed; recent container logs:" >&2
    compose logs --no-color --tail 120 app backup >&2 || true
  fi
  compose down -v --remove-orphans --timeout 15 >/dev/null 2>&1 || true
  rm -rf "$TMP_DIR"
  exit "$rc"
}
trap cleanup EXIT

wait_ready() {
  local label="$1"
  local attempt health=""
  for attempt in $(seq 1 60); do
    if health="$(curl --silent --show-error --fail "$ORIGIN/api/health" 2>/dev/null)" \
      && grep -Eq '"ok"[[:space:]]*:[[:space:]]*true' <<<"$health" \
      && grep -Eq '"db"[[:space:]]*:[[:space:]]*"ok"' <<<"$health"; then
      echo "[smoke] $label: health ok after attempt $attempt"
      return 0
    fi
    sleep 2
  done
  echo "[smoke] $label: app did not become healthy at $ORIGIN" >&2
  return 1
}

check_session() {
  local label="$1"
  local status
  status="$(curl --silent --show-error --output "$RESPONSE_BODY" --write-out '%{http_code}' \
    --cookie "$COOKIE_JAR" "$ORIGIN/api/auth/me")"
  if [[ "$status" != "200" ]] || ! grep -Eq '"email"[[:space:]]*:[[:space:]]*"smoke@example\.com"' "$RESPONSE_BODY"; then
    echo "[smoke] $label: session check failed (HTTP $status): $(cat "$RESPONSE_BODY")" >&2
    return 1
  fi
  echo "[smoke] $label: session cookie still valid"
}

echo "[smoke] image=$IMAGE origin=$ORIGIN volume=$VOLUME"
compose config --quiet

echo "[smoke] starting containers"
compose up -d --no-build --wait --wait-timeout 120
wait_ready initial

echo "[smoke] initializing the first administrator through the HTTP API"
SETUP_STATUS="$(curl --silent --show-error --output "$RESPONSE_BODY" --write-out '%{http_code}' \
  --cookie-jar "$COOKIE_JAR" \
  --header 'Content-Type: application/json' \
  --header "Origin: $ORIGIN" \
  --data '{"email":"smoke@example.com","name":"Smoke Admin","password":"pageberth-smoke-only-2026"}' \
  "$ORIGIN/api/auth/setup")"
if [[ "$SETUP_STATUS" != "201" ]]; then
  echo "[smoke] setup failed (HTTP $SETUP_STATUS): $(cat "$RESPONSE_BODY")" >&2
  exit 1
fi
grep -q 'sd_session' "$COOKIE_JAR"
check_session before-restart

echo "[smoke] restarting app container"
compose restart app >/dev/null
wait_ready after-restart
check_session after-restart

echo "[smoke] running backup.js inside the container"
BACKUP_OUTPUT="$(compose exec -T -e APP_SECRET=smoke-unused app node server-dist/backup.js)"
printf '%s\n' "$BACKUP_OUTPUT"
grep -q 'backup ok ' <<<"$BACKUP_OUTPUT"
grep -q 'users=1' <<<"$BACKUP_OUTPUT"
grep -q 'pages=1' <<<"$BACKUP_OUTPUT"
grep -q 'integrity=ok' <<<"$BACKUP_OUTPUT"

echo "[smoke] passed: compose config, health, setup, session across restart, backup"

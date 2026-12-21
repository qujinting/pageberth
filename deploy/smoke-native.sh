#!/usr/bin/env bash
# 验证 GitHub Release 产出的 linux-x64 运行包能脱离 Docker，由宿主机 Node.js 直接启动。
#
#   bash deploy/smoke-native.sh release/pageberth-0.1.0-linux-x64.tar.gz 0.1.0
#
# 面向 GitHub Actions 的 Linux x64 runner（Node.js 22+）；使用临时目录与端口，不改系统目录。
set -euo pipefail

ARCHIVE="${1:?usage: smoke-native.sh <release.tar.gz> <version>}"
VERSION="${2:?usage: smoke-native.sh <release.tar.gz> <version>}"
PORT="${PAGEBERTH_NATIVE_SMOKE_PORT:-13211}"
ORIGIN="http://127.0.0.1:${PORT}"
STAGE="$(mktemp -d)"
APP_PID=""

cleanup() {
  if [ -n "$APP_PID" ]; then
    kill "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  fi
  rm -rf "$STAGE"
}
trap cleanup EXIT

echo "[native-smoke] extracting $ARCHIVE"
tar -xzf "$ARCHIVE" -C "$STAGE"
RUNTIME="$STAGE/pageberth-${VERSION}-linux-x64"
for required in package.json dist server-dist/index.js server-dist/backup.js node_modules; do
  if [ ! -e "$RUNTIME/$required" ]; then
    echo "[native-smoke] bundle is missing $required" >&2
    exit 1
  fi
done
mkdir -p "$STAGE/data"

(
  cd "$RUNTIME"
  exec env \
    NODE_ENV=production \
    NODE_OPTIONS=--max-old-space-size=384 \
    HOST=127.0.0.1 \
    PORT="$PORT" \
    COLLAB_PORT="$((PORT + 1))" \
    DATA_DIR="$STAGE/data" \
    APP_SECRET=native-smoke-only-not-for-production \
    PUBLIC_ORIGIN="$ORIGIN" \
    COOKIE_SECURE=false \
    STORAGE_DRIVER=local \
    DIAG_ENABLED=0 \
    node server-dist/index.js
) >"$STAGE/app.log" 2>&1 &
APP_PID=$!

health=""
for _ in $(seq 1 60); do
  if health="$(curl --silent --show-error --fail "$ORIGIN/api/health" 2>/dev/null)" \
    && grep -Eq '"ok"[[:space:]]*:[[:space:]]*true' <<<"$health" \
    && grep -Fq "\"version\":\"${VERSION}\"" <<<"$health"; then
    break
  fi
  if ! kill -0 "$APP_PID" 2>/dev/null; then
    echo "[native-smoke] app exited before becoming healthy:" >&2
    cat "$STAGE/app.log" >&2
    exit 1
  fi
  sleep 0.5
done
if ! grep -Eq '"ok"[[:space:]]*:[[:space:]]*true' <<<"$health" \
  || ! grep -Fq "\"version\":\"${VERSION}\"" <<<"$health"; then
  echo "[native-smoke] health check did not report version ${VERSION}: ${health:-<empty>}" >&2
  cat "$STAGE/app.log" >&2
  exit 1
fi
echo "[native-smoke] health ok: $health"

echo "[native-smoke] running backup.js with the host Node.js runtime"
backup_output="$(
  cd "$RUNTIME"
  env \
    NODE_ENV=production \
    DATA_DIR="$STAGE/data" \
    APP_SECRET=native-smoke-only-not-for-production \
    node server-dist/backup.js
)"
printf '%s\n' "$backup_output"
grep -q 'backup ok ' <<<"$backup_output"
grep -q 'integrity=ok' <<<"$backup_output"

echo "[native-smoke] passed: native bundle starts with host Node.js, health version matches, backup integrity ok"

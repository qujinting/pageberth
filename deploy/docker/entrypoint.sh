#!/bin/sh
# Pageberth container entrypoint.
#
# Responsibilities (kept deliberately small so the script is easy to audit and fork):
#   1. Make sure the persistent data directory layout exists.
#   2. Fill in two zero-config defaults so `docker compose up -d` works on a fresh machine:
#        - APP_SECRET: generated once with a CSPRNG and stored inside the data volume.
#        - COOKIE_SECURE: derived from PUBLIC_ORIGIN when the operator did not set it explicitly.
#   3. exec the real process so Node becomes PID 1 and receives SIGTERM from `docker stop`.
set -eu

DATA_DIR="${DATA_DIR:-/app/data}"
export DATA_DIR
mkdir -p "$DATA_DIR/uploads" "$DATA_DIR/backups"

if [ -z "${APP_SECRET:-}" ]; then
  secret_file="$DATA_DIR/.app-secret"
  if [ ! -s "$secret_file" ]; then
    umask 077
    tmp="$secret_file.tmp.$$"
    node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > "$tmp"
    mv -f "$tmp" "$secret_file"
    echo "[pageberth] APP_SECRET was not provided; generated a random one and saved it to $secret_file (inside the data volume)." >&2
  fi
  APP_SECRET="$(cat "$secret_file")"
  export APP_SECRET
fi

# An HTTPS public origin needs Secure cookies; plain-HTTP local trials need non-Secure ones,
# otherwise browsers on http://<ip>:3100 silently drop the session cookie.
if [ -z "${COOKIE_SECURE:-}" ]; then
  case "${PUBLIC_ORIGIN:-http://localhost:3100}" in
    https://*) COOKIE_SECURE=true ;;
    *) COOKIE_SECURE=false ;;
  esac
  export COOKIE_SECURE
fi

echo "[pageberth] data=$DATA_DIR origin=${PUBLIC_ORIGIN:-http://localhost:3100} cookieSecure=$COOKIE_SECURE storage=${STORAGE_DRIVER:-local}" >&2

exec "$@"

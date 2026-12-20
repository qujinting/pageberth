#!/usr/bin/env bash
# Pageberth local health check — restarts the service only after two consecutive failures.
set -u
URL="http://127.0.0.1:3100/api/health"

healthy() {
  curl -fsS --max-time 5 "$URL" | grep -q '"ok":true'
}

if healthy; then
  exit 0
fi
sleep 2
if healthy; then
  exit 0
fi

logger -t superdoc-healthcheck "health endpoint failed twice; restarting superdoc"
systemctl restart superdoc
for _ in 1 2 3 4 5 6; do
  sleep 2
  if healthy; then
    logger -t superdoc-healthcheck "superdoc recovered after restart"
    exit 0
  fi
done
logger -t superdoc-healthcheck "superdoc still unhealthy after restart"
exit 1

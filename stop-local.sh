#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="$ROOT/.local-run/pids"

if [[ ! -f "$PID_FILE" ]]; then
  echo "No local Maestro'D processes recorded."
  exit 0
fi

PIDS=()
while IFS=: read -r name pid; do
  if [[ -n "${pid:-}" ]] && kill -0 "$pid" 2>/dev/null; then
    echo "Stopping $name (pid $pid)..."
    kill "$pid" 2>/dev/null || true
    PIDS+=("$pid")
  fi
done < "$PID_FILE"

# Wait up to 5s for graceful port release before returning
for _ in $(seq 1 25); do
  ALIVE=0
  for pid in "${PIDS[@]:-}"; do
    if [[ -n "${pid:-}" ]] && kill -0 "$pid" 2>/dev/null; then
      ALIVE=1
    fi
  done
  [[ "$ALIVE" -eq 0 ]] && break
  sleep 0.2
done

rm -f "$PID_FILE"
if [[ "${1:-}" == "--with-db" ]] && [[ -f "$ROOT/.local-run/pgdata/postmaster.pid" ]] && [[ -x "/opt/homebrew/opt/postgresql@16/bin/pg_ctl" ]]; then
  echo "Stopping local PostgreSQL 16..."
  /opt/homebrew/opt/postgresql@16/bin/pg_ctl -D "$ROOT/.local-run/pgdata" stop -m fast >/dev/null || true
  echo "Stopped local Maestro'D services and PostgreSQL."
else
  echo "Stopped local Maestro'D services (PostgreSQL left running; pass --with-db to stop it too)."
fi

#!/usr/bin/env bash
set -euo pipefail

# Maestro'D ThreatModeling — native local launcher (127.0.0.1 only, zero LAN LLM exposure)
# Ports:
#   PostgreSQL : 127.0.0.1:5432 (local Postgres or Docker container maestro_d_postgres)
#   API        : 127.0.0.1:8000
#   Agent      : 127.0.0.1:8081  (avoids colliding with local llama-server on :8080)
#   Sentry     : 127.0.0.1:8090
#   Frontend   : 127.0.0.1:5173  (unless --no-frontend is passed)

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$ROOT/.local-run"
VENV_DIR="$ROOT/.venv"
mkdir -p "$RUN_DIR" "$ROOT/data/diagrams"

NO_FRONTEND=0
for arg in "$@"; do
  case "$arg" in
    --no-frontend) NO_FRONTEND=1 ;;
  esac
done

# Load optional .env overrides without overriding explicit shell exports
if [[ -f "$ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT/.env"
  set +a
fi

export POSTGRES_USER="${POSTGRES_USER:-maestro}"
export POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-maestro}"
export POSTGRES_DB="${POSTGRES_DB:-maestro_d}"
export DATABASE_URL="postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@127.0.0.1:5432/${POSTGRES_DB}"
export DIAGRAM_STORAGE_PATH="$ROOT/data/diagrams"

# Stop any prior local-run processes first so we only detect external port conflicts
if [[ -f "$RUN_DIR/pids" ]]; then
  bash "$ROOT/stop-local.sh" >/dev/null 2>&1 || true
fi

API_PORT="${MAESTRO_API_PORT:-8000}"
if nc -z 127.0.0.1 "$API_PORT" 2>/dev/null; then
  echo "    Port $API_PORT is already in use by another app; switching Maestro'D API to 8005."
  API_PORT=8005
fi
AGENT_PORT="${MAESTRO_AGENT_PORT:-8081}"
SENTRY_PORT="${MAESTRO_SENTRY_PORT:-8090}"
FRONTEND_PORT="${MAESTRO_FRONTEND_PORT:-5173}"

export THREAT_API_URL="http://127.0.0.1:${API_PORT}"
export THREAT_DESIGNER_URL="http://127.0.0.1:${AGENT_PORT}"
export INFERENCE_BASE_URL="${INFERENCE_BASE_URL:-http://127.0.0.1:8080/v1}"
export LOCAL_MODEL="${LOCAL_MODEL:-qwen4-35b-a3b-m4-64k}"
export INFERENCE_API_KEY="${INFERENCE_API_KEY:-}"
export CORS_ORIGINS="${CORS_ORIGINS:-http://localhost:${FRONTEND_PORT},http://127.0.0.1:${FRONTEND_PORT}}"
export LOCAL_USER="${LOCAL_USER:-local-user}"

# Ensure Homebrew dynamic libs (pango/cairo/gobject for WeasyPrint on macOS) are visible
if [[ "$(uname -s)" == "Darwin" ]] && [[ -d "/opt/homebrew/lib" ]]; then
  export DYLD_FALLBACK_LIBRARY_PATH="/opt/homebrew/lib:${DYLD_FALLBACK_LIBRARY_PATH:-}"
fi

echo "==> Checking PostgreSQL on 127.0.0.1:5432..."
if ! nc -z 127.0.0.1 5432 2>/dev/null; then
  if [[ -x "/opt/homebrew/opt/postgresql@16/bin/pg_ctl" ]]; then
    PG_BIN="/opt/homebrew/opt/postgresql@16/bin"
    PG_DATA="$ROOT/.local-run/pgdata"
    if [[ ! -d "$PG_DATA/base" ]]; then
      echo "    Initializing local PostgreSQL 16 cluster at $PG_DATA..."
      "$PG_BIN/initdb" -D "$PG_DATA" -U "$POSTGRES_USER" --auth=trust >/dev/null
    fi
    echo "    Starting native PostgreSQL 16 on 127.0.0.1:5432..."
    "$PG_BIN/pg_ctl" -D "$PG_DATA" -l "$RUN_DIR/postgres.log" \
      -o "-h 127.0.0.1 -p 5432 -k $RUN_DIR" start >/dev/null
    for _ in $(seq 1 20); do
      if nc -z 127.0.0.1 5432 2>/dev/null; then
        break
      fi
      sleep 0.5
    done
    "$PG_BIN/createdb" -h 127.0.0.1 -p 5432 -U "$POSTGRES_USER" "$POSTGRES_DB" 2>/dev/null || true
  elif command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
    echo "    Starting PostgreSQL container (127.0.0.1:5432)..."
    docker compose -f "$ROOT/docker-compose.yml" -f "$ROOT/docker-compose.dev.yml" up -d postgres
    for _ in $(seq 1 30); do
      if nc -z 127.0.0.1 5432 2>/dev/null; then
        break
      fi
      sleep 1
    done
  else
    echo "ERROR: PostgreSQL is not listening on 127.0.0.1:5432 (install postgresql@16 or start Docker)." >&2
    exit 1
  fi
fi

if [[ ! -x "$VENV_DIR/bin/uvicorn" ]]; then
  echo "==> Creating local Python virtualenv at $VENV_DIR..."
  if command -v uv >/dev/null 2>&1; then
    uv venv --python 3.13 "$VENV_DIR"
    uv pip install --python "$VENV_DIR/bin/python" \
      -r "$ROOT/backend/api/requirements.txt" \
      -r "$ROOT/backend/agent/requirements.txt" \
      -r "$ROOT/backend/sentry/requirements.txt"
  else
    python3 -m venv "$VENV_DIR"
    "$VENV_DIR/bin/pip" install -q \
      -r "$ROOT/backend/api/requirements.txt" \
      -r "$ROOT/backend/agent/requirements.txt" \
      -r "$ROOT/backend/sentry/requirements.txt"
  fi
fi

: > "$RUN_DIR/pids"

echo "==> Starting API (http://127.0.0.1:${API_PORT})..."
(
  trap '' HUP
  cd "$ROOT/backend/api"
  exec "$VENV_DIR/bin/uvicorn" main:app --host 127.0.0.1 --port "$API_PORT" </dev/null
) >"$RUN_DIR/api.log" 2>&1 &
echo "api:$!" >> "$RUN_DIR/pids"

echo "==> Starting Agent (http://127.0.0.1:${AGENT_PORT})..."
(
  trap '' HUP
  cd "$ROOT/backend/agent"
  exec "$VENV_DIR/bin/uvicorn" main:app --host 127.0.0.1 --port "$AGENT_PORT" </dev/null
) >"$RUN_DIR/agent.log" 2>&1 &
echo "agent:$!" >> "$RUN_DIR/pids"

echo "==> Starting Sentry (http://127.0.0.1:${SENTRY_PORT})..."
(
  trap '' HUP
  cd "$ROOT/backend/sentry"
  exec "$VENV_DIR/bin/uvicorn" main:app --host 127.0.0.1 --port "$SENTRY_PORT" </dev/null
) >"$RUN_DIR/sentry.log" 2>&1 &
echo "sentry:$!" >> "$RUN_DIR/pids"

if [[ "$NO_FRONTEND" -eq 0 ]]; then
  if [[ ! -d "$ROOT/frontend/node_modules" ]]; then
    echo "==> Installing frontend dependencies..."
    (cd "$ROOT/frontend" && npm install)
  fi
  echo "==> Starting Frontend (http://127.0.0.1:${FRONTEND_PORT})..."
  VITE_FIFO="$RUN_DIR/vite.stdin"
  [[ -p "$VITE_FIFO" ]] || mkfifo "$VITE_FIFO"
  (
    trap '' HUP
    cd "$ROOT/frontend"
    export VITE_APP_ENDPOINT=""
    export VITE_SENTRY_ENABLED="true"
    export VITE_SENTRY_BASE_URL="/sentry"
    export VITE_PROXY_API_TARGET="http://127.0.0.1:${API_PORT}"
    export VITE_PROXY_SENTRY_TARGET="http://127.0.0.1:${SENTRY_PORT}"
    exec "$ROOT/frontend/node_modules/.bin/vite" --host 127.0.0.1 --port "$FRONTEND_PORT" <>"$VITE_FIFO"
  ) >"$RUN_DIR/frontend.log" 2>&1 &
  echo "frontend:$!" >> "$RUN_DIR/pids"
fi

echo "==> Waiting for API, Agent, and Sentry health..."
API_OK=0
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${API_PORT}/health" 2>/dev/null | grep -q "maestro-d-api" \
    && curl -fsS "http://127.0.0.1:${AGENT_PORT}/ping" >/dev/null 2>&1 \
    && curl -fsS "http://127.0.0.1:${SENTRY_PORT}/ping" >/dev/null 2>&1; then
    API_OK=1
    break
  fi
  sleep 0.5
done
if [[ "$API_OK" -ne 1 ]]; then
  echo "ERROR: Maestro'D API failed to start on 127.0.0.1:${API_PORT}. Check $RUN_DIR/api.log" >&2
  exit 1
fi

echo ""
echo "Maestro'D local stack is running (127.0.0.1 only):"
echo "  UI       : http://127.0.0.1:${FRONTEND_PORT}"
echo "  API      : http://127.0.0.1:${API_PORT}/health"
echo "  Agent    : http://127.0.0.1:${AGENT_PORT}/ping"
echo "  Sentry   : http://127.0.0.1:${SENTRY_PORT}/ping"
echo "  LLM      : ${INFERENCE_BASE_URL} (change anytime via 'AI Settings' in the UI)"
echo "  Logs     : $RUN_DIR/*.log"
echo "  Stop     : ./stop-local.sh"

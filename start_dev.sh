#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Starting SOLU FastAPI Backend on :8000..."
(
  cd "$ROOT_DIR/backend"
  exec ../.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
) &
BACK_PID=$!

echo "Starting SOLU Next.js Frontend on :3000..."
(
  cd "$ROOT_DIR/frontend"
  exec npm run dev
) &
FRONT_PID=$!

trap 'kill "$BACK_PID" "$FRONT_PID" 2>/dev/null || true' EXIT INT TERM
wait

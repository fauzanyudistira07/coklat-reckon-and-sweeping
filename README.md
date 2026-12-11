# SOLU — Reckon & Sweeping Dashboard Center

Implementasi full-stack (FastAPI + Next.js + MapLibre GL JS + Simulasi Live Frigate/go2rtc/EMQX/T1000-E) sesuai PRD dan Design System Figma `Reckon — Sweeping`.

## Struktur Proyek
- `backend/`: Python FastAPI (`app/main.py`, `app/db.py`, `app/simulator.py`, `app/media_gen.py`) — menyediakan REST API terautentikasi JWT, WebSocket `/ws/command`, simulasi telemetri 1 Hz, generator snapshot JPG & klip video MP4 real, serta live MJPEG stream.
- `frontend/`: Next.js App Router + TypeScript + Tailwind CSS + MapLibre GL JS + Lucide Icons (`src/app/login`, `/`, `/aerial-recon`, `/evidence`, `/personnel`, `/targets`, `/system`).
- `infra/` & `docker-compose.yml`: Blueprint stack produksi (`PostGIS`, `Redis`, `EMQX`, `Frigate stable-tensorrt + go2rtc`, `Martin PMTiles`, `Traccar`, `Caddy` auth proxy).

## Menjalankan Lokal (Development / Demo)

1. **Backend (Terminal 1):**
   ```bash
   cd backend
   ../.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
   ```
2. **Frontend (Terminal 2):**
   ```bash
   cd frontend
   npm run dev
   ```
3. Buka `http://localhost:3000` → Login dengan:
   - Callsign: `CMD-ALPHA-01`
   - Password: `solu2026`

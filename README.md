# Sanjivni

Offline-first, real-time geospatial disaster response, survival and healthcare logistics platform.

- **Mobile**: React Native + Expo SDK 58 (Expo Go compatible), Expo Router, NativeWind, MapLibre GL JS in a WebView, expo-sqlite, Zustand.
- **Data / Realtime / Auth**: Supabase (PostgreSQL + PostGIS, RLS, Realtime).
- **Compute**: FastAPI (Hugging Face Spaces / Koyeb / Render) **or** Supabase Edge Functions + pg_cron.

## Layout

```
backend/    FastAPI region sync, camps, burn rate, OSRM routing (Docker, port 7860/$PORT)
mobile/     Expo app (Android/iOS)
supabase/   migrations/ (schema, RLS, pg_cron) + functions/region-sync
phases/     implementation log per phase
```

## Quick start

### 1. Database

```bash
supabase db push          # applies supabase/migrations in order
```

`003_pg_cron.sql` needs the pg_cron extension (Supabase: Database → Extensions).

### 2. Backend (option A)

```bash
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env      # SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
uvicorn app.main:app --reload --host 0.0.0.0 --port 7860
```

Docker / HF Spaces: `docker build -t sanjivni-api . && docker run -p 7860:7860 --env-file .env sanjivni-api`.
Health: `GET /health`. Region sync: `POST /api/region/sync`.

### 3. Mobile

```bash
cd mobile
npm install
cp .env.example .env      # EXPO_PUBLIC_SUPABASE_URL / ANON_KEY / API_URL
npm run start             # Expo Go (SDK 58); scan the QR code
```

The map is MapLibre GL JS inside `react-native-webview` (OpenFreeMap light/dark styles), fed by
the SQLite facility cache. Expo Go limitations: basemap tiles need internet, and background
location/geofencing do not run. Use `npm run android` for a native build if background Dead-Man
GPS is required. See `mobile/README.md`.

## Environment

| Variable | Where | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | backend / edge function | project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | backend / edge function | **secret** key (`sb_secret_...`) or legacy `service_role` JWT; publishable/anon keys cannot escalate or drain the outbox |
| `EXPO_PUBLIC_SUPABASE_URL` | mobile | project URL |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | mobile | publishable anon key |
| `EXPO_PUBLIC_API_URL` | mobile | FastAPI base URL, no trailing slash |
| `CORS_ORIGINS` | backend | comma-separated allowed origins (default `*`) |

## Verification

```bash
cd backend && ./.venv/Scripts/python.exe -m pytest -q     # 17 passed
cd mobile && npm run typecheck && npm run export:android    # bundles ~4.1k modules
```

PostGIS migrations were applied to a clean PostgreSQL 17 + PostGIS 3.5 database with
Supabase-like roles, and the integration script covered auth triggers, pcode RLS, camp
seeding/burn-rate, hospital-to-camp, SOS dispatch and T+15/T+30 dead-man escalation.

## Docs

- `phases/phase-1-db-auth.md` — schema, RLS, auth trigger, auth flow
- `phases/phase-2-offline-maps.md` — region sync, SQLite cache, WebView/MapLibre GL JS map
- `phases/phase-3-sos-camps.md` — dead-man escalation, SOS queue, 5-pillar board, dispatch
- `phases/phase-4-deploy.md` — deployment, envs, operations
- `mobile/README.md` — client architecture and dev-build commands

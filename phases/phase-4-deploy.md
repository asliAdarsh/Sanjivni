# Phase 4 — Deployment and operations

Branch: `feat/deploy-docs` (release cut)
Targets: Supabase Free, Hugging Face Spaces (Docker) or Koyeb/Render, Expo development build.

## 1. Supabase

1. Create a project; note URL and anon key.
2. Enable extensions: PostGIS, pg_trgm, pg_cron (Database → Extensions).
3. Apply migrations in order:

```bash
supabase db push
```

`001` installs PostGIS/pg_trgm in the `extensions` schema, creates the schema, RPCs, triggers and
realtime publication. `002` enables RLS + policies. `003` schedules the minute-level Dead-Man
escalation (no-op without pg_cron).
4. Set Auth → URL configuration and, for demo email signup, disable “Confirm email” or configure
   SMTP. Phone auth is not required by the app.
5. Realtime is enabled for `sos_beacons`, `camps`, `camp_stock`, `road_blocks`, `deadman_timers`.
6. Optional serverless option: deploy the edge function instead of the FastAPI region sync:

```bash
supabase functions deploy region-sync --no-verify-jwt
```

It runs with the project's built-in `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`.

## 2. Backend (FastAPI)

Hugging Face Spaces (Docker SDK):

1. Create a Docker Space.
2. Push `backend/` (Dockerfile + `app/` + `requirements.txt`; `backend/README.md` already has the
   Space metadata and port 7860).
3. Add secrets `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
4. Optional: `SMS_WEBHOOK_URL` + `SMS_WEBHOOK_TOKEN`, `CORS_ORIGINS` (default `*`),
   `OVERPASS_URL`, `NOMINATIM_URL`, `OSRM_URL`.

Koyeb/Render: build the same Dockerfile; set `PORT` (Dockerfile defaults to 7860 and honors `$PORT`).
Health check path `/health`. The APScheduler starts only when Supabase credentials are present and
runs: Dead-Man escalation 60 s, alert outbox 30 s, road-block expiry 10 min.

Free-tier notes:

- Public Overpass endpoints rate-limit aggressively. The service tries four mirrors and returns the
  PostGIS cache when all fail; region sync is therefore best-effort, never destructive.
- Nominatim requires ≤1 req/s and a descriptive User-Agent; the resolver spaces calls 1.25 s and
  caches results. Do not call it from every app launch — the 25 km PostGIS cache prevents that.
- OSRM demo server has no SLA; failures return 502 and the app keeps the manual call option.

## 3. Mobile

```bash
cd mobile
npm install
cp .env.example .env      # Supabase URL/anon key, API URL
npx expo prebuild          # writes android/ ios/ with the MapLibre plugin
npx expo run:android       # development build (MapLibre + expo-av need native code)
```

Expo Go is **not** supported: `@maplibre/maplibre-react-native`, background location and expo-av
require a development build. `.env` values are inlined by Expo; never put the service role key in
the mobile app.

Permissions declared: foreground/background location, foreground service, activity recognition,
camera. iOS background modes `location` and `fetch`.

Verification without a device:

```bash
npm run typecheck
npm run export:android
```

## 4. Operations

- **Backups**: Supabase daily backups (free tier limited); export planner GeoJSON/CSV after events.
- **Alert delivery**: `alert_outbox` rows stay `pending` until a webhook is configured. Without
  `SMS_WEBHOOK_URL`, they are marked `skipped`; the T+30 beacon is independent and still fires.
- **Dead-Man**: pg_cron and APScheduler are both safe to run; `SKIP LOCKED` avoids double beacons.
  If pg_cron is unavailable, keep the FastAPI instance warm so APScheduler can escalate.
- **Offline map budget**: hard cap 150 MB enforced by LRU registry; downloading a new bubble evicts
  the least-recently-used pack first.
- **Demo**: use Profile → Presentation mode to pin both devices to Poornima/Jaipur Junction.

## 5. Known constraints

- The 150 MB tile budget is shared by light and dark style packs; switching theme offline
  downloads the other style when online, otherwise MapLibre uses the existing pack/ambient cache.
- Only the 25 km bubble is downloaded automatically. Route-corridor packs are not downloaded because
  the product has no expedition route planner; arming the Dead-Man timer downloads the bubble at the
  current position.
- pcode hierarchy depends on Nominatim search results. If a boundary cannot be resolved, a stable
  slug pcode is used; pcodes are still keys, never names. Import official pcode datasets into
  `admin_units` if a government source is available.

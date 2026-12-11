---
title: Sanjivni API
emoji: 🧭
colorFrom: emerald
colorTo: red
sdk: docker
app_port: 7860
pinned: false
---

# Sanjivni API

FastAPI side-car for Sanjivni: Overpass region sync into Supabase PostGIS, camp burn-rate
preview, and OSRM routing that steers around active road blocks.

Endpoints: `GET /health`, `POST /api/region/sync`, `GET /api/region/geojson`,
`GET /api/camps/nearby`, `GET /api/camps/{id}/board`, `POST /api/camps/board/preview`,
`GET /api/route`.

Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` as Space secrets.

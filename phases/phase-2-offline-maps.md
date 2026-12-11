# Phase 2 — Offline maps and rolling cache

Branch: `feat/maplibre-rolling-cache`
Files: `backend/app/routers/region_sync.py`, `backend/app/services/{overpass,nominatim}.py`,
`supabase/functions/region-sync/index.ts`, `mobile/src/lib/{region,database,offlineMap}.ts`,
`mobile/src/components/MapCanvas.tsx`, `mobile/src/screens/ExploreScreen.tsx`.

## Region sync

`POST /api/region/sync {lat, lng, radius_m?, force?}` (also `supabase/functions/region-sync`):

1. Reject out-of-range coordinates; radius clamped to 100 m–100 km (default 25 km).
2. `region_geojson` bbox read from PostGIS. Non-empty and `force=false` → cache hit, no external call.
3. `admin_context` lookup by pcode. If any level is missing, resolve hierarchy:
   - one Nominatim reverse (zoom 10) gives state / district / municipality names;
   - three Nominatim searches resolve the **OSM identity** of each unit → `osm:R<id>`;
   - calls are serialised at 1.25 s, retried on 429/5xx, cached 15 min per ~1 km cell.
   pcode fallback is `admin:<slug>:l<level>` only when no identity is returned.
4. On cache miss, query Overpass (`amenity` hospital/clinic/doctors/pharmacy/shelter,
   `healthcare` hospital/clinic/health_post, `emergency=assembly_point`) with `out center tags`.
   Ways/relations arrive as centroids; unnamed elements are dropped; `node/123` ids avoid
   collisions. Mirrors are tried in order (primary, kumi, private.coffee, mail.ru).
5. `upsert_region` writes admin units (level order) and facilities, assigning the hierarchy pcodes.
6. Return the PostGIS GeoJSON plus meta (`cache_hit`, counts, bbox, admin, `fetched_at`).

The edge function implements the same contract without the FastAPI service.

## Mobile SQLite cache

`expo-sqlite` (`sanjivni.db`, WAL):

- `facilities`, `camps` (5-pillar board as JSON), `admin_units`, `sos_queue`, `app_meta`.
- Region sync upserts by primary key; stale rows outside the bubble are kept on purpose for
  offline discovery, and the map/list only queries what is near.
- Bilingual search: `name_en LIKE ? OR name_local LIKE ?`; if nothing is cached and online,
  the `search_facilities` RPC runs the same dual-name match.
- `syncViaSupabase` is the fallback when the side-car is down or `EXPO_PUBLIC_API_URL` is unset:
  it reads `region_geojson`/`admin_context` directly from PostGIS, so a Supabase-only deploy
  still works.

## Interactive map (MapLibre GL JS in a WebView)

Expo SDK 58 / Expo Go cannot load the MapLibre native SDK, so the map moved into
`react-native-webview`:

- `MapWebView` loads MapLibre GL JS 4.7.1 + CSS from `unpkg.com` inside a self-contained HTML page.
- Styles: OpenFreeMap `positron` (light) and `dark`; `map.setStyle` switches theme without remount.
- React Native injects a compact payload with `injectJavaScript`:
  facilities, camps, SOS beacons, hazards, OSRM route and the effective user centre.
- Sources/layers: colour-coded facility circles, larger camp circles, pulsing SOS rings,
  amber hazard radii, a crimson route line and a white-ringed user marker.
- Taps on facility/camp layers post `{type:'select',kind,id}` through
  `window.ReactNativeWebView.postMessage`; RN resolves the row and opens its sheet.
- Data comes from `expo-sqlite` (`facilities`/`camps`), so markers work from the offline cache.
  Basemap tiles stream from OpenFreeMap and need connectivity; if MapLibre or the style fails,
  `MapCanvasFallback` plots cached coordinates on a grid with a retry button.
- No tile packs are stored: Expo Go has no native offline tile API. The 150 MB LRU pack manager
  from the SDK 54 build was removed with `@maplibre/maplibre-react-native`.

## Admin drill-down

Filter chips for province → district → municipality are built from cached admin units, populated
from `admin_units` after each sync. Filtering compares `adm1_pcode`/`adm2_pcode`/`adm3_pcode`
only — names are never used as join keys. Facility and camp lists are filtered by those keys.

## Presentation mode

`useSettingsStore` (AsyncStorage) holds demo flag + coordinates. `useEffectiveLocation` prefers
demo coordinates, so map centre, distances, SOS payloads and Dead-Man check-ins all use the
override. Presets: Poornima University (26.7677, 75.8504) and Jaipur Junction (26.9196, 75.7880).

## Verification

- Overpass live: 84 facilities returned for a 2.5 km Jaipur query; normalized types/ids correct.
- Nominatim live: `Rajasthan (osm:R1942920)` → `Jaipur (osm:R1950062)` → `Jaipur Municipal
  Corporation (osm:R7923743)`; local Hindi names from `namedetails`.
- OSRM live: Poornima → Jaipur Junction, 20.7 km route; hazard avoidance unit-tested with shapely.
- `npx tsc --noEmit`, `npx expo-doctor` (20/20) and `npx expo export --platform android` pass on SDK 58.
- WebView map harness in Chrome against the live OpenFreeMap styles: all seven custom layers
  present in light and dark, SOS pulse animating, facility click emitted
  `{type:'select',kind:'facility',id:'f1'}`, no console errors.
- Region cache miss/hit and `upsert_region` were exercised against PostGIS in Phase 1 checks.

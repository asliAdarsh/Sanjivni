# Sanjivni mobile

Expo SDK 58 · React Native 0.88 · Expo Go compatible.

## Commands

```bash
npm install
cp .env.example .env
npm run start           # expo start --go (scan with Expo Go SDK 58)
npm run typecheck       # tsc --noEmit
npm run export:android  # Metro bundle check
npm run android         # optional local native build (expo run:android)
```

## Expo Go support

Everything needed for the demo runs in the standard **Expo Go (SDK 58)** app:

- Auth, SQLite cache, region sync, survival tracker, SOS queue and realtime dispatch.
- Camera QR scanning, exports, theme and language switching.
- Interactive map: `react-native-webview` hosts MapLibre GL JS (4.7.1) with OpenFreeMap
  `positron` (light) and `dark` styles. Facilities, camps, pulsing SOS beacons, hazards, the
  route line and the user marker are injected from React Native via `injectJavaScript`; taps
  come back through `onMessage`/`postMessage`.
- If the WebView cannot load MapLibre/tiles (offline), a coordinate plot of the SQLite cache is
  shown with a retry button.

Expo Go limits: background location and geofencing do not run. The app skips
`startLocationUpdatesAsync`/geofencing in that sandbox; foreground step/unlock check-ins still
work. Basemap tiles require internet, but every facility/camp/SOS row is cached in SQLite.

## Map data flow

1. `syncRegionAt` writes GeoJSON into `expo-sqlite` and returns the same features.
2. `ExploreScreen`/`TacticalScreen` pass `MapCanvas` props from the cache/store.
3. `MapWebView` serialises a compact payload and injects it into the page.
4. MapLibre sources update without reloading the WebView; theme changes call `map.setStyle`.
5. Map clicks post `{type:'select',kind,id}` back; React Native opens the facility/camp sheet.

MapLibre GL JS and the OpenFreeMap styles are fetched from CDN inside the WebView, so no custom
native C++ modules are needed. OSRM rescue lines are drawn from the `route` prop.

## Structure

```
app/                 Expo Router routes (auth + role-gated tabs)
src/screens/         Auth, Explore, Survival, CampDashboard, Tactical, Profile
src/components/      UI primitives, MapCanvas -> MapWebView, SOS modal
src/lib/             supabase, sqlite cache, region sync, SOS, dead-man, export, geo maths
src/store/           auth, settings, location, network, explore, camp, tactical,
                     survival, dead-man and sync queue
src/i18n/            i18next init + complete en/hi dictionaries
src/hooks/           passive dead-man watcher, realtime SOS, auto sync
```

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | yes | Supabase project URL |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | yes | publishable key |
| `EXPO_PUBLIC_API_URL` | optional | FastAPI / Edge region sync base URL. Use `http://10.0.2.2:7860` on an Android emulator or `http://<PC-LAN-IP>:7860` on a phone — never `127.0.0.1`, which is the device itself. Run uvicorn with `--host 0.0.0.0`. |

`EXPO_PUBLIC_API_URL` may be empty: the client then reads `region_geojson` from Supabase PostGIS
directly, but the first population still needs the backend/edge sync or seeded data.

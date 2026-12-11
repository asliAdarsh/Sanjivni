# Sanjivni mobile

Expo SDK 54 development build (React Native 0.81, New Architecture).

## Commands

```bash
npm install
cp .env.example .env
npx tsc --noEmit                    # type check
npx expo export --platform android  # bundle check
npx expo start --dev-client         # after a development build is installed
```

**Expo Go cannot run this app.** MapLibre, background location, expo-av and the QR camera are
native modules. Expo Go's SDK must match the project (54), and even then MapLibre is missing.
Build a development client once:

- Cloud (no Android SDK needed):
  ```bash
  npx eas-cli login
  npx eas-cli build --profile development --platform android
  # install the APK from the build link, then: npx expo start --dev-client
  ```
- Local: install Android Studio + JDK 17, set `ANDROID_HOME`, then `npx expo run:android`.
  `npx expo prebuild` writes `android/` with the MapLibre/expo-av plugins.

If `npx expo start` says "Using Expo Go", press `s` to switch to the development build or start
with `--dev-client`.

## Structure

```
app/                 Expo Router routes (auth + role-gated tabs)
src/screens/         Auth, Explore, Survival, CampDashboard, Tactical, Profile
src/components/      Minimalist UI primitives + MapCanvas + SOS modal
src/lib/             supabase, sqlite cache, region sync, offline packs, SOS, dead-man,
                     background tasks, export, geo/burn-rate maths
src/store/           zustand: auth, settings, location, network, explore, camp, tactical,
                     survival, dead-man, sync queue, offline map
src/i18n/            i18next init + complete en/hi dictionaries (355 keys each)
src/hooks/           passive dead-man watcher, realtime SOS, auto sync, rolling tiles
```

## Behaviour worth knowing

- `EXPO_PUBLIC_API_URL` is the FastAPI/Edge region sync. If empty or unreachable, the client falls
  back to the PostGIS `region_geojson` RPC so a Supabase-only deploy still shows cached facilities.
- Tabs `camp` and `tactical` are hidden for civilians; the screens also guard on role.
- Presentation mode overrides GPS everywhere (map, distances, SOS, dead-man).
- The offline map registry is LRU-capped at 150 MB; automatic downloads happen on the first fix and
  every ~8 km.
- `useDeadmanWatcher` runs in the tabs layout; task definitions are imported from the root layout so
  background location/geofence callbacks are registered before the first render.

## Environment

| Variable | Required | Purpose |
| --- | --- | --- |
| `EXPO_PUBLIC_SUPABASE_URL` | yes | Supabase project URL |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | yes | publishable key |
| `EXPO_PUBLIC_API_URL` | optional | FastAPI / Edge region sync base URL. Use `http://10.0.2.2:7860` on an Android emulator or `http://<PC-LAN-IP>:7860` on a phone — never `127.0.0.1`, which is the device itself. Run uvicorn with `--host 0.0.0.0`. |

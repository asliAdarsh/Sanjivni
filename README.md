# Sanjivni

<p align="center">
  <img src="mobile/assets/logo.jpeg" alt="Sanjivni logo" width="140" />
</p>

<p align="center">
  <strong>Offline-first, real-time geospatial disaster response, survival and healthcare logistics.</strong>
</p>

<p align="center">
  <a href="https://github.com/asliAdarsh/Sanjivni/releases/latest">
    <img alt="Download the latest build" src="https://img.shields.io/badge/Download-Android%20build-DC2626?style=for-the-badge" />
  </a>
  <a href="LICENSE">
    <img alt="MIT License" src="https://img.shields.io/badge/License-MIT-18181B?style=for-the-badge" />
  </a>
</p>

> Android builds will be attached to [GitHub Releases](https://github.com/asliAdarsh/Sanjivni/releases).
> No compiled binaries are stored in the repository itself.

## Overview

Sanjivni is a disaster-response and remote-survival platform built around one assumption:
**connectivity will fail when it matters most.** Hospitals disappear from online maps, relief camps
have no shared inventory, a hiker's phone dies beyond the last tower, and rescue teams cannot tell
which distress signal is closest.

Sanjivni keeps working through those gaps. It caches healthcare and relief infrastructure on the
device, raises SOS signals that survive an offline period, runs a server-side Dead-Man timer even
when the phone is destroyed, and gives camp coordinators a live five-pillar supply board that
calculates when food, water, medicine, blankets and volunteers will run out.

The application serves four roles with different interfaces over the same geospatial data:

| Role | Primary need | What Sanjivni provides |
| --- | --- | --- |
| Civilian / hiker | Find care and signal for help | Offline facility finder, survival burn-rate, passive Dead-Man timer, SOS, volunteer QR |
| Rescue team | Reach the right person quickly | Realtime SOS dispatch, tactical map, distance, supply snapshot, direct call, hazard-aware route |
| Relief camp / hospital | Keep people alive with limited stock | Five-pillar needs board, burn-rate time-to-zero, stock editing, camp creation, volunteer check-in |
| Planner / NGO | Understand gaps and allocate resources | Medical-desert analysis, area-filtered facilities/camps, GeoJSON/CSV export |

## What The Application Does

### Finding help, online or offline

Explore combines a MapLibre GL JS map with a local SQLite cache. Hospitals, clinics, doctors,
pharmacies, health posts, shelters, assembly points, police stations, bus stations, railway
stations and fire stations are downloaded for the active area and remain searchable after the
network is gone. Both English names and local Devanagari names are indexed, so a search for
`अस्पताल` and `hospital` returns the same class of result.

Each marker and list row opens a compact detail sheet with straight-line distance, contact number,
operational status and, for camps, the live five-pillar needs. A **Get Route** action requests an
OSRM driving route; successful routes are cached in SQLite. When offline, Sanjivni uses the cached
OSRM road geometry. It deliberately does not substitute a straight-line bearing for a road route:
if no route has ever been cached, the app asks the user to connect once instead of showing a
misleading line.

The map includes a directional user marker, a compass HUD, zoom controls and a colour legend.
A locate button recenters the map on the current position. Map data, live position and compass
heading travel over separate WebView bridge messages so the map does not re-render its entire
GeoJSON payload on every GPS update.

### Survival planning

The survival screen turns what a person carries into a time estimate. Water, food, medicine,
battery level, battery drain rate, group size and warm gear are combined into a **survival window**
based on whichever resource runs out first. The device battery percentage updates automatically
from the phone and feeds the same snapshot used by SOS and the Dead-Man timer.

### The passive Dead-Man timer

The Dead-Man timer is an opt-in safety contract for remote trails. Once armed, the user does not
need to tap the phone every few minutes:

- walking roughly 120 steps passively resets the timer;
- unlocking the phone and returning to the app resets it;
- background GPS movement refreshes the server-side breadcrumb trail;
- entering a known shelter or basecamp geofence pauses escalation;
- opening a new area or disabling the timer is always available.

If the timer expires, escalation is intentionally staged:

| Time | Action |
| --- | --- |
| T+0 | Local siren and vibration while the app is alive |
| T+15 | Buddy alert placed in the server outbox for SMS/webhook delivery |
| T+30 | Server creates a live SOS beacon from the last known GPS point and supply snapshot |

The T+30 beacon is independent of the phone. A dead battery, a lost connection or a closed app does
not stop the server-side escalation. Both `pg_cron` and the FastAPI scheduler can perform it; row
locking and deduplication keys prevent double beacons when both run.

### SOS and rescue dispatch

A civilian can raise an SOS with a type (medical, trapped, lost, supplies, other), a short message
and supply context. When offline, the beacon is written to a local queue and flushed automatically
when connectivity returns. When online, it enters Supabase and is broadcast over Realtime.

Rescue devices receive the new beacon immediately: the tactical screen plays a looping siren,
vibrates, shows distance from the rescuer, displays the stranded person's phone and supply
snapshot, and offers acknowledge, resolve and direct call actions. A partial unique index allows
only one open beacon per person. Rescuers can acknowledge without closing the incident, and close
it when the person is safe or the alarm was false.

### Relief camp operations

Every camp has five live pillars:

- food
- water
- medicine
- blankets
- volunteers

Coordinators enter stock, unit, consumption per person per day, sheltered population and volunteer
coverage. The database view calculates **hours to zero**:

```
hours_left = quantity / (per_person_daily × sheltered_count) × 24
```

The same formula is mirrored in the mobile client and the FastAPI preview endpoint. Status is
critical at 24 hours or less, low at 72 hours or less, and stable above that. Volunteer status uses
available versus required coverage instead of a time value.

Camps appear as a vertical list; selecting one expands its details, stock editor, volunteer tools
and exports. The same card collapses again so coordinators can scan every camp without losing the
list. Camp details (name, capacity, contact, notes) and stock are saved independently, and stock
inputs preserve decimal values while editing.

Hospitals can be switched into **camp mode**. A trigger creates a linked medical camp and its five
stock rows; switching the mode off closes the camp without deleting its history. Temporary camps
are created from the current position and immediately appear in the civilian app through Realtime
camp refresh.

### Volunteers and community verification

Opted-in volunteers receive a QR badge containing their profile identifier. Staff can scan the
badge from the Profile page or the camp page. The scanner verifies the badge, fetches the live
profile, and shows the volunteer's name, phone, skills, availability and last-seen time. When the
scan happens inside a camp, staff can check the volunteer into a shift; otherwise the badge is
verified for identity purposes only.

Civilians can also report a closed facility, road block or landslide. Reports are written online
when possible and queued locally when offline. Facility reports update operational status through
a database trigger; road hazards are available to the tactical map and OSRM avoidance logic.

### Planner analytics

Planners can identify **medical deserts**: third-level administrative units with no hospital,
clinic or health post within ten kilometres of their centroid. Facility and camp data can be
exported as GeoJSON or CSV from the offline cache, making reports usable without a live backend.

## Geospatial Model

Sanjivni never joins administrative areas by display name. Every region is identified by a stable
pcode:

- `adm1_pcode` — province or state;
- `adm2_pcode` — district;
- `adm3_pcode` — municipality, palika or ward-level unit.

Facilities, camps and coordinator assignments store those keys. Row-level security compares the
coordinator's `assigned_pcode` with the facility or camp area, so a district coordinator can manage
municipalities in that district without being able to edit a neighbouring district.

Administrative units are resolved from OpenStreetMap identities, normally `osm:R<relation id>`.
Nominatim reverse geocoding supplies the state, district and municipality names; Nominatim search
resolves each name to its OSM identity. Results are cached and the public API is called at a
rate-respecting interval. If an identity cannot be resolved, a deterministic slug pcode is used as
a fallback, but it remains an opaque key rather than a name-based join.

PostGIS stores facility points, camp points and optional administrative boundaries. All distance
queries convert geometry to `geography`, so radii and distances are in metres rather than degrees.
Spatial indexes keep nearby-facility, nearby-camp and bounding-box queries fast.

## Open Data Pipeline

The primary region sync runs through the FastAPI service:

1. Read the cached GeoJSON for a 25 km bounding box from PostGIS.
2. Resolve the administrative hierarchy if the area has no pcode context yet.
3. On a cache miss, query Overpass for healthcare, shelter, police, transit and assembly-point
   features. Ways and relations are normalized to centroids; unnamed and duplicate elements are
   discarded.
4. Upsert the facilities and administrative units into PostGIS.
5. Return a single GeoJSON FeatureCollection with facilities, camps and metadata.

Public Overpass mirrors are tried in order, with detection of HTML error pages, empty responses and
rate-limit messages. A direct mobile Overpass fallback exists for the case where the API side-car
or PostGIS cache is unavailable, so nearby hospitals still appear on a phone that can reach the
public OSM endpoints. OSM identity deduplication prevents the same hospital from appearing twice
when the backend later fills in the database.

The same region-sync contract is implemented as a Supabase Edge Function for deployments that want
no separate compute service.

## Architecture

### Mobile client

The mobile application is an Expo SDK 58 development target that also runs its core experience in
Expo Go. It is built with:

- Expo Router for role-gated tab navigation;
- NativeWind for the light/dark design system;
- Zustand for authentication, location, network, map filter, camp, tactical, survival and Dead-Man
  state;
- `expo-sqlite` for the facility, camp, SOS, route and report caches;
- AsyncStorage as a fallback cache when the native SQLite module is unavailable;
- `react-native-webview` hosting MapLibre GL JS and OpenFreeMap vector styles;
- `expo-location`, `expo-sensors`, `expo-task-manager` and geofencing for passive safety checks;
- `expo-audio` and `expo-haptics` for rescue sirens and local alarms;
- `expo-camera` for volunteer QR scanning;
- `expo-battery` for automatic battery reporting;
- `expo-network` for connectivity-aware queue flushing;
- `expo-file-system` and `expo-sharing` for GeoJSON/CSV exports;
- `i18next`, `react-i18next` and `expo-localization` for complete English and Hindi dictionaries.

The interface is a high-contrast Swiss-grid system: white or ash surfaces in light mode, obsidian
and charcoal in dark mode, hairline borders and generous whitespace. Semantic accents are reserved
for meaning: crimson for SOS and critical stock, amber for warnings or low stock, emerald for safe
or stable states. Theme and language controls live in Profile; the header carries only the product
logo.

### Data and realtime layer

Supabase provides authentication, PostgreSQL, PostGIS, Row-Level Security and Realtime. The schema
covers profiles, administrative units, facilities, camps, camp stock, SOS beacons, Dead-Man timers,
alert outbox, road blocks, volunteer shifts and facility reports.

Row-level security is not an afterthought:

- civilians read public facilities and camps but write only their own SOS/timer/report rows;
- camp admins and planners can edit facilities and camps only inside their assigned pcode;
- self-service profile updates cannot change a user's role or assigned area;
- rescuers can read all SOS beacons and update dispatch state, but cannot rewrite a civilian's
  identity fields;
- alert outbox rows are writable only by the server role.

Realtime publications carry SOS inserts/updates, camps, camp stock, road blocks and Dead-Man timer
changes. This is what makes a camp created on one device visible to a civilian device without a
manual refresh, and what turns an SOS into an immediate rescue alert.

### Compute options

Two compute paths implement the same operational model:

- **FastAPI** handles region sync, Overpass normalization, Nominatim hierarchy resolution, camp
  burn-rate previews, OSRM routing with hazard avoidance, alert-outbox delivery and scheduled
  Dead-Man escalation. It is packaged as a container and can run on a free Hugging Face Space,
  Koyeb or Render instance.
- **Supabase-native** uses an Edge Function for region sync and `pg_cron` for minute-level Dead-Man
  escalation, avoiding a separate server entirely.

The mobile app treats the API as an optimization, not a hard dependency. It can read the PostGIS
cache directly through Supabase and can fall back to direct OSM queries when the API is absent.

## Safety And Failure Behaviour

Sanjivni is designed around partial failure:

- A missing SQLite native module falls back to an AsyncStorage cache instead of crashing the app.
- An offline SOS is queued locally and retried; the user is told that it is queued, not sent.
- An offline route is served only from a previously cached OSRM route; the app refuses to invent a
  straight-line road route.
- A failed map CDN or tile request falls back to a coordinate plot of the cached facilities.
- A Dead-Man disarm falls back to a direct local database update and always clears the local timer
  UI, even if background geofencing is unavailable.
- A publishable/anon Supabase key is rejected as a server credential at startup instead of causing
  repeated authorization failures. The backend needs a secret key; the mobile app never sees one.
- Overpass mirror errors and empty responses are treated as mirror failures, not as "no facilities
  exist in this region".
- Camp stock numbers remain strings while editing and are parsed only on save, preventing decimal
  values from collapsing to zero mid-edit.

## Privacy And Security

Phone numbers and emergency contacts are visible only to the owner and authenticated staff. SOS
beacons include only the information needed for dispatch: identity, location, emergency type,
battery, supplies and breadcrumbs. Demo mode overrides GPS with two preset Jaipur coordinates so
two devices can demonstrate distance and routing on stage without exposing real location.

The backend uses the Supabase secret key server-side only. Mobile clients use the publishable key
and rely on RLS. Administrative edits are area-locked by pcode, and profile self-promotion is
blocked by a trigger.

## Operational Constraints

- Basemap tiles stream from OpenFreeMap and therefore require network access. Facility, camp, SOS,
  route and report data are cached locally, but vector tile packs are not stored in the Expo Go
  build.
- Background location and geofencing are available only in a native development/production build;
  Expo Go runs the foreground and passive app-level checks.
- Public Overpass, Nominatim and OSRM endpoints are shared, rate-limited services. The application
  spaces Nominatim calls, rotates Overpass mirrors and caches results; availability is not
  guaranteed.
- T+15 buddy alerts require a configured SMS/webhook delivery endpoint. Without one, outbox rows
  are marked skipped, while the T+30 SOS beacon still fires independently.
- Map attribution is retained as static OpenStreetMap/OpenFreeMap text. The map's interactive
  attribution button is intentionally replaced by a locate control.

## Repository Layout

```
backend/        FastAPI service, Overpass/Nominatim/OSRM services, burn-rate and alerts
mobile/         Expo application (Android/iOS)
  app/          Expo Router routes and role-gated tabs
  src/          screens, components, stores, hooks, i18n, SQLite and API clients
  assets/       logo, siren and generated app icon
supabase/       migrations, RLS, pg_cron schedule and Edge Function alternative
```

## Download

Android builds are published on the repository's
[GitHub Releases](https://github.com/asliAdarsh/Sanjivni/releases/latest) page. The repository
contains source code and assets; the APK is uploaded separately as a release asset.

## License

Sanjivni is released under the [MIT License](LICENSE).

## Acknowledgements

Sanjivni is built on open data and open infrastructure: OpenStreetMap contributors, Nominatim,
Overpass API, OSRM, OpenFreeMap, Protomaps/MapLibre styles, Supabase, PostGIS, Expo, React Native,
MapLibre GL JS and NativeWind.

# Phase 3 — SOS, Dead-Man timer, camps and dispatch

Branches: `feat/passive-deadman-sos`, `feat/5-pillar-camp-board`
Files: `supabase/migrations/001`–`003`, `backend/app/services/{burn_rate,routing,alerts,scheduler}.py`,
`mobile/src/lib/{sos,deadman,backgroundTasks,export}.ts`, `mobile/src/store/use{Tactical,Camp,Deadman}Store.ts`,
`mobile/src/screens/{Survival,Tactical,CampDashboard}Screen.tsx`.

## SOS

- One tap → `sos_beacons` insert with kind, message, GPS, battery, supply snapshot, breadcrumbs.
- Partial unique index `(profile_id) WHERE status IN ('active','acknowledged')` prevents duplicate
  open beacons; a 23505 from the API is treated as “already sent”.
- Offline: payload is written to `sos_queue` in SQLite. `expo-network` flushes automatically when
  connectivity returns (and every 30 s), removing rows only after a successful insert/duplicate.
- `tel:112` fallback is always available; the selected rescuer can call the stranded user's phone.

## Passive Dead-Man timer

State: `armed`, `interval_minutes`, `grace_minutes`, `last_reset_at`, `stage` 0/15/30, breadcrumbs,
supply snapshot, optional `paused_until`. Server authority = `deadman_escalate()`.

| Time | Action |
| --- | --- |
| walking ≥ 120 steps | Pedometer reset (`p_source=pedometer`) |
| device unlock → app foreground | reset (`p_source=unlock`), throttled |
| background GPS movement | `expo-task-manager` + `expo-location` reset breadcrumbs |
| inside shelter/basecamp geofence | `pause_deadman` for 90 min; exit resumes |
| interval elapsed | local siren + vibration (foreground watcher) |
| interval + grace | buddy alert row in `alert_outbox`; FastAPI drains it to `SMS_WEBHOOK_URL` |
| interval + 2×grace | server creates `sos_beacons(source=deadman)` from last breadcrumbs + supply snapshot |

Escalation is idempotent (`FOR UPDATE SKIP LOCKED`, daily dedupe keys), and runs both from
`pg_cron` (every minute) and APScheduler. Either path alone is sufficient. A dead phone therefore
still raises a beacon as long as the timer was armed and a GPS point was recorded.

## 5-pillar camp board

`camp_stock` rows are seeded for every new camp by trigger. `hours_left` uses
`quantity / (per_person_daily * sheltered_count) * 24`. Status: ≤24 h critical, ≤72 h low, else
stable; volunteers use available/required coverage. All five pillars are editable by the assigned
coordinator; the SQL view and the mobile `burnRate.ts` produce the same numbers as the API preview.

Hospital-to-camp mode toggles `facilities.is_camp_mode`; a trigger creates/closes the linked
medical camp, and toggling a hospital back off closes it without deleting history.

## Realtime dispatch

`useRealtimeSOS` subscribes to `sos_beacons` INSERT/UPDATE. New active beacons trigger the global
`GlobalSOSAlert`: expo-audio looping siren, expo-haptics vibration, modal with distance, supply
snapshot, acknowledge, resolve and direct call. RLS lets staff see all beacons; civilians see only
their own. The tactical map draws beacons and road blocks, and the OSRM route endpoint detours
around hazards with perpendicular waypoints (+350 m clearance).

## Volunteer, reports and planner tools

- Volunteer QR payload: `{v:1,type:"sanjivni-volunteer",profile_id,name,skills}`.
  Camp staff scan with `expo-camera`; shift insert is RLS-checked and `verified_by` must be self.
- Community facility reports flip operational status through the `facility_reports` trigger.
- Road-block reports are pcode-free points with radius/severity and expire via pg_cron/APScheduler.
- Planner analytics: `medical_deserts(10000)` lists adm3 units with no hospital/clinic within 10 km.
- Export: GeoJSON/CSV generated from the offline cache and shared with `expo-sharing`.

## Verification

```
pytest backend: 17 passed
PostGIS integration: camp seed 5 rows; water hours 24.0 critical; volunteer 2/8 critical
SOS RLS: owner 1, civilian B 0, rescuer 1 + acknowledge + resolve
deadman T+15 alert_outbox=1, beacons=0; T+30 beacons=1 source=deadman with breadcrumbs+geom
check-in resets stage to 0 and stores last position
Android bundle: npx expo export --platform android -> 4 111 modules, siren.wav asset included
```

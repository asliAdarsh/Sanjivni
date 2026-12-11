# Phase 1 — Database, PostGIS and Auth

Branch: `feat/supabase-postgis-auth`
Files: `supabase/migrations/001_init_postgis_schema.sql`, `002_rls_policies.sql`, `003_pg_cron.sql`,
`mobile/src/lib/supabase.ts`, `mobile/src/store/useAuthStore.ts`, `mobile/src/screens/AuthScreen.tsx`.

## Extensions

`postgis` and `pg_trgm` are installed in the `extensions` schema (Supabase convention), and
`usage` on that schema is granted to `anon`, `authenticated`, `service_role` so SECURITY INVOKER
triggers can call `ST_MakePoint` / `ST_Distance` on behalf of app users.

## Tables

| Table | Purpose | Key spatial / logic |
| --- | --- | --- |
| `profiles` | 1:1 with `auth.users`; role, area, skills, demo GPS | `guard_profile_privileges` blocks self-promotion/area change |
| `admin_units` | adm1/adm2/adm3 hierarchy | pcode PK, optional boundary + centroid |
| `facilities` | OSM hospitals, clinics, pharmacies, assembly points | `geom` set by trigger from lat/lng; GIN trigram name indexes |
| `camps` | relief / medical / temporary / basecamp | one non-closed camp per facility |
| `camp_stock` | 5 pillars: food, water, medicine, blankets, volunteers | `per_person_daily`, volunteer coverage |
| `camp_pillar_board` (view) | hours-to-zero + status per pillar | mirrors SQL helper and backend maths |
| `sos_beacons` | SOS dispatch records | partial unique index = one open beacon per user |
| `deadman_timers` | opt-in passive check-in | breadcrumbs, stage 0/15/30, pause window |
| `alert_outbox` | T+15 buddy alerts / SMS webhook queue | service-role delivery |
| `road_blocks` | road block / landslide / flood / bridge out | radius + severity |
| `facility_reports` | community “clinic closed” reports | trigger updates facility status |
| `volunteer_shifts` | QR check-in shifts | one open shift per volunteer/camp |

## RPCs

- Reads: `nearby_facilities`, `nearby_camps`, `region_geojson`, `admin_context`,
  `search_facilities`, `find_volunteers` (staff only), `medical_deserts`.
- Writes: `upsert_region` (service role only), `arm_deadman`, `deadman_checkin`,
  `disarm_deadman`, `pause_deadman`, `acknowledge_sos`, `close_sos`.
- Server: `deadman_escalate`, `expire_road_blocks` (service role only).

Distance is always measured with `geography` casts, never degrees.

## RLS summary

| Table | Read | Write |
| --- | --- | --- |
| `profiles` | self or staff | self (role/pcode frozen), staff |
| `facilities` | authenticated | `camp_admin`/`planner` inside assigned pcode |
| `camps` | authenticated | area-locked coordinator; creator must be self |
| `camp_stock` | authenticated | coordinator of the owning camp |
| `sos_beacons` | owner or staff | owner creates manual/volunteer; staff dispatch |
| `deadman_timers` | owner | owner (server escalation is SECURITY DEFINER) |
| `alert_outbox` | staff | service role only |
| `road_blocks` | authenticated | reporter or staff |
| `facility_reports` | reporter or staff | any signed-in user reports |
| `volunteer_shifts` | volunteer or staff | staff QR check-in |

`is_staff()` / `can_manage_area()` are SECURITY DEFINER to avoid recursive RLS lookups.
Area checks accept the assigned pcode at any of adm1/adm2/adm3, so a district-level
coordinator can manage its municipalities without name joins.

## Auth flow

1. `signUp({ data: { role, full_name, phone, emergency_contact, assigned_pcode, skills } })`.
2. `on_auth_user_created` inserts the `profiles` row with a validated role and filtered skills.
3. The mobile client persists the session in AsyncStorage and pauses auto-refresh in background.
4. Profile preferences (language/theme/demo GPS) are applied to the Zustand stores when the
   profile loads, so two devices with the same account behave identically.

## Verification (PostgreSQL 17 + PostGIS 3.5 container)

Roles/publication and `auth.users`/`auth.uid()` were stubbed to mirror Supabase, then
migrations were applied with `ON_ERROR_STOP=1`.

```
aupsert_region -> {"facilities": 2, "admin_units": 6}
nearby_facilities(26.85,75.80,2000) -> node/101, distance 0 m
camp insert -> 5 stock rows seeded automatically
water 300 L / 3 L/person/day / 100 people -> hours_left 24.0, status critical
facility is_camp_mode toggle -> linked medical camp created; toggle off -> camp closed
admin A update own facility -> 1 row; admin A update other pcode -> 0 rows
admin A self role change -> role stayed camp_admin
civilian B -> 0 beacons; rescuer -> sees and can acknowledge/resolve
deadman T+15 -> alert_outbox row, no beacon; T+30 -> deadman beacon + breadcrumbs
ALL SQL CHECKS PASSED
```

Run the same checks locally:

```bash
docker run -d --name sanjivni-pg -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgis/postgis:17-3.5
# create anon/authenticated/service_role + auth.users stub, then:
psql -h 127.0.0.1 -p 55432 -U postgres -v ON_ERROR_STOP=1 \
  -f supabase/migrations/001_init_postgis_schema.sql \
  -f supabase/migrations/002_rls_policies.sql \
  -f supabase/migrations/003_pg_cron.sql
```

`003_pg_cron.sql` is a no-op when `pg_cron` is unavailable and prints a notice; the FastAPI
scheduler performs the same escalation then.

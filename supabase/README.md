# Applying the Sanjivni schema

The mobile app and FastAPI service fail with `PGRST205` / `PGRST202` until the migrations are
applied to your project. Pick one path.

## A. Dashboard SQL editor (no CLI, recommended)

Project: `https://supabase.com/dashboard/project/nxqaudbzunybnulmxyvu/sql/new`

1. Enable **pg_cron** first: Dashboard → Database → Extensions → `pg_cron` (or run
   `create extension if not exists pg_cron;` in the editor).
2. Open `migrations/001_init_postgis_schema.sql`, paste the whole file, **Run**. Expect
   `CREATE TABLE` / `CREATE FUNCTION` / `CREATE TRIGGER` output with no red error.
3. Run `migrations/002_rls_policies.sql`. Expect 35 `CREATE POLICY` lines.
4. Run `migrations/003_pg_cron.sql`. Expect two `DO` blocks and a `NOTIFY`.
5. Run `migrations/004_extra_facility_types.sql` (police/bus/train/fire stations).
   Existing projects must run this file; fresh one-paste installs already include it.
6. Run `migrations/005_sos_push_notifications.sql` and enable the **pg_net** extension in
   Dashboard → Database → Extensions. This creates `device_push_tokens` and the SOS → Expo Push
   trigger; staff phones receive SOS alerts while the app is backgrounded or terminated.
7. Check: Table Editor shows `profiles`, `facilities`, `camps`, `camp_stock`, `sos_beacons`,
   `deadman_timers`, `alert_outbox`, `road_blocks`, `volunteer_shifts`, `facility_reports`,
   `device_push_tokens`.
8. Restart the FastAPI process. The 30-second `alert_outbox`/`deadman_escalate` 404 warnings stop.

`001` includes Realtime publication changes; if Realtime was already configured, a duplicate-table
error is safe to ignore, but the tables are already published in that case.

## B. Supabase CLI

```bash
npx supabase login
npx supabase link --project-ref nxqaudbzunybnulmxyvu
npx supabase db push
```

The CLI asks for the database password (Dashboard → Project Settings → Database). It applies all
five migration files in order.

## C. psql (PostgreSQL 18 is installed locally)

```powershell
$env:PGPASSWORD="<database-password>"
& "C:\Program Files\PostgreSQL\18\bin\psql.exe" `
  "postgresql://postgres.<project-ref>:<database-password>@aws-0-<region>.pooler.supabase.com:5432/postgres" `
  -v ON_ERROR_STOP=1 `
  -f supabase/migrations/001_init_postgis_schema.sql
# repeat for 002 and 003
```

Use the exact pooler host/region from Dashboard → Connect.

## Verify

```sql
select count(*) from public.facilities;
select count(*) from pg_policies where schemaname = 'public';
select public.region_geojson(26.79, 75.79, 26.92, 75.86, true);
```

Then sign up in the app: the `on_auth_user_created` trigger should create the profile row.

## One-paste option

`supabase/apply_all.sql` is all migrations concatenated. On a brand-new project, paste that
single file into the SQL editor. Run it **once**: a second run fails on `type "user_role" already
exists` (the schema is already there). It also installs `pg_net` for SOS push delivery. Configure
the Expo project's FCM/APNs credentials before expecting standalone APK notifications.

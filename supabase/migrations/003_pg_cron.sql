-- 003_pg_cron.sql
-- Server-side Dead-Man escalation: every minute, even when the device is off.
-- Also expires road blocks and drains stale pending alerts (retryable by backend).

do $ext$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      execute 'create extension if not exists pg_cron';
    exception when others then
      raise notice 'pg_cron could not be enabled (%); use the FastAPI scheduler', sqlerrm;
    end;
  else
    raise notice 'pg_cron is not available; use the FastAPI scheduler';
  end if;
end
$ext$;

do $cron$
declare
  r record;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- Idempotent re-schedule on every migration run.
    for r in select jobid from cron.job
             where jobname in ('sanjivni-deadman-escalate', 'sanjivni-road-block-expiry')
    loop
      perform cron.unschedule(r.jobid);
    end loop;

    perform cron.schedule(
      'sanjivni-deadman-escalate',
      '* * * * *',
      $job$select public.deadman_escalate();$job$
    );

    perform cron.schedule(
      'sanjivni-road-block-expiry',
      '*/10 * * * *',
      $job$update public.road_blocks set active = false
             where active and expires_at is not null and expires_at < now();$job$
    );
  else
    raise notice 'pg_cron unavailable: schedule deadman escalation in the FastAPI backend instead';
  end if;
end
$cron$;

-- Backend scheduler calls this every 60s; safe to run concurrently with pg_cron
-- (SKIP LOCKED inside deadman_escalate prevents double beacons).
create or replace function public.expire_road_blocks()
returns integer
language sql
security definer
set search_path = public
as $$
  with expired as (
    update public.road_blocks
       set active = false
     where active and expires_at is not null and expires_at < now()
     returning 1
  )
  select count(*)::integer from expired;
$$;

revoke execute on function public.expire_road_blocks() from public, anon, authenticated;
grant execute on function public.expire_road_blocks() to service_role;

-- Tell PostgREST to pick up the new tables/functions immediately.
notify pgrst, 'reload schema';

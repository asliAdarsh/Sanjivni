-- 005_sos_push_notifications.sql
-- Staff push registration plus an SOS insert trigger that sends Expo push
-- notifications through pg_net. This works while the mobile app is backgrounded
-- or terminated; it does not depend on the FastAPI scheduler or Realtime.

create schema if not exists extensions;
create extension if not exists pg_net with schema extensions;

create table if not exists public.device_push_tokens (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid not null references public.profiles (id) on delete cascade,
  token       text not null unique,
  platform    text not null check (platform in ('android', 'ios')),
  enabled     boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists device_push_tokens_profile_idx
  on public.device_push_tokens (profile_id) where enabled;

drop trigger if exists device_push_tokens_touch on public.device_push_tokens;
create trigger device_push_tokens_touch before update on public.device_push_tokens
  for each row execute function public.set_updated_at();

alter table public.device_push_tokens enable row level security;

drop policy if exists push_tokens_select_own on public.device_push_tokens;
create policy push_tokens_select_own on public.device_push_tokens
  for select to authenticated using (profile_id = auth.uid());

drop policy if exists push_tokens_insert_own on public.device_push_tokens;
create policy push_tokens_insert_own on public.device_push_tokens
  for insert to authenticated with check (profile_id = auth.uid());

drop policy if exists push_tokens_update_own on public.device_push_tokens;
create policy push_tokens_update_own on public.device_push_tokens
  for update to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

drop policy if exists push_tokens_delete_own on public.device_push_tokens;
create policy push_tokens_delete_own on public.device_push_tokens
  for delete to authenticated using (profile_id = auth.uid());

grant select, insert, update, delete on public.device_push_tokens to authenticated;

-- ---------------------------------------------------------------------------
-- SOS -> Expo Push
-- The trigger runs as the table owner so it can read tokens across staff
-- profiles; clients still only see their own token rows through RLS.
-- ---------------------------------------------------------------------------
create or replace function public.notify_staff_sos()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_tokens    text[];
  v_count     integer;
  v_offset    integer;
  v_payload   jsonb;
  v_title     text;
  v_name      text;
  v_body      text;
begin
  if new.status <> 'active' then
    return new;
  end if;

  select array_agg(t.token)
    into v_tokens
    from public.device_push_tokens t
    join public.profiles p on p.id = t.profile_id
   where t.enabled
     and p.role in ('rescuer', 'camp_admin', 'planner')
     and p.id <> new.profile_id;

  v_count := coalesce(cardinality(v_tokens), 0);
  if v_count = 0 then
    return new;
  end if;

  v_title := 'SOS · ' || initcap(new.kind::text);
  select coalesce(nullif(btrim(p.full_name), ''), 'A Sanjivni user')
    into v_name
    from public.profiles p
   where p.id = new.profile_id;
  v_body := v_name || ' needs help. Open Sanjivni to dispatch.';

  for v_offset in 0..v_count - 1 by 100 loop
    select jsonb_agg(
      jsonb_build_object(
        'to', token,
        'title', v_title,
        'body', v_body,
        'sound', 'siren.wav',
        'priority', 'high',
        'channelId', 'sos',
        'data', jsonb_build_object(
          'type', 'sos',
          'beaconId', new.id,
          'kind', new.kind,
          'lat', new.lat,
          'lng', new.lng
        )
      )
    )
      into v_payload
      from unnest(v_tokens[v_offset + 1 : least(v_offset + 100, v_count)]) as token;

    if v_payload is not null then
      begin
        perform net.http_post(
          url := 'https://exp.host/--/api/v2/push/send',
          body := v_payload,
          headers := '{"Content-Type":"application/json"}'::jsonb,
          timeout_milliseconds := 5000
        );
      exception when others then
        -- Never abort the SOS insert because the push queue is unavailable.
        raise warning 'SOS push enqueue failed: %', sqlerrm;
      end;
    end if;
  end loop;

  return new;
end;
$$;

revoke execute on function public.notify_staff_sos() from public, anon, authenticated;

drop trigger if exists sos_notify_staff on public.sos_beacons;
create trigger sos_notify_staff
  after insert on public.sos_beacons
  for each row
  when (new.status = 'active')
  execute function public.notify_staff_sos();

notify pgrst, 'reload schema';

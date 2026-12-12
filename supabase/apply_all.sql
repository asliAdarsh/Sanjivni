-- 001_init_postgis_schema.sql
-- Sanjivni core schema: PostGIS, admin hierarchy, facilities, camps, 5-pillar stock,
-- SOS beacons, passive dead-man timers, road blocks, volunteer shifts, alert outbox.
-- All spatial predicates run in EPSG:4326 and convert to geography for metres.

create schema if not exists extensions;
create extension if not exists postgis with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.user_role as enum ('civilian', 'rescuer', 'camp_admin', 'planner');
create type public.facility_type as enum (
  'hospital', 'clinic', 'doctors', 'pharmacy', 'health_post', 'assembly_point', 'shelter',
  'police_station', 'bus_station', 'train_station', 'fire_station'
);
create type public.operational_status as enum ('open', 'closed', 'unknown');
create type public.camp_kind as enum ('relief', 'medical', 'temporary', 'basecamp');
create type public.camp_status as enum ('active', 'paused', 'closed');
create type public.pillar_kind as enum ('food', 'water', 'medicine', 'blankets', 'volunteers');
create type public.pillar_status as enum ('critical', 'low', 'stable');
create type public.sos_kind as enum ('medical', 'trapped', 'lost', 'supply', 'other');
create type public.sos_source as enum ('manual', 'deadman', 'volunteer');
create type public.sos_status as enum ('active', 'acknowledged', 'resolved', 'false_alarm');
create type public.road_kind as enum ('road_block', 'landslide', 'flood', 'bridge_out');
create type public.alert_status as enum ('pending', 'sent', 'failed', 'skipped');

-- ---------------------------------------------------------------------------
-- Generic helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.hours_to_zero(
  p_quantity double precision,
  p_per_person_daily double precision,
  p_people integer
) returns double precision
language sql
immutable
as $$
  select case
    when p_quantity is null or p_per_person_daily is null or p_people is null then null
    when p_per_person_daily <= 0 or p_people <= 0 then null
    else round((((p_quantity / (p_per_person_daily * p_people)) * 24.0)::numeric), 1)::double precision
  end;
$$;

-- ---------------------------------------------------------------------------
-- Admin hierarchy (pcode-keyed: province -> district -> municipality/palika)
-- pcodes are stable opaque keys (osm:R<id> from OSM boundaries by default).
-- Never join facilities/camps to these rows by name.
-- ---------------------------------------------------------------------------
create table public.admin_units (
  pcode        text primary key,
  level        smallint not null check (level between 1 and 3),
  name_en      text not null,
  name_local   text,
  parent_pcode text references public.admin_units (pcode) on update cascade on delete set null,
  centroid_lat double precision,
  centroid_lng double precision,
  geom         extensions.geometry(MultiPolygon, 4326),
  source       text not null default 'osm',
  updated_at   timestamptz not null default now()
);

create index admin_units_level_idx on public.admin_units (level);
create index admin_units_parent_idx on public.admin_units (parent_pcode);
create index admin_units_geom_idx on public.admin_units using gist (geom);

create trigger admin_units_touch before update on public.admin_units
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Profiles (1:1 with auth.users, created by trigger)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  role              public.user_role not null default 'civilian',
  full_name         text not null default '',
  phone             text,
  emergency_contact text,
  skills            text[] not null default '{}'
                    check (skills <@ array['first_aid', 'driving', 'cooking', 'local_guide',
                                           'translation', 'medical', 'logistics']::text[]),
  volunteer_available boolean not null default false,
  assigned_pcode    text,
  preferred_language text not null default 'en' check (preferred_language in ('en', 'hi')),
  theme_preference  text not null default 'system' check (theme_preference in ('light', 'dark', 'system')),
  demo_mode         boolean not null default false,
  demo_lat          double precision check (demo_lat between -90 and 90),
  demo_lng          double precision check (demo_lng between -180 and 180),
  last_lat          double precision check (last_lat between -90 and 90),
  last_lng          double precision check (last_lng between -180 and 180),
  last_seen_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index profiles_role_idx on public.profiles (role);
create index profiles_assigned_pcode_idx on public.profiles (assigned_pcode);
create index profiles_volunteers_idx on public.profiles (volunteer_available) where volunteer_available;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Facilities (hospitals, clinics, pharmacies, assembly points)
-- ---------------------------------------------------------------------------
create table public.facilities (
  id                 uuid primary key default gen_random_uuid(),
  osm_id             text unique,
  name_en            text not null,
  name_local         text,
  type               public.facility_type not null,
  operational_status public.operational_status not null default 'unknown',
  lat                double precision not null check (lat between -90 and 90),
  lng                double precision not null check (lng between -180 and 180),
  geom               extensions.geometry(Point, 4326) not null,
  phone              text,
  address            text,
  beds_total         integer check (beds_total >= 0),
  beds_available     integer check (beds_available >= 0),
  is_camp_mode       boolean not null default false,
  adm1_pcode         text,
  adm2_pcode         text,
  adm3_pcode         text,
  source             text not null default 'osm',
  updated_at         timestamptz not null default now()
);

create index facilities_geom_idx on public.facilities using gist (geom);
create index facilities_type_idx on public.facilities (type);
create index facilities_adm_idx on public.facilities (adm1_pcode, adm2_pcode, adm3_pcode);
create index facilities_name_en_trgm_idx on public.facilities using gin (name_en extensions.gin_trgm_ops);
create index facilities_name_local_trgm_idx on public.facilities using gin (name_local extensions.gin_trgm_ops);

create or replace function public.set_facility_geom()
returns trigger
language plpgsql
set search_path = public, extensions
as $$
begin
  new.geom := ST_SetSRID(ST_MakePoint(new.lng, new.lat), 4326);
  return new;
end;
$$;

create trigger facilities_geom before insert or update of lat, lng on public.facilities
  for each row execute function public.set_facility_geom();

create trigger facilities_touch before update on public.facilities
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Camps
-- ---------------------------------------------------------------------------
create table public.camps (
  id             uuid primary key default gen_random_uuid(),
  facility_id    uuid references public.facilities (id) on delete set null,
  name           text not null,
  kind           public.camp_kind not null default 'relief',
  status         public.camp_status not null default 'active',
  lat            double precision not null check (lat between -90 and 90),
  lng            double precision not null check (lng between -180 and 180),
  geom           extensions.geometry(Point, 4326) not null,
  capacity       integer check (capacity >= 0),
  sheltered_count integer not null default 0 check (sheltered_count >= 0),
  contact_phone  text,
  notes          text,
  adm1_pcode     text,
  adm2_pcode     text,
  adm3_pcode     text,
  created_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index camps_geom_idx on public.camps using gist (geom);
create index camps_adm_idx on public.camps (adm1_pcode, adm2_pcode, adm3_pcode);
create index camps_status_idx on public.camps (status);
create unique index camps_one_active_per_facility_idx
  on public.camps (facility_id)
  where facility_id is not null and status <> 'closed';

create or replace function public.set_camp_geom()
returns trigger
language plpgsql
set search_path = public, extensions
as $$
begin
  new.geom := ST_SetSRID(ST_MakePoint(new.lng, new.lat), 4326);
  return new;
end;
$$;

create trigger camps_geom before insert or update of lat, lng on public.camps
  for each row execute function public.set_camp_geom();

create trigger camps_touch before update on public.camps
  for each row execute function public.set_updated_at();

-- Hospital-to-camp mode: toggling a facility on creates a linked medical camp
-- (and seeds its five stock rows); toggling it off closes that camp.
create or replace function public.sync_facility_camp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.is_camp_mode and (tg_op = 'INSERT' or not coalesce(old.is_camp_mode, false)) then
    if not exists (
      select 1 from public.camps c
      where c.facility_id = new.id and c.status <> 'closed'
    ) then
      insert into public.camps
        (facility_id, name, kind, lat, lng, adm1_pcode, adm2_pcode, adm3_pcode, created_by)
      values
        (new.id, new.name_en, 'medical', new.lat, new.lng,
         new.adm1_pcode, new.adm2_pcode, new.adm3_pcode, auth.uid());
    end if;
  elsif tg_op = 'UPDATE' and old.is_camp_mode and not new.is_camp_mode then
    update public.camps
       set status = 'closed'
     where facility_id = new.id and status <> 'closed';
  end if;
  return new;
end;
$$;

create trigger facilities_camp_sync
  after insert or update of is_camp_mode on public.facilities
  for each row execute function public.sync_facility_camp();

-- ---------------------------------------------------------------------------
-- 5-pillar stock
-- ---------------------------------------------------------------------------
create table public.camp_stock (
  camp_id             uuid not null references public.camps (id) on delete cascade,
  pillar              public.pillar_kind not null,
  quantity            double precision not null default 0 check (quantity >= 0),
  unit                text not null,
  per_person_daily    double precision check (per_person_daily >= 0),
  available_volunteers integer not null default 0 check (available_volunteers >= 0),
  required_volunteers  integer not null default 0 check (required_volunteers >= 0),
  status_override     public.pillar_status,
  updated_by          uuid references public.profiles (id) on delete set null,
  updated_at          timestamptz not null default now(),
  primary key (camp_id, pillar)
);

create trigger camp_stock_touch before update on public.camp_stock
  for each row execute function public.set_updated_at();

create or replace function public.seed_camp_stock()
returns trigger
language plpgsql
as $$
begin
  insert into public.camp_stock (camp_id, pillar, quantity, unit, per_person_daily, required_volunteers)
  values
    (new.id, 'food', 0, 'kg', 0.6, 0),
    (new.id, 'water', 0, 'L', 3.0, 0),
    (new.id, 'medicine', 0, 'kits', 0.05, 0),
    (new.id, 'blankets', 0, 'units', 0, 0),
    (new.id, 'volunteers', 0, 'people', 0, 4)
  on conflict (camp_id, pillar) do nothing;
  return new;
end;
$$;

create trigger camps_seed_stock after insert on public.camps
  for each row execute function public.seed_camp_stock();

-- Derived board: hours_left from sheltered_count and per-person daily consumption.
create or replace view public.camp_pillar_board
with (security_invoker = true)
as
select
  s.camp_id,
  s.pillar,
  s.quantity,
  s.unit,
  s.per_person_daily,
  s.available_volunteers,
  s.required_volunteers,
  c.sheltered_count,
  case
    when s.pillar = 'volunteers' then null
    else public.hours_to_zero(s.quantity, s.per_person_daily, c.sheltered_count)
  end as hours_left,
  coalesce(
    s.status_override,
    case
      when s.pillar = 'volunteers' then
        case
          when s.required_volunteers <= 0 then 'stable'::public.pillar_status
          when s.available_volunteers >= s.required_volunteers then 'stable'::public.pillar_status
          when s.available_volunteers >= ceil(s.required_volunteers * 0.5) then 'low'::public.pillar_status
          else 'critical'::public.pillar_status
        end
      else
        case
          when s.per_person_daily is null or s.per_person_daily <= 0 or c.sheltered_count <= 0
            then 'stable'::public.pillar_status
          when s.quantity <= 0 then 'critical'::public.pillar_status
          when public.hours_to_zero(s.quantity, s.per_person_daily, c.sheltered_count) <= 24
            then 'critical'::public.pillar_status
          when public.hours_to_zero(s.quantity, s.per_person_daily, c.sheltered_count) <= 72
            then 'low'::public.pillar_status
          else 'stable'::public.pillar_status
        end
    end
  ) as status
from public.camp_stock s
join public.camps c on c.id = s.camp_id;

-- ---------------------------------------------------------------------------
-- SOS beacons
-- ---------------------------------------------------------------------------
create table public.sos_beacons (
  id              uuid primary key default gen_random_uuid(),
  profile_id      uuid not null references public.profiles (id) on delete cascade,
  kind            public.sos_kind not null default 'other',
  source          public.sos_source not null default 'manual',
  status          public.sos_status not null default 'active',
  message         text,
  lat             double precision check (lat between -90 and 90),
  lng             double precision check (lng between -180 and 180),
  geom            extensions.geometry(Point, 4326),
  battery_level   numeric(5, 2),
  supply_snapshot jsonb not null default '{}'::jsonb,
  breadcrumbs     jsonb not null default '[]'::jsonb,
  last_known_at   timestamptz,
  acknowledged_by uuid references public.profiles (id) on delete set null,
  acknowledged_at timestamptz,
  resolved_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index sos_beacons_geom_idx on public.sos_beacons using gist (geom);
create index sos_beacons_status_idx on public.sos_beacons (status, created_at desc);
create unique index sos_beacons_one_open_per_profile_idx
  on public.sos_beacons (profile_id)
  where status in ('active', 'acknowledged');

create or replace function public.set_sos_geom()
returns trigger
language plpgsql
set search_path = public, extensions
as $$
begin
  if new.lat is not null and new.lng is not null then
    new.geom := ST_SetSRID(ST_MakePoint(new.lng, new.lat), 4326);
  end if;
  new.last_known_at := coalesce(new.last_known_at, now());
  return new;
end;
$$;

create trigger sos_beacons_geom before insert or update of lat, lng on public.sos_beacons
  for each row execute function public.set_sos_geom();

create trigger sos_beacons_touch before update on public.sos_beacons
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Passive dead-man timers
-- ---------------------------------------------------------------------------
create table public.deadman_timers (
  profile_id      uuid primary key references public.profiles (id) on delete cascade,
  armed           boolean not null default false,
  interval_minutes integer not null default 120 check (interval_minutes between 15 and 2880),
  grace_minutes    integer not null default 15 check (grace_minutes between 5 and 240),
  last_reset_at    timestamptz not null default now(),
  last_reset_source text not null default 'manual',
  paused_until     timestamptz,
  paused_reason    text,
  last_lat         double precision check (last_lat between -90 and 90),
  last_lng         double precision check (last_lng between -180 and 180),
  breadcrumbs      jsonb not null default '[]'::jsonb,
  supply_snapshot  jsonb not null default '{}'::jsonb,
  stage            smallint not null default 0 check (stage in (0, 15, 30, 99)),
  fired_beacon_id  uuid references public.sos_beacons (id) on delete set null,
  updated_at       timestamptz not null default now()
);

create index deadman_timers_armed_idx on public.deadman_timers (last_reset_at) where armed;

create trigger deadman_timers_touch before update on public.deadman_timers
  for each row execute function public.set_updated_at();

create or replace function public.arm_deadman(
  p_interval_minutes integer,
  p_grace_minutes integer,
  p_lat double precision,
  p_lng double precision,
  p_supply_snapshot jsonb default '{}'::jsonb
) returns public.deadman_timers
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.deadman_timers;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  insert into public.deadman_timers as t (
    profile_id, armed, interval_minutes, grace_minutes,
    last_reset_at, last_reset_source, last_lat, last_lng,
    breadcrumbs, supply_snapshot, stage
  ) values (
    v_uid, true, p_interval_minutes, p_grace_minutes,
    now(), 'arm', p_lat, p_lng,
    jsonb_build_array(jsonb_build_object('lat', p_lat, 'lng', p_lng, 'ts', now(), 'source', 'arm')),
    coalesce(p_supply_snapshot, '{}'::jsonb), 0
  )
  on conflict (profile_id) do update set
    armed = true,
    interval_minutes = excluded.interval_minutes,
    grace_minutes = excluded.grace_minutes,
    last_reset_at = now(),
    last_reset_source = 'arm',
    last_lat = excluded.last_lat,
    last_lng = excluded.last_lng,
    breadcrumbs = jsonb_build_array(jsonb_build_object('lat', p_lat, 'lng', p_lng, 'ts', now(), 'source', 'arm')),
    supply_snapshot = coalesce(p_supply_snapshot, t.supply_snapshot),
    paused_until = null,
    paused_reason = null,
    stage = 0,
    fired_beacon_id = null
  returning * into v_row;
  update public.profiles
     set last_lat = p_lat, last_lng = p_lng, last_seen_at = now()
   where id = v_uid;
  return v_row;
end;
$$;

create or replace function public.deadman_checkin(
  p_lat double precision,
  p_lng double precision,
  p_source text default 'manual',
  p_supply_snapshot jsonb default null
) returns public.deadman_timers
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.deadman_timers;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  update public.deadman_timers
     set last_reset_at = now(),
         last_reset_source = left(coalesce(p_source, 'manual'), 32),
         last_lat = coalesce(p_lat, last_lat),
         last_lng = coalesce(p_lng, last_lng),
         breadcrumbs = (
           select coalesce(jsonb_agg(b), '[]'::jsonb)
           from (
             select b
             from jsonb_array_elements(
               coalesce(public.deadman_timers.breadcrumbs, '[]'::jsonb) || jsonb_build_array(
                 jsonb_build_object('lat', p_lat, 'lng', p_lng, 'ts', now(), 'source', left(coalesce(p_source, 'manual'), 32))
               )
             ) as b
             order by b->>'ts' desc
             limit 50
           ) recent
         ),
         supply_snapshot = coalesce(p_supply_snapshot, supply_snapshot),
         stage = 0,
         fired_beacon_id = null,
         paused_until = null,
         paused_reason = null
   where profile_id = v_uid
   returning * into v_row;
  update public.profiles
     set last_lat = coalesce(p_lat, last_lat),
         last_lng = coalesce(p_lng, last_lng),
         last_seen_at = now()
   where id = v_uid;
  return v_row;
end;
$$;

create or replace function public.disarm_deadman()
returns public.deadman_timers
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.deadman_timers;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  update public.deadman_timers
     set armed = false, stage = 0, fired_beacon_id = null, paused_until = null
   where profile_id = v_uid
   returning * into v_row;
  if v_row.profile_id is null then
    insert into public.deadman_timers (profile_id, armed) values (v_uid, false) returning * into v_row;
  end if;
  return v_row;
end;
$$;

create or replace function public.pause_deadman(p_reason text, p_minutes integer default 60)
returns public.deadman_timers
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.deadman_timers;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = 'P0001';
  end if;
  update public.deadman_timers
     set paused_until = now() + make_interval(mins => greatest(p_minutes, 5)),
         paused_reason = left(coalesce(p_reason, 'shelter'), 120)
   where profile_id = v_uid
   returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Alert outbox (server-delivered SMS/webhook alerts, e.g. dead-man buddy alert)
-- ---------------------------------------------------------------------------
create table public.alert_outbox (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid references public.profiles (id) on delete set null,
  channel     text not null default 'sms',
  recipient   text not null,
  body        text not null,
  dedupe_key  text unique,
  status      public.alert_status not null default 'pending',
  attempts    integer not null default 0,
  last_error  text,
  created_at  timestamptz not null default now(),
  sent_at     timestamptz
);

create index alert_outbox_pending_idx on public.alert_outbox (status, created_at) where status = 'pending';

-- ---------------------------------------------------------------------------
-- Road blocks / landslide / flood
-- ---------------------------------------------------------------------------
create table public.road_blocks (
  id          uuid primary key default gen_random_uuid(),
  kind        public.road_kind not null default 'road_block',
  description text not null default '',
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  geom        extensions.geometry(Point, 4326) not null,
  radius_m    integer not null default 500 check (radius_m between 10 and 20000),
  severity    smallint not null default 3 check (severity between 1 and 5),
  active      boolean not null default true,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz,
  updated_at  timestamptz not null default now()
);

create index road_blocks_geom_idx on public.road_blocks using gist (geom);
create index road_blocks_active_idx on public.road_blocks (active) where active;

create or replace function public.set_road_block_geom()
returns trigger
language plpgsql
set search_path = public, extensions
as $$
begin
  new.geom := ST_SetSRID(ST_MakePoint(new.lng, new.lat), 4326);
  return new;
end;
$$;

create trigger road_blocks_geom before insert or update of lat, lng on public.road_blocks
  for each row execute function public.set_road_block_geom();

create trigger road_blocks_touch before update on public.road_blocks
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Volunteer shifts (QR check-in)
-- ---------------------------------------------------------------------------
create table public.volunteer_shifts (
  id           uuid primary key default gen_random_uuid(),
  camp_id      uuid not null references public.camps (id) on delete cascade,
  volunteer_id uuid not null references public.profiles (id) on delete cascade,
  checked_in_at timestamptz not null default now(),
  checked_out_at timestamptz,
  method       text not null default 'qr' check (method in ('qr', 'manual')),
  verified_by  uuid references public.profiles (id) on delete set null
);

create unique index volunteer_shifts_open_idx
  on public.volunteer_shifts (camp_id, volunteer_id)
  where checked_out_at is null;
create index volunteer_shifts_camp_idx on public.volunteer_shifts (camp_id, checked_in_at desc);

-- ---------------------------------------------------------------------------
-- Community facility reports (closed clinics / pharmacies)
-- ---------------------------------------------------------------------------
create table public.facility_reports (
  id          uuid primary key default gen_random_uuid(),
  facility_id uuid not null references public.facilities (id) on delete cascade,
  reported_by uuid references public.profiles (id) on delete set null,
  status      public.operational_status not null,
  note        text,
  created_at  timestamptz not null default now()
);

create index facility_reports_facility_idx on public.facility_reports (facility_id, created_at desc);

create or replace function public.apply_facility_report()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.facilities
     set operational_status = new.status,
         updated_at = now()
   where id = new.facility_id;
  return new;
end;
$$;

create trigger facility_reports_apply after insert on public.facility_reports
  for each row execute function public.apply_facility_report();

-- ---------------------------------------------------------------------------
-- Auth trigger: create profile from signup metadata
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text := coalesce(new.raw_user_meta_data->>'role', 'civilian');
  v_skills text[];
begin
  if v_role not in ('civilian', 'rescuer', 'camp_admin', 'planner') then
    v_role := 'civilian';
  end if;

  select coalesce(array_agg(value), '{}')
    into v_skills
  from jsonb_array_elements_text(coalesce(new.raw_user_meta_data->'skills', '[]'::jsonb)) as value
  where value in ('first_aid', 'driving', 'cooking', 'local_guide', 'translation', 'medical', 'logistics');

  insert into public.profiles (
    id, role, full_name, phone, emergency_contact, skills, assigned_pcode
  ) values (
    new.id,
    v_role::public.user_role,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    nullif(new.raw_user_meta_data->>'phone', ''),
    nullif(new.raw_user_meta_data->>'emergency_contact', ''),
    coalesce(v_skills, '{}'),
    nullif(new.raw_user_meta_data->>'assigned_pcode', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Protects self-service profile updates: users cannot promote themselves or
-- reassign their own area. Staff (and service_role) may.
create or replace function public.guard_profile_privileges()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Self-service edits never change role or area, even for staff accounts.
  -- Service-role updates have auth.uid() = null and pass through.
  if auth.uid() is not null and auth.uid() = new.id then
    new.role := old.role;
    new.assigned_pcode := old.assigned_pcode;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Area / role helpers (security definer bypasses RLS -> safe in policies)
-- ---------------------------------------------------------------------------
create or replace function public.current_role_name()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.role::text from public.profiles p where p.id = auth.uid();
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.role in ('rescuer', 'camp_admin', 'planner')
  );
$$;

create or replace function public.can_manage_area(
  p_adm1 text, p_adm2 text, p_adm3 text
) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.role in ('camp_admin', 'planner')
      and (
        p.role = 'planner'
        or (
          p.assigned_pcode is not null
          and p.assigned_pcode = any (array[p_adm1, p_adm2, p_adm3])
        )
      )
  );
$$;

-- ---------------------------------------------------------------------------
-- RPC: nearby facilities / camps (metres, geography)
-- ---------------------------------------------------------------------------
create or replace function public.nearby_facilities(
  p_lat double precision,
  p_lng double precision,
  p_radius_m integer default 25000,
  p_limit integer default 300
) returns table (
  id uuid, osm_id text, name_en text, name_local text, type public.facility_type,
  operational_status public.operational_status, lat double precision, lng double precision,
  phone text, address text, beds_total integer, beds_available integer,
  is_camp_mode boolean, adm1_pcode text, adm2_pcode text, adm3_pcode text,
  distance_m double precision
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select f.id, f.osm_id, f.name_en, f.name_local, f.type, f.operational_status,
         f.lat, f.lng, f.phone, f.address, f.beds_total, f.beds_available,
         f.is_camp_mode, f.adm1_pcode, f.adm2_pcode, f.adm3_pcode,
         ST_Distance(f.geom::geography, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography) as distance_m
  from public.facilities f
  where ST_DWithin(
    f.geom::geography,
    ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography,
    least(greatest(p_radius_m, 100), 200000)
  )
  order by distance_m
  limit least(greatest(p_limit, 1), 1000);
$$;

create or replace function public.nearby_camps(
  p_lat double precision,
  p_lng double precision,
  p_radius_m integer default 25000,
  p_limit integer default 100
) returns table (
  id uuid, facility_id uuid, name text, kind public.camp_kind, status public.camp_status,
  lat double precision, lng double precision, capacity integer, sheltered_count integer,
  contact_phone text, notes text, adm1_pcode text, adm2_pcode text, adm3_pcode text,
  distance_m double precision, board jsonb
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select c.id, c.facility_id, c.name, c.kind, c.status, c.lat, c.lng, c.capacity,
         c.sheltered_count, c.contact_phone, c.notes, c.adm1_pcode, c.adm2_pcode, c.adm3_pcode,
         ST_Distance(c.geom::geography, ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography) as distance_m,
         coalesce((
           select jsonb_object_agg(
             b.pillar::text,
             jsonb_build_object(
               'quantity', b.quantity, 'unit', b.unit, 'hours_left', b.hours_left,
               'status', b.status, 'available_volunteers', b.available_volunteers,
               'required_volunteers', b.required_volunteers
             )
           )
           from public.camp_pillar_board b where b.camp_id = c.id
         ), '{}'::jsonb) as board
  from public.camps c
  where c.status <> 'closed'
    and ST_DWithin(
      c.geom::geography,
      ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography,
      least(greatest(p_radius_m, 100), 200000)
    )
  order by distance_m
  limit least(greatest(p_limit, 1), 500);
$$;

-- ---------------------------------------------------------------------------
-- RPC: region GeoJSON (used by API sync response and planner export)
-- ---------------------------------------------------------------------------
create or replace function public.region_geojson(
  p_min_lat double precision,
  p_min_lng double precision,
  p_max_lat double precision,
  p_max_lng double precision,
  p_include_camps boolean default true
) returns jsonb
language sql
stable
security definer
set search_path = public, extensions
as $$
  with env as (
    select ST_MakeEnvelope(p_min_lng, p_min_lat, p_max_lng, p_max_lat, 4326) as g
  ),
  facility_features as (
    select jsonb_build_object(
      'type', 'Feature',
      'id', f.id,
      'geometry', jsonb_build_object('type', 'Point', 'coordinates', jsonb_build_array(f.lng, f.lat)),
      'properties', jsonb_build_object(
        'layer', 'facility', 'id', f.id, 'osm_id', f.osm_id, 'name_en', f.name_en,
        'name_local', f.name_local, 'type', f.type, 'operational_status', f.operational_status,
        'phone', f.phone, 'address', f.address, 'beds_total', f.beds_total,
        'beds_available', f.beds_available, 'is_camp_mode', f.is_camp_mode,
        'adm1_pcode', f.adm1_pcode, 'adm2_pcode', f.adm2_pcode, 'adm3_pcode', f.adm3_pcode
      )
    ) as feature
    from public.facilities f, env
    where f.geom && env.g
  ),
  camp_features as (
    select jsonb_build_object(
      'type', 'Feature',
      'id', c.id,
      'geometry', jsonb_build_object('type', 'Point', 'coordinates', jsonb_build_array(c.lng, c.lat)),
      'properties', jsonb_build_object(
        'layer', 'camp', 'id', c.id, 'name', c.name, 'kind', c.kind, 'status', c.status,
        'capacity', c.capacity, 'sheltered_count', c.sheltered_count,
        'contact_phone', c.contact_phone, 'notes', c.notes,
        'adm1_pcode', c.adm1_pcode, 'adm2_pcode', c.adm2_pcode, 'adm3_pcode', c.adm3_pcode,
        'board', coalesce((
          select jsonb_object_agg(b.pillar::text,
            jsonb_build_object('quantity', b.quantity, 'unit', b.unit,
                               'hours_left', b.hours_left, 'status', b.status))
          from public.camp_pillar_board b where b.camp_id = c.id
        ), '{}'::jsonb)
      )
    ) as feature
    from public.camps c, env
    where p_include_camps and c.status <> 'closed' and c.geom && env.g
  )
  select jsonb_build_object(
    'type', 'FeatureCollection',
    'features',
      coalesce((select jsonb_agg(feature) from facility_features), '[]'::jsonb)
      || coalesce((select jsonb_agg(feature) from camp_features), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- RPC: upsert admin hierarchy + OSM facilities (service_role / backend only)
-- ---------------------------------------------------------------------------
create or replace function public.upsert_region(
  p_admin_units jsonb,
  p_facilities jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_admin integer := 0;
  v_facilities integer := 0;
begin
  for r in
    select * from jsonb_to_recordset(coalesce(p_admin_units, '[]'::jsonb)) as x(
      pcode text, level smallint, name_en text, name_local text, parent_pcode text,
      centroid_lat double precision, centroid_lng double precision
    )
    order by level
  loop
    insert into public.admin_units as a
      (pcode, level, name_en, name_local, parent_pcode, centroid_lat, centroid_lng, source)
    values (r.pcode, r.level, r.name_en, r.name_local, r.parent_pcode, r.centroid_lat, r.centroid_lng, 'osm')
    on conflict (pcode) do update set
      level = excluded.level,
      name_en = excluded.name_en,
      name_local = coalesce(excluded.name_local, a.name_local),
      parent_pcode = coalesce(excluded.parent_pcode, a.parent_pcode),
      centroid_lat = coalesce(excluded.centroid_lat, a.centroid_lat),
      centroid_lng = coalesce(excluded.centroid_lng, a.centroid_lng),
      updated_at = now();
    v_admin := v_admin + 1;
  end loop;

  insert into public.facilities as f
    (osm_id, name_en, name_local, type, lat, lng, phone, address,
     beds_total, beds_available, adm1_pcode, adm2_pcode, adm3_pcode, source)
  select
    x.osm_id,
    x.name_en,
    x.name_local,
    (case
       when x.type in ('hospital','clinic','doctors','pharmacy','health_post','assembly_point','shelter',
                       'police_station','bus_station','train_station','fire_station')
         then x.type::public.facility_type
       else 'clinic'::public.facility_type
     end),
    x.lat, x.lng, x.phone, x.address,
    x.beds_total, x.beds_available, x.adm1_pcode, x.adm2_pcode, x.adm3_pcode,
    'osm'
  from jsonb_to_recordset(coalesce(p_facilities, '[]'::jsonb)) as x(
    osm_id text, name_en text, name_local text, type text,
    lat double precision, lng double precision, phone text, address text,
    beds_total integer, beds_available integer,
    adm1_pcode text, adm2_pcode text, adm3_pcode text
  )
  where x.lat between -90 and 90
    and x.lng between -180 and 180
    and x.name_en is not null
    and x.osm_id is not null
  on conflict (osm_id) do update set
    name_en = excluded.name_en,
    name_local = coalesce(excluded.name_local, f.name_local),
    type = excluded.type,
    lat = excluded.lat,
    lng = excluded.lng,
    phone = coalesce(excluded.phone, f.phone),
    address = coalesce(excluded.address, f.address),
    beds_total = coalesce(excluded.beds_total, f.beds_total),
    beds_available = coalesce(excluded.beds_available, f.beds_available),
    adm1_pcode = coalesce(excluded.adm1_pcode, f.adm1_pcode),
    adm2_pcode = coalesce(excluded.adm2_pcode, f.adm2_pcode),
    adm3_pcode = coalesce(excluded.adm3_pcode, f.adm3_pcode),
    updated_at = now();

  get diagnostics v_facilities = row_count;
  return jsonb_build_object('admin_units', v_admin, 'facilities', v_facilities);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: resolve admin hierarchy containing a point (by pcode, never names)
-- ---------------------------------------------------------------------------
create or replace function public.admin_context(
  p_lat double precision,
  p_lng double precision
) returns table (
  adm1_pcode text, adm1_name text,
  adm2_pcode text, adm2_name text,
  adm3_pcode text, adm3_name text
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
  v_point extensions.geometry := ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326);
  v1 text; n1 text;
  v2 text; n2 text;
  v3 text; n3 text;
begin
  select u.pcode, u.name_en into v3, n3
  from public.admin_units u
  where u.level = 3 and u.geom is not null and ST_Contains(u.geom, v_point)
  limit 1;

  select u.pcode, u.name_en into v2, n2
  from public.admin_units u
  where u.level = 2 and u.geom is not null and ST_Contains(u.geom, v_point)
  limit 1;

  select u.pcode, u.name_en into v1, n1
  from public.admin_units u
  where u.level = 1 and u.geom is not null and ST_Contains(u.geom, v_point)
  limit 1;

  if v3 is null then
    select u.pcode, u.name_en into v3, n3
    from public.admin_units u
    where u.level = 3 and u.centroid_lat is not null
    order by ((u.centroid_lat - p_lat)^2 + (u.centroid_lng - p_lng)^2)
    limit 1;
  end if;

  if v2 is null then
    select u.pcode, u.name_en into v2, n2
    from public.admin_units u
    where u.level = 2 and u.centroid_lat is not null
    order by ((u.centroid_lat - p_lat)^2 + (u.centroid_lng - p_lng)^2)
    limit 1;
  end if;

  if v1 is null then
    select u.pcode, u.name_en into v1, n1
    from public.admin_units u
    where u.level = 1 and u.centroid_lat is not null
    order by ((u.centroid_lat - p_lat)^2 + (u.centroid_lng - p_lng)^2)
    limit 1;
  end if;

  return query select v1, n1, v2, n2, v3, n3;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: bilingual search
-- ---------------------------------------------------------------------------
create or replace function public.search_facilities(
  p_query text,
  p_limit integer default 25
) returns table (
  id uuid, osm_id text, name_en text, name_local text, type public.facility_type,
  operational_status public.operational_status, lat double precision, lng double precision,
  adm1_pcode text, adm2_pcode text, adm3_pcode text, rank real
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select f.id, f.osm_id, f.name_en, f.name_local, f.type, f.operational_status,
         f.lat, f.lng, f.adm1_pcode, f.adm2_pcode, f.adm3_pcode,
         greatest(
           extensions.similarity(f.name_en, coalesce(p_query, '')),
           extensions.similarity(coalesce(f.name_local, ''), coalesce(p_query, ''))
         ) as rank
  from public.facilities f
  where p_query is not null and length(trim(p_query)) >= 2
    and (
      f.name_en ilike '%' || trim(p_query) || '%'
      or coalesce(f.name_local, '') ilike '%' || trim(p_query) || '%'
    )
  order by rank desc, f.name_en
  limit least(greatest(p_limit, 1), 100);
$$;

-- ---------------------------------------------------------------------------
-- RPC: volunteers by skill + proximity (staff only, enforced by RLS on profiles)
-- ---------------------------------------------------------------------------
create or replace function public.find_volunteers(
  p_skill text,
  p_lat double precision,
  p_lng double precision,
  p_radius_m integer default 30000,
  p_limit integer default 50
) returns table (
  id uuid, full_name text, phone text, skills text[], distance_m double precision,
  last_seen_at timestamptz
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select p.id, p.full_name, p.phone, p.skills,
         case when p.last_lat is null or p.last_lng is null then null
              else ST_Distance(
                ST_SetSRID(ST_MakePoint(p.last_lng, p.last_lat), 4326)::geography,
                ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography
              ) end as distance_m,
         p.last_seen_at
  from public.profiles p
  where public.is_staff()
    and p.volunteer_available
    and (p_skill is null or p_skill = any (p.skills))
    and (
      p.last_lat is null or p.last_lng is null
      or ST_DWithin(
        ST_SetSRID(ST_MakePoint(p.last_lng, p.last_lat), 4326)::geography,
        ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography,
        least(greatest(p_radius_m, 100), 200000)
      )
    )
  order by distance_m nulls last
  limit least(greatest(p_limit, 1), 200);
$$;

-- ---------------------------------------------------------------------------
-- RPC: planner medical deserts (adm3 without a hospital/clinic within radius)
-- ---------------------------------------------------------------------------
create or replace function public.medical_deserts(
  p_radius_m integer default 10000,
  p_limit integer default 200
) returns table (
  adm3_pcode text, adm3_name text, adm2_pcode text,
  centroid_lat double precision, centroid_lng double precision,
  facility_count integer, nearest_facility_m double precision
)
language sql
stable
security definer
set search_path = public, extensions
as $$
  select u.pcode as adm3_pcode, u.name_en as adm3_name, u.parent_pcode,
         u.centroid_lat, u.centroid_lng,
         count(f.id)::integer as facility_count,
         min(ST_Distance(
           f.geom::geography,
           ST_SetSRID(ST_MakePoint(u.centroid_lng, u.centroid_lat), 4326)::geography
         )) as nearest_facility_m
  from public.admin_units u
  left join public.facilities f
    on f.type in ('hospital', 'clinic', 'health_post')
   and f.lat is not null
   and ST_DWithin(
     f.geom::geography,
     ST_SetSRID(ST_MakePoint(u.centroid_lng, u.centroid_lat), 4326)::geography,
     least(greatest(p_radius_m, 100), 100000)
   )
  where u.level = 3 and u.centroid_lat is not null and u.centroid_lng is not null
  group by u.pcode, u.name_en, u.parent_pcode, u.centroid_lat, u.centroid_lng
  having count(f.id) = 0
  order by u.name_en
  limit least(greatest(p_limit, 1), 1000);
$$;

-- ---------------------------------------------------------------------------
-- RPC: acknowledge / resolve SOS
-- ---------------------------------------------------------------------------
create or replace function public.acknowledge_sos(p_id uuid)
returns public.sos_beacons
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.sos_beacons;
begin
  if not public.is_staff() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  update public.sos_beacons
     set status = 'acknowledged',
         acknowledged_by = auth.uid(),
         acknowledged_at = coalesce(acknowledged_at, now())
   where id = p_id and status = 'active'
   returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.close_sos(p_id uuid, p_false_alarm boolean default false)
returns public.sos_beacons
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.sos_beacons;
begin
  if not public.is_staff() then
    raise exception 'not_authorised' using errcode = '42501';
  end if;
  update public.sos_beacons
     set status = case when p_false_alarm then 'false_alarm'::public.sos_status
                       else 'resolved'::public.sos_status end,
         resolved_at = now()
   where id = p_id and status in ('active', 'acknowledged')
   returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: dead-man escalation (pg_cron every minute or backend APScheduler)
-- stage 0 -> 15 (buddy alert) -> 30 (server-side beacon from last breadcrumbs)
-- ---------------------------------------------------------------------------
create or replace function public.deadman_escalate()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  t record;
  v_elapsed double precision;
  v_beacon uuid;
  v_created integer := 0;
  v_contact text;
  v_body text;
  v_note text;
begin
  for t in
    select d.*, p.full_name, p.emergency_contact, p.phone
    from public.deadman_timers d
    join public.profiles p on p.id = d.profile_id
    where d.armed
      and (d.paused_until is null or d.paused_until < now())
      and d.stage < 30
    for update of d skip locked
  loop
    v_elapsed := extract(epoch from (now() - t.last_reset_at)) / 60.0;

    if v_elapsed >= (t.interval_minutes + 2 * t.grace_minutes) and t.stage < 30 then
      if t.last_lat is not null and t.last_lng is not null then
        select b.id into v_beacon
        from public.sos_beacons b
        where b.profile_id = t.profile_id
          and b.status in ('active', 'acknowledged')
        limit 1;

        if v_beacon is null then
          insert into public.sos_beacons
            (profile_id, kind, source, status, message, lat, lng, supply_snapshot,
             breadcrumbs, last_known_at)
          values
            (t.profile_id, 'lost', 'deadman', 'active',
             'Dead-man timer expired without check-in. Beacon created from last known GPS.',
             t.last_lat, t.last_lng, t.supply_snapshot, t.breadcrumbs,
             t.last_reset_at)
          returning id into v_beacon;
          v_created := v_created + 1;
        end if;

        update public.deadman_timers
           set stage = 30, fired_beacon_id = v_beacon
         where profile_id = t.profile_id;

        insert into public.alert_outbox (profile_id, channel, recipient, body, dedupe_key)
        values (
          t.profile_id, 'sms', coalesce(t.emergency_contact, ''),
          format('SANJIVNI: %s missed a safety check-in at %s. Live SOS beacon raised. Last known location: %s, %s.',
                 coalesce(nullif(t.full_name, ''), 'A user'), to_char(now(), 'YYYY-MM-DD HH24:MI'),
                 round(t.last_lat::numeric, 5), round(t.last_lng::numeric, 5)),
          'deadman:' || t.profile_id || ':' || to_char(date_trunc('day', now()), 'YYYYMMDD') || ':30'
        ) on conflict (dedupe_key) do nothing;
      else
        -- No GPS on record: escalate the buddy alert only, keep timer at stage 15.
        update public.deadman_timers set stage = 15 where profile_id = t.profile_id;
      end if;

    elsif v_elapsed >= (t.interval_minutes + t.grace_minutes) and t.stage < 15 then
      v_contact := nullif(t.emergency_contact, '');
      v_note := format('SANJIVNI: %s has not checked in for %s minutes. Last known point recorded. Reply to check on them.',
                       coalesce(nullif(t.full_name, ''), 'A user'),
                       round(v_elapsed::numeric)::text);
      insert into public.alert_outbox (profile_id, channel, recipient, body, dedupe_key)
      values (
        t.profile_id, 'sms', coalesce(v_contact, ''),
        v_note,
        'deadman:' || t.profile_id || ':' || to_char(date_trunc('day', now()), 'YYYYMMDD') || ':15'
      ) on conflict (dedupe_key) do nothing;
      update public.deadman_timers set stage = 15 where profile_id = t.profile_id;
    end if;
  end loop;
  return v_created;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants (Supabase roles; local harness creates the same roles)
-- ---------------------------------------------------------------------------
grant usage on schema public to anon, authenticated, service_role;
grant usage on schema extensions to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on public.camp_pillar_board to authenticated;

grant execute on function
  public.nearby_facilities(double precision, double precision, integer, integer),
  public.nearby_camps(double precision, double precision, integer, integer),
  public.region_geojson(double precision, double precision, double precision, double precision, boolean),
  public.admin_context(double precision, double precision),
  public.search_facilities(text, integer),
  public.find_volunteers(text, double precision, double precision, integer, integer),
  public.medical_deserts(integer, integer),
  public.arm_deadman(integer, integer, double precision, double precision, jsonb),
  public.deadman_checkin(double precision, double precision, text, jsonb),
  public.disarm_deadman(),
  public.pause_deadman(text, integer),
  public.acknowledge_sos(uuid),
  public.close_sos(uuid, boolean)
to authenticated;

revoke execute on function public.upsert_region(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.upsert_region(jsonb, jsonb) to service_role;
revoke execute on function public.deadman_escalate() from public, anon, authenticated;
grant execute on function public.deadman_escalate() to service_role;

-- Realtime (Supabase only; guarded so plain Postgres also applies cleanly)
do $realtime$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    execute 'alter publication supabase_realtime add table public.sos_beacons';
    execute 'alter publication supabase_realtime add table public.camps';
    execute 'alter publication supabase_realtime add table public.camp_stock';
    execute 'alter publication supabase_realtime add table public.road_blocks';
    execute 'alter publication supabase_realtime add table public.deadman_timers';
  end if;
end
$realtime$;

alter table public.sos_beacons replica identity full;
alter table public.camps replica identity full;
alter table public.camp_stock replica identity full;
-- 002_rls_policies.sql
-- Row-level security: public read of facilities/camps for authenticated users,
-- writes locked to the coordinator's assigned pcode, SOS dispatch staff-only.

alter table public.admin_units       enable row level security;
alter table public.profiles          enable row level security;
alter table public.facilities        enable row level security;
alter table public.camps             enable row level security;
alter table public.camp_stock        enable row level security;
alter table public.sos_beacons       enable row level security;
alter table public.deadman_timers    enable row level security;
alter table public.alert_outbox      enable row level security;
alter table public.road_blocks       enable row level security;
alter table public.volunteer_shifts  enable row level security;
alter table public.facility_reports  enable row level security;

-- Self-service profile edits must not promote the account or move its area.
drop trigger if exists profiles_guard_privileges on public.profiles;
create trigger profiles_guard_privileges
  before update on public.profiles
  for each row execute function public.guard_profile_privileges();

-- ---------------------------------------------------------------------------
-- admin_units: every signed-in user reads; only service_role writes.
-- ---------------------------------------------------------------------------
create policy admin_units_read on public.admin_units
  for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create policy profiles_read_self_or_staff on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_staff());

create policy profiles_insert_self on public.profiles
  for insert to authenticated
  with check (id = auth.uid());

create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

create policy profiles_update_staff on public.profiles
  for update to authenticated
  using (public.is_staff())
  with check (public.is_staff());

-- ---------------------------------------------------------------------------
-- facilities: read for all; edit inside assigned adm1/adm2/adm3
-- ---------------------------------------------------------------------------
create policy facilities_read on public.facilities
  for select to authenticated using (true);

create policy facilities_insert_area on public.facilities
  for insert to authenticated
  with check (public.can_manage_area(adm1_pcode, adm2_pcode, adm3_pcode));

create policy facilities_update_area on public.facilities
  for update to authenticated
  using (public.can_manage_area(adm1_pcode, adm2_pcode, adm3_pcode))
  with check (public.can_manage_area(adm1_pcode, adm2_pcode, adm3_pcode));

create policy facilities_delete_area on public.facilities
  for delete to authenticated
  using (public.can_manage_area(adm1_pcode, adm2_pcode, adm3_pcode));

-- ---------------------------------------------------------------------------
-- camps
-- ---------------------------------------------------------------------------
create policy camps_read on public.camps
  for select to authenticated using (true);

create policy camps_insert_area on public.camps
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and public.can_manage_area(adm1_pcode, adm2_pcode, adm3_pcode)
  );

create policy camps_update_area on public.camps
  for update to authenticated
  using (public.can_manage_area(adm1_pcode, adm2_pcode, adm3_pcode))
  with check (public.can_manage_area(adm1_pcode, adm2_pcode, adm3_pcode));

create policy camps_delete_area on public.camps
  for delete to authenticated
  using (public.can_manage_area(adm1_pcode, adm2_pcode, adm3_pcode));

-- ---------------------------------------------------------------------------
-- camp_stock: readable for offline camp discovery; writable by camp admins
-- ---------------------------------------------------------------------------
create policy camp_stock_read on public.camp_stock
  for select to authenticated using (true);

create policy camp_stock_insert_area on public.camp_stock
  for insert to authenticated
  with check (exists (
    select 1 from public.camps c
    where c.id = camp_stock.camp_id
      and public.can_manage_area(c.adm1_pcode, c.adm2_pcode, c.adm3_pcode)
  ));

create policy camp_stock_update_area on public.camp_stock
  for update to authenticated
  using (exists (
    select 1 from public.camps c
    where c.id = camp_stock.camp_id
      and public.can_manage_area(c.adm1_pcode, c.adm2_pcode, c.adm3_pcode)
  ))
  with check (exists (
    select 1 from public.camps c
    where c.id = camp_stock.camp_id
      and public.can_manage_area(c.adm1_pcode, c.adm2_pcode, c.adm3_pcode)
  ));

create policy camp_stock_delete_area on public.camp_stock
  for delete to authenticated
  using (exists (
    select 1 from public.camps c
    where c.id = camp_stock.camp_id
      and public.can_manage_area(c.adm1_pcode, c.adm2_pcode, c.adm3_pcode)
  ));

-- ---------------------------------------------------------------------------
-- sos_beacons: owner + dispatch staff; deadman source is server-only
-- ---------------------------------------------------------------------------
create policy sos_read_own_or_staff on public.sos_beacons
  for select to authenticated
  using (profile_id = auth.uid() or public.is_staff());

create policy sos_insert_own on public.sos_beacons
  for insert to authenticated
  with check (
    profile_id = auth.uid()
    and source in ('manual', 'volunteer')
    and status = 'active'
  );

create policy sos_update_own on public.sos_beacons
  for update to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

create policy sos_update_staff on public.sos_beacons
  for update to authenticated
  using (public.is_staff())
  with check (public.is_staff());

-- ---------------------------------------------------------------------------
-- deadman_timers: strictly personal
-- ---------------------------------------------------------------------------
create policy deadman_read_own on public.deadman_timers
  for select to authenticated using (profile_id = auth.uid());

create policy deadman_insert_own on public.deadman_timers
  for insert to authenticated with check (profile_id = auth.uid());

create policy deadman_update_own on public.deadman_timers
  for update to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

-- ---------------------------------------------------------------------------
-- alert_outbox: staff read; delivery is service_role
-- ---------------------------------------------------------------------------
create policy alert_outbox_read_staff on public.alert_outbox
  for select to authenticated using (public.is_staff());

-- ---------------------------------------------------------------------------
-- road_blocks: community reports, staff moderation
-- ---------------------------------------------------------------------------
create policy road_blocks_read on public.road_blocks
  for select to authenticated using (true);

create policy road_blocks_insert on public.road_blocks
  for insert to authenticated
  with check (created_by = auth.uid() and active);

create policy road_blocks_update_own_or_staff on public.road_blocks
  for update to authenticated
  using (created_by = auth.uid() or public.is_staff())
  with check (created_by = auth.uid() or public.is_staff());

create policy road_blocks_delete_staff on public.road_blocks
  for delete to authenticated using (public.is_staff());

-- ---------------------------------------------------------------------------
-- volunteer_shifts: staff run QR check-in; volunteer can read own shifts
-- ---------------------------------------------------------------------------
create policy shifts_read_own_or_staff on public.volunteer_shifts
  for select to authenticated
  using (volunteer_id = auth.uid() or public.is_staff());

create policy shifts_insert_staff on public.volunteer_shifts
  for insert to authenticated
  with check (public.is_staff() and verified_by = auth.uid());

create policy shifts_update_staff on public.volunteer_shifts
  for update to authenticated
  using (public.is_staff())
  with check (public.is_staff());

-- ---------------------------------------------------------------------------
-- facility_reports: anyone signed in reports, staff moderates
-- ---------------------------------------------------------------------------
create policy facility_reports_read on public.facility_reports
  for select to authenticated
  using (reported_by = auth.uid() or public.is_staff());

create policy facility_reports_insert on public.facility_reports
  for insert to authenticated
  with check (reported_by = auth.uid());

create policy facility_reports_delete_staff on public.facility_reports
  for delete to authenticated using (public.is_staff());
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
-- Extra community infrastructure types discovered by region sync.
-- Apply after 001-003 (existing projects); 001 already contains them for fresh installs.

alter type public.facility_type add value if not exists 'police_station';
alter type public.facility_type add value if not exists 'bus_station';
alter type public.facility_type add value if not exists 'train_station';
alter type public.facility_type add value if not exists 'fire_station';

create or replace function public.upsert_region(
  p_admin_units jsonb,
  p_facilities jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_admin integer := 0;
  v_facilities integer := 0;
begin
  for r in
    select * from jsonb_to_recordset(coalesce(p_admin_units, '[]'::jsonb)) as x(
      pcode text, level smallint, name_en text, name_local text, parent_pcode text,
      centroid_lat double precision, centroid_lng double precision
    )
    order by level
  loop
    insert into public.admin_units as a
      (pcode, level, name_en, name_local, parent_pcode, centroid_lat, centroid_lng, source)
    values (r.pcode, r.level, r.name_en, r.name_local, r.parent_pcode, r.centroid_lat, r.centroid_lng, 'osm')
    on conflict (pcode) do update set
      level = excluded.level,
      name_en = excluded.name_en,
      name_local = coalesce(excluded.name_local, a.name_local),
      parent_pcode = coalesce(excluded.parent_pcode, a.parent_pcode),
      centroid_lat = coalesce(excluded.centroid_lat, a.centroid_lat),
      centroid_lng = coalesce(excluded.centroid_lng, a.centroid_lng),
      updated_at = now();
    v_admin := v_admin + 1;
  end loop;

  insert into public.facilities as f
    (osm_id, name_en, name_local, type, lat, lng, phone, address,
     beds_total, beds_available, adm1_pcode, adm2_pcode, adm3_pcode, source)
  select
    x.osm_id,
    x.name_en,
    x.name_local,
    (case
       when x.type in ('hospital','clinic','doctors','pharmacy','health_post','assembly_point','shelter',
                       'police_station','bus_station','train_station','fire_station')
         then x.type::public.facility_type
       else 'clinic'::public.facility_type
     end),
    x.lat, x.lng, x.phone, x.address,
    x.beds_total, x.beds_available, x.adm1_pcode, x.adm2_pcode, x.adm3_pcode,
    'osm'
  from jsonb_to_recordset(coalesce(p_facilities, '[]'::jsonb)) as x(
    osm_id text, name_en text, name_local text, type text,
    lat double precision, lng double precision, phone text, address text,
    beds_total integer, beds_available integer,
    adm1_pcode text, adm2_pcode text, adm3_pcode text
  )
  where x.lat between -90 and 90
    and x.lng between -180 and 180
    and x.name_en is not null
    and x.osm_id is not null
  on conflict (osm_id) do update set
    name_en = excluded.name_en,
    name_local = coalesce(excluded.name_local, f.name_local),
    type = excluded.type,
    lat = excluded.lat,
    lng = excluded.lng,
    phone = coalesce(excluded.phone, f.phone),
    address = coalesce(excluded.address, f.address),
    beds_total = coalesce(excluded.beds_total, f.beds_total),
    beds_available = coalesce(excluded.beds_available, f.beds_available),
    adm1_pcode = coalesce(excluded.adm1_pcode, f.adm1_pcode),
    adm2_pcode = coalesce(excluded.adm2_pcode, f.adm2_pcode),
    adm3_pcode = coalesce(excluded.adm3_pcode, f.adm3_pcode),
    updated_at = now();

  get diagnostics v_facilities = row_count;
  return jsonb_build_object('admin_units', v_admin, 'facilities', v_facilities);
end;
$$;

revoke execute on function public.upsert_region(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.upsert_region(jsonb, jsonb) to service_role;
notify pgrst, 'reload schema';

-- 005_sos_push_notifications.sql
-- Staff push tokens and SOS insert -> Expo Push via pg_net.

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

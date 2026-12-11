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

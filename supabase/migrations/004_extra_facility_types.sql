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

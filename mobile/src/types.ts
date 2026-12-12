export type UserRole = "civilian" | "rescuer" | "camp_admin" | "planner";
export type FacilityType =
  | "hospital"
  | "clinic"
  | "doctors"
  | "pharmacy"
  | "health_post"
  | "assembly_point"
  | "shelter"
  | "police_station"
  | "bus_station"
  | "train_station"
  | "fire_station";
export type OperationalStatus = "open" | "closed" | "unknown";
export type Pillar = "food" | "water" | "medicine" | "blankets" | "volunteers";
export type PillarStatus = "critical" | "low" | "stable";
export type CampKind = "relief" | "medical" | "temporary" | "basecamp";
export type CampStatus = "active" | "paused" | "closed";
export type SosKind = "medical" | "trapped" | "lost" | "supply" | "other";
export type SosStatus = "active" | "acknowledged" | "resolved" | "false_alarm";
export type SosSource = "manual" | "deadman" | "volunteer";
export type RoadKind = "road_block" | "landslide" | "flood" | "bridge_out";
export type Skill =
  | "first_aid"
  | "driving"
  | "cooking"
  | "local_guide"
  | "translation"
  | "medical"
  | "logistics";
export type ThemeMode = "light" | "dark" | "system";

export interface Profile {
  id: string;
  role: UserRole;
  full_name: string;
  phone: string | null;
  emergency_contact: string | null;
  skills: Skill[];
  volunteer_available: boolean;
  assigned_pcode: string | null;
  preferred_language: "en" | "hi";
  theme_preference: ThemeMode;
  demo_mode: boolean;
  demo_lat: number | null;
  demo_lng: number | null;
  last_lat: number | null;
  last_lng: number | null;
  last_seen_at: string | null;
}

export interface AdminUnit {
  pcode: string;
  level: 1 | 2 | 3;
  name_en: string;
  name_local: string | null;
  parent_pcode: string | null;
  centroid_lat: number | null;
  centroid_lng: number | null;
}

export interface AdminContext {
  adm1_pcode: string | null;
  adm1_name: string | null;
  adm2_pcode: string | null;
  adm2_name: string | null;
  adm3_pcode: string | null;
  adm3_name: string | null;
}

export interface Facility {
  id: string;
  osm_id: string | null;
  name_en: string;
  name_local: string | null;
  type: FacilityType;
  operational_status: OperationalStatus;
  lat: number;
  lng: number;
  phone: string | null;
  address: string | null;
  beds_total: number | null;
  beds_available: number | null;
  is_camp_mode: boolean;
  adm1_pcode: string | null;
  adm2_pcode: string | null;
  adm3_pcode: string | null;
  distance_m?: number;
  layer?: "facility";
}

export interface PillarRow {
  pillar: Pillar;
  quantity: number;
  unit: string;
  hours_left: number | null;
  status: PillarStatus;
  available_volunteers: number;
  required_volunteers: number;
  per_person_daily?: number | null;
}

export interface Camp {
  id: string;
  facility_id: string | null;
  name: string;
  kind: CampKind;
  status: CampStatus;
  lat: number;
  lng: number;
  capacity: number | null;
  sheltered_count: number;
  contact_phone: string | null;
  notes: string | null;
  adm1_pcode: string | null;
  adm2_pcode: string | null;
  adm3_pcode: string | null;
  distance_m?: number;
  board?: Partial<Record<Pillar, PillarBoardEntry>>;
  layer?: "camp";
}

export interface PillarBoardEntry {
  quantity: number;
  unit: string;
  hours_left: number | null;
  status: PillarStatus;
  available_volunteers?: number;
  required_volunteers?: number;
}

export interface SosBeacon {
  id: string;
  profile_id: string;
  kind: SosKind;
  source: SosSource;
  status: SosStatus;
  message: string | null;
  lat: number | null;
  lng: number | null;
  battery_level: number | null;
  supply_snapshot: Record<string, unknown>;
  breadcrumbs: Array<{ lat: number; lng: number; ts: string }>;
  last_known_at: string | null;
  created_at: string;
  acknowledged_at: string | null;
  profiles?: { full_name: string; phone: string | null; emergency_contact: string | null } | null;
  distance_m?: number;
}

export interface RoadBlock {
  id: string;
  kind: RoadKind;
  description: string;
  lat: number;
  lng: number;
  radius_m: number;
  severity: number;
  active: boolean;
  created_at: string;
}

export interface GeoFeature<L = "facility" | "camp"> {
  type: "Feature";
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: L extends "facility" ? Facility & { layer?: "facility" } : Camp & { layer?: "camp" };
}

export interface GeoCollection {
  type: "FeatureCollection";
  features: GeoFeature[];
}

export interface RegionMeta {
  cache_hit: boolean;
  source: "postgis" | "overpass";
  radius_m: number;
  bounding_box: { min_lat: number; min_lng: number; max_lat: number; max_lng: number };
  admin: AdminContext;
  facility_count: number;
  camp_count: number;
  fetched_at: string;
}

export interface RegionSyncResponse {
  geojson: GeoCollection;
  meta: RegionMeta;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export interface DeadmanTimer {
  profile_id: string;
  armed: boolean;
  interval_minutes: number;
  grace_minutes: number;
  last_reset_at: string;
  last_reset_source: string;
  paused_until: string | null;
  paused_reason: string | null;
  last_lat: number | null;
  last_lng: number | null;
  breadcrumbs: Array<{ lat: number; lng: number; ts: string; source?: string }>;
  supply_snapshot: Record<string, unknown>;
  stage: 0 | 15 | 30 | 99;
  fired_beacon_id: string | null;
}

export interface SupplySnapshot {
  water_l: number;
  food_days: number;
  medicine_doses: number;
  battery_pct: number;
  battery_drain_pct_per_hour: number;
  warm_gear: boolean;
  people: number;
  recorded_at: string;
}

export interface VolunteerMatch {
  id: string;
  full_name: string;
  phone: string | null;
  skills: Skill[];
  distance_m: number | null;
  last_seen_at: string | null;
}

export interface MedicalDesert {
  adm3_pcode: string;
  adm3_name: string;
  adm2_pcode: string | null;
  centroid_lat: number;
  centroid_lng: number;
  facility_count: number;
  nearest_facility_m: number | null;
}

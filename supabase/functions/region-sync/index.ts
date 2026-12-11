// Supabase Edge Function: /region-sync
// Alternative to the FastAPI side-car (Option B): Overpass -> PostGIS -> GeoJSON.
// Deploy: supabase functions deploy region-sync --no-verify-jwt
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (provided by Supabase)

const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const OVERPASS_URLS = [
  Deno.env.get("OVERPASS_URL") ?? "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const NOMINATIM_URL = Deno.env.get("NOMINATIM_URL") ?? "https://nominatim.openstreetmap.org";
const USER_AGENT = "Sanjivni/1.0 (+https://github.com/asliAdarsh/Sanjivni)";
const DEFAULT_RADIUS = 25_000;
const MIN_INTERVAL_MS = 1_250;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

interface Facility {
  osm_id: string;
  name_en: string;
  name_local: string | null;
  type: string;
  lat: number;
  lng: number;
  phone: string | null;
  address: string | null;
  beds_total: number | null;
  beds_available: number | null;
  adm1_pcode: string | null;
  adm2_pcode: string | null;
  adm3_pcode: string | null;
}

interface AdminUnit {
  pcode: string;
  level: number;
  name_en: string;
  name_local: string | null;
  parent_pcode: string | null;
  centroid_lat: number;
  centroid_lng: number;
}

interface AdminContext {
  adm1_pcode: string | null;
  adm1_name: string | null;
  adm2_pcode: string | null;
  adm2_name: string | null;
  adm3_pcode: string | null;
  adm3_name: string | null;
}

const TYPE_MAP: Record<string, string> = {
  "amenity:hospital": "hospital",
  "amenity:clinic": "clinic",
  "amenity:doctors": "doctors",
  "amenity:pharmacy": "pharmacy",
  "amenity:shelter": "shelter",
  "amenity:police": "police_station",
  "amenity:bus_station": "bus_station",
  "amenity:fire_station": "fire_station",
  "railway:station": "train_station",
  "healthcare:hospital": "hospital",
  "healthcare:clinic": "clinic",
  "healthcare:health_post": "health_post",
  "healthcare:doctor": "doctors",
  "healthcare:pharmacy": "pharmacy",
  "emergency:assembly_point": "assembly_point",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function rpc<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`${name} failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  }
  return (await response.json()) as T;
}

function boundingBox(lat: number, lng: number, radius: number) {
  const dLat = radius / 110_540;
  const dLng = radius / (111_320 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
  return {
    min_lat: Math.max(-90, lat - dLat),
    min_lng: Math.max(-180, lng - dLng),
    max_lat: Math.min(90, lat + dLat),
    max_lng: Math.min(180, lng + dLng),
  };
}

function haversine(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const p1 = (aLat * Math.PI) / 180;
  const p2 = (bLat * Math.PI) / 180;
  const dp = p2 - p1;
  const dl = ((bLng - aLng) * Math.PI) / 180;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function typeOf(tags: Record<string, unknown>): string | null {
  for (const key of ["emergency", "healthcare", "amenity", "railway"]) {
    const value = text(tags[key]);
    if (value && TYPE_MAP[`${key}:${value}`]) return TYPE_MAP[`${key}:${value}`];
  }
  return null;
}

function pointOf(element: Record<string, unknown>): { lat: number; lng: number } | null {
  let lat: unknown;
  let lng: unknown;
  if (element.type === "node") {
    lat = element.lat;
    lng = element.lon;
  } else {
    const center = (element.center ?? {}) as Record<string, unknown>;
    lat = center.lat;
    lng = center.lon;
    if (lat === undefined || lng === undefined) {
      const bounds = (element.bounds ?? {}) as Record<string, unknown>;
      if (bounds.minlat !== undefined) {
        lat = (Number(bounds.minlat) + Number(bounds.maxlat)) / 2;
        lng = (Number(bounds.minlon) + Number(bounds.maxlon)) / 2;
      }
    }
  }
  const latN = Number(lat);
  const lngN = Number(lng);
  if (!Number.isFinite(latN) || !Number.isFinite(lngN)) return null;
  if (latN < -90 || latN > 90 || lngN < -180 || lngN > 180) return null;
  return { lat: latN, lng: lngN };
}

function intOf(value: unknown): number | null {
  const match = String(value ?? "").match(/\d+/);
  return match ? Number(match[0]) : null;
}

function normalize(elements: Array<Record<string, unknown>>, lat: number, lng: number): Facility[] {
  const seen = new Set<string>();
  const out: Array<{ distance: number; facility: Facility }> = [];

  for (const element of elements) {
    const tags = (element.tags ?? {}) as Record<string, unknown>;
    const type = typeOf(tags);
    if (!type) continue;
    const point = pointOf(element);
    if (!point) continue;
    const osmId = `${String(element.type ?? "node")}/${String(element.id)}`;
    if (seen.has(osmId)) continue;

    const rawName = text(tags["name"]);
    const nameEn = text(tags["name:en"]) ?? rawName;
    if (!nameEn) continue;
    const localCandidate = text(tags["name:hi"]) ?? text(tags["name:ne"]) ??
      (rawName && /[\u0900-\u097F]/.test(rawName) ? rawName : null);

    const addressParts = [tags["addr:street"], tags["addr:suburb"], tags["addr:city"], tags["addr:district"]]
      .map(text)
      .filter((value): value is string => Boolean(value));

    out.push({
      distance: haversine(lat, lng, point.lat, point.lng),
      facility: {
        osm_id: osmId,
        name_en: nameEn,
        name_local: localCandidate === nameEn ? null : localCandidate,
        type,
        lat: point.lat,
        lng: point.lng,
        phone: (text(tags.phone) ?? text(tags["contact:phone"]))?.replace(/[^\d+]/g, "") ?? null,
        address: text(tags["addr:full"]) ?? (addressParts.length ? addressParts.join(", ") : null),
        beds_total: intOf(tags.beds) ?? intOf(tags.capacity),
        beds_available: null,
        adm1_pcode: null,
        adm2_pcode: null,
        adm3_pcode: null,
      },
    });
    seen.add(osmId);
  }
  out.sort((a, b) => a.distance - b.distance);
  return out.slice(0, 1200).map((item) => item.facility);
}

function overpassQuery(box: ReturnType<typeof boundingBox>): string {
  const bbox = `${box.min_lat},${box.min_lng},${box.max_lat},${box.max_lng}`;
  return `[out:json][timeout:25];(` +
    `nwr["amenity"~"^(hospital|clinic|doctors|pharmacy|shelter|police|bus_station|fire_station)$"](${bbox});` +
    `nwr["healthcare"~"^(hospital|clinic|health_post|doctor|pharmacy)$"](${bbox});` +
    `nwr["emergency"="assembly_point"](${bbox});` +
    `nwr["railway"="station"](${bbox});` +
    `);out center tags;`;
}

async function fetchFacilities(box: ReturnType<typeof boundingBox>, lat: number, lng: number): Promise<Facility[]> {
  const query = overpassQuery(box);
  let lastError: unknown = null;
  for (const url of [...new Set(OVERPASS_URLS)]) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": USER_AGENT,
        },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(35_000),
      });
      if ([429, 502, 503, 504].includes(response.status)) {
        lastError = new Error(`Overpass ${response.status}`);
        continue;
      }
      if (!response.ok) throw new Error(`Overpass ${response.status}`);
      const payload = (await response.json()) as {
        elements?: Array<Record<string, unknown>>;
        error?: string;
      };
      if (payload.error) {
        lastError = new Error(payload.error);
        continue;
      }
      if (!payload.elements?.length) {
        lastError = new Error("Overpass mirror returned no elements");
        continue;
      }
      return normalize(payload.elements, lat, lng);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Overpass unavailable");
}

async function nominatim(path: string, params: Record<string, string>): Promise<unknown> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch(`${NOMINATIM_URL.replace(/\/+$/, "")}/${path}?${new URLSearchParams(params)}`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(25_000),
    });
    if ([429, 500, 502, 503, 504].includes(response.status) && attempt < 2) {
      await sleep(2_000 + attempt * 2_000);
      continue;
    }
    if (!response.ok) {
      lastError = new Error(`Nominatim ${response.status}`);
      break;
    }
    return await response.json();
  }
  throw lastError instanceof Error ? lastError : new Error("Nominatim unavailable");
}

function identity(payload: Record<string, unknown> | null): string | null {
  if (!payload) return null;
  const osmType = text(payload.osm_type);
  const osmId = payload.osm_id;
  if (osmType && osmId !== undefined && osmId !== null) {
    return `osm:${osmType[0].toUpperCase()}${String(osmId)}`;
  }
  return null;
}

function localName(payload: Record<string, unknown> | null): string | null {
  if (!payload) return null;
  const namedetails = (payload.namedetails ?? {}) as Record<string, unknown>;
  return text(namedetails["name:hi"]) ?? text(namedetails["name:ne"]);
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unknown";
}

async function resolveHierarchy(lat: number, lng: number): Promise<{ units: AdminUnit[]; context: AdminContext }> {
  const reverse = (await nominatim("reverse", {
    format: "jsonv2",
    lat: String(lat),
    lon: String(lng),
    zoom: "10",
    addressdetails: "1",
    namedetails: "1",
    "accept-language": "en",
  })) as Record<string, unknown>;

  const address = (reverse.address ?? {}) as Record<string, unknown>;
  const country = text(address.country) ?? "";
  const state = text(address.state) ?? text(address.region) ?? text(address.province);
  const district = text(address.state_district) ?? text(address.county) ?? text(address.district);
  const municipality = text(address.municipality) ?? text(address.city) ?? text(address.town) ??
    text(address.village) ?? text(address.city_district) ?? text(reverse.name);

  const definitions: Array<{
    level: number;
    query: string | null;
    accepted: string[];
    fallbackName: string | null;
  }> = [
    {
      level: 1,
      query: state ? [state, country].filter(Boolean).join(", ") : null,
      accepted: ["state", "province", "region"],
      fallbackName: state,
    },
    {
      level: 2,
      query: district ? [`${district} district`, state, country].filter(Boolean).join(", ") : null,
      accepted: ["state_district", "county", "district"],
      fallbackName: district,
    },
    {
      level: 3,
      query: municipality ? [municipality, district, state, country].filter(Boolean).join(", ") : null,
      accepted: ["municipality", "city", "town", "village", "city_district"],
      fallbackName: municipality,
    },
  ];

  const units: AdminUnit[] = [];
  const context: AdminContext = {
    adm1_pcode: null, adm1_name: null,
    adm2_pcode: null, adm2_name: null,
    adm3_pcode: null, adm3_name: null,
  };
  let parent: string | null = null;

  for (let index = 0; index < definitions.length; index++) {
    const definition = definitions[index];
    let payload: Record<string, unknown> | null = null;
    if (definition.query) {
      if (index > 0) await sleep(MIN_INTERVAL_MS);
      try {
        const results = (await nominatim("search", {
          format: "jsonv2",
          q: definition.query,
          limit: "5",
          addressdetails: "1",
          namedetails: "1",
          "accept-language": "en",
        })) as Array<Record<string, unknown>>;
        payload = results.find((item) => definition.accepted.includes(String(item.addresstype))) ??
          results[0] ?? null;
      } catch {
        payload = null;
      }
    }

    const fallbackName = definition.fallbackName ?? `Area L${definition.level}`;
    const name = (payload ? text(payload.name) : null) ?? fallbackName;
    let pcode = identity(payload) ?? `admin:${slug(name)}:l${definition.level}`;
    if (units.some((unit) => unit.pcode === pcode)) pcode = `${pcode}:l${definition.level}`;

    units.push({
      pcode,
      level: definition.level,
      name_en: name,
      name_local: localName(payload),
      parent_pcode: parent,
      centroid_lat: lat,
      centroid_lng: lng,
    });
    parent = pcode;

    if (definition.level === 1) {
      context.adm1_pcode = pcode;
      context.adm1_name = name;
    } else if (definition.level === 2) {
      context.adm2_pcode = pcode;
      context.adm2_name = name;
    } else {
      context.adm3_pcode = pcode;
      context.adm3_name = name;
    }
  }

  return { units, context };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (request.method !== "POST") return json({ detail: "method not allowed" }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ detail: "missing Supabase service credentials" }, 503);

  try {
    const body = (await request.json()) as {
      lat?: number;
      lng?: number;
      radius_m?: number;
      force?: boolean;
    };
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return json({ detail: "lat/lng out of range" }, 400);
    }
    const radius = Math.min(Math.max(Number(body.radius_m) || DEFAULT_RADIUS, 100), 100_000);
    const box = boundingBox(lat, lng, radius);

    const existing = await rpc<{ type: string; features: unknown[] }>("region_geojson", {
      p_min_lat: box.min_lat,
      p_min_lng: box.min_lng,
      p_max_lat: box.max_lat,
      p_max_lng: box.max_lng,
      p_include_camps: true,
    });
    const existingFeatures = existing?.features ?? [];
    const cached = existingFeatures.length > 0;
    const adminRows = await rpc<Array<Record<string, unknown>>>("admin_context", { p_lat: lat, p_lng: lng });
    const row = adminRows?.[0] ?? {};
    let admin: AdminContext = {
      adm1_pcode: text(row.adm1_pcode),
      adm1_name: text(row.adm1_name),
      adm2_pcode: text(row.adm2_pcode),
      adm2_name: text(row.adm2_name),
      adm3_pcode: text(row.adm3_pcode),
      adm3_name: text(row.adm3_name),
    };

    const meta = (cacheHit: boolean, source: "postgis" | "overpass", upserted?: unknown) => ({
      cache_hit: cacheHit,
      source,
      radius_m: radius,
      bounding_box: box,
      admin,
      facility_count: existingFeatures.filter((feature) => {
        const props = (feature as { properties?: { layer?: string } }).properties;
        return props?.layer !== "camp";
      }).length,
      camp_count: existingFeatures.filter((feature) => {
        const props = (feature as { properties?: { layer?: string } }).properties;
        return props?.layer === "camp";
      }).length,
      upserted: upserted ?? null,
      fetched_at: new Date().toISOString(),
    });

    if (cached && !body.force) {
      return json({ geojson: existing, meta: meta(true, "postgis") });
    }

    let adminUnits: AdminUnit[] = [];
    if (!admin.adm1_pcode || !admin.adm2_pcode || !admin.adm3_pcode) {
      try {
        const resolved = await resolveHierarchy(lat, lng);
        adminUnits = resolved.units;
        admin = resolved.context;
      } catch {
        // Keep partial DB context; facilities still sync for the point.
      }
    }

    let facilities: Facility[];
    try {
      facilities = await fetchFacilities(box, lat, lng);
    } catch {
      if (cached) return json({ geojson: existing, meta: meta(true, "postgis") });
      return json({ detail: "open data sources unavailable" }, 502);
    }

    for (const facility of facilities) {
      facility.adm1_pcode = admin.adm1_pcode;
      facility.adm2_pcode = admin.adm2_pcode;
      facility.adm3_pcode = admin.adm3_pcode;
    }

    const upserted = await rpc<Record<string, unknown>>("upsert_region", {
      p_admin_units: adminUnits,
      p_facilities: facilities,
    });

    const geojson = await rpc<{ type: string; features: unknown[] }>("region_geojson", {
      p_min_lat: box.min_lat,
      p_min_lng: box.min_lng,
      p_max_lat: box.max_lat,
      p_max_lng: box.max_lng,
      p_include_camps: true,
    });
    const features = geojson?.features ?? [];
    const facilityCount = features.filter((feature) => {
      const props = (feature as { properties?: { layer?: string } }).properties;
      return props?.layer !== "camp";
    }).length;
    const campCount = features.length - facilityCount;

    return json({
      geojson,
      meta: {
        ...meta(false, "overpass", upserted),
        facility_count: facilityCount,
        camp_count: campCount,
      },
    });
  } catch (error) {
    return json({ detail: error instanceof Error ? error.message : "region sync failed" }, 500);
  }
});

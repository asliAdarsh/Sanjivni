import { cacheRegion } from "./database";
import { boundingBox } from "./geo";
import type { Facility, GeoCollection, RegionSyncResponse } from "../types";

interface OsmElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  bounds?: { minlat?: number; minlon?: number; maxlat?: number; maxlon?: number };
  tags?: Record<string, unknown>;
}

const USER_AGENT = "Sanjivni/1.0 (+https://github.com/asliAdarsh/Sanjivni)";

const MIRRORS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

const TYPE_MAP: Record<string, Facility["type"]> = {
  "amenity:hospital": "hospital",
  "amenity:clinic": "clinic",
  "amenity:doctors": "doctors",
  "amenity:pharmacy": "pharmacy",
  "amenity:shelter": "shelter",
  "healthcare:hospital": "hospital",
  "healthcare:clinic": "clinic",
  "healthcare:health_post": "health_post",
  "healthcare:doctor": "doctors",
  "healthcare:pharmacy": "pharmacy",
  "emergency:assembly_point": "assembly_point",
  "amenity:police": "police_station",
  "amenity:bus_station": "bus_station",
  "amenity:fire_station": "fire_station",
  "railway:station": "train_station",
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function typeOf(tags: Record<string, unknown>): Facility["type"] | null {
  for (const key of ["emergency", "healthcare", "amenity", "railway"]) {
    const value = text(tags[key]);
    if (value && TYPE_MAP[`${key}:${value}`]) return TYPE_MAP[`${key}:${value}`];
  }
  return null;
}

function centerOf(element: OsmElement): { lat: number; lng: number } | null {
  let lat = element.type === "node" ? element.lat : element.center?.lat;
  let lng = element.type === "node" ? element.lon : element.center?.lon;
  if ((lat === undefined || lng === undefined) && element.bounds) {
    const { minlat, minlon, maxlat, maxlon } = element.bounds;
    if (minlat !== undefined && minlon !== undefined && maxlat !== undefined && maxlon !== undefined) {
      lat = (minlat + maxlat) / 2;
      lng = (minlon + maxlon) / 2;
    }
  }
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function toFacility(element: OsmElement): Facility | null {
  const tags = element.tags ?? {};
  const type = typeOf(tags);
  const point = centerOf(element);
  if (!type || !point || element.id === undefined) return null;

  const rawName = text(tags.name);
  const nameEn = text(tags["name:en"]) ?? rawName;
  if (!nameEn) return null;

  const local =
    text(tags["name:hi"]) ??
    text(tags["name:ne"]) ??
    (rawName && /[\u0900-\u097F]/.test(rawName) ? rawName : null);
  const bedsRaw = text(tags.beds) ?? text(tags.capacity);
  const beds = bedsRaw ? Number(bedsRaw.match(/\d+/)?.[0] ?? NaN) : null;
  const joinedAddress = [tags["addr:street"], tags["addr:suburb"], tags["addr:city"]]
    .map(text)
    .filter((part): part is string => Boolean(part))
    .join(", ");
  const address = text(tags["addr:full"]) ?? (joinedAddress || null);

  return {
    id: `osm:${element.type ?? "node"}/${element.id}`,
    osm_id: `${element.type ?? "node"}/${element.id}`,
    name_en: nameEn,
    name_local: local === nameEn ? null : local,
    type,
    operational_status: "unknown",
    lat: point.lat,
    lng: point.lng,
    phone: text(tags.phone)?.replace(/[^\d+]/g, "") ?? null,
    address,
    beds_total: Number.isFinite(beds) ? beds : null,
    beds_available: null,
    is_camp_mode: false,
    adm1_pcode: null,
    adm2_pcode: null,
    adm3_pcode: null,
  };
}

async function queryOverpass(query: string): Promise<OsmElement[]> {
  for (const url of MIRRORS) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": USER_AGENT,
            Accept: "application/json",
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }
      if (!response.ok) continue;
      const payload = (await response.json()) as { elements?: OsmElement[]; error?: string };
      if (payload.error) continue;
      if (Array.isArray(payload.elements) && payload.elements.length > 0) {
        return payload.elements;
      }
    } catch {
      // Try the next public mirror.
    }
  }
  return [];
}

/**
 * Last-resort direct Overpass fetch so facilities still appear when the
 * FastAPI/Edge sync and PostGIS cache are unavailable.
 */
export async function fetchOsmRegion(
  lat: number,
  lng: number,
  radiusM = 12_000,
): Promise<RegionSyncResponse | null> {
  const box = boundingBox(lat, lng, radiusM);
  const bbox = `${box.minLat},${box.minLng},${box.maxLat},${box.maxLng}`;
  const query =
    `[out:json][timeout:25];(` +
    `nwr["amenity"~"^(hospital|clinic|doctors|pharmacy|shelter|police|bus_station|fire_station)$"](${bbox});` +
    `nwr["healthcare"~"^(hospital|clinic|health_post|doctor|pharmacy)$"](${bbox});` +
    `nwr["emergency"="assembly_point"](${bbox});nwr["railway"="station"](${bbox});` +
    `);out center tags;`;

  const elements = await queryOverpass(query);
  if (elements.length === 0) return null;

  const seen = new Set<string>();
  const facilities: Facility[] = [];
  for (const element of elements) {
    const facility = toFacility(element);
    if (!facility || seen.has(facility.id)) continue;
    seen.add(facility.id);
    facilities.push(facility);
  }
  if (facilities.length === 0) return null;

  const collection: GeoCollection = {
    type: "FeatureCollection",
    features: facilities.map((facility) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [facility.lng, facility.lat] },
      properties: { ...facility, layer: "facility" },
    })),
  };
  cacheRegion(collection, []);

  return {
    geojson: collection,
    meta: {
      cache_hit: false,
      source: "overpass",
      radius_m: radiusM,
      bounding_box: {
        min_lat: box.minLat,
        min_lng: box.minLng,
        max_lat: box.maxLat,
        max_lng: box.maxLng,
      },
      admin: {
        adm1_pcode: null,
        adm1_name: null,
        adm2_pcode: null,
        adm2_name: null,
        adm3_pcode: null,
        adm3_name: null,
      },
      facility_count: facilities.length,
      camp_count: 0,
      fetched_at: new Date().toISOString(),
    },
  };
}

import { getCachedRoute, saveCachedRoute } from "./database";
import { bearingDegrees, haversineM } from "./geo";
import type { LatLng } from "../types";

export interface RouteResult {
  coordinates: Array<[number, number]>;
  distance_m: number;
  duration_s: number;
  mode: "road" | "direct";
  cached: boolean;
  bearing?: number;
}

interface OsrmRoute {
  distance: number;
  duration: number;
  geometry: { type: "LineString"; coordinates: Array<[number, number]> };
}

interface OsrmResponse {
  code?: string;
  routes?: OsrmRoute[];
}

export type TravelProfile = "driving" | "walking";

/** ~100 m precision keeps cache hits stable while the user stands still. */
export function routeCacheId(from: LatLng, to: LatLng, profile: TravelProfile): string {
  return `${profile}:${from.lat.toFixed(3)}:${from.lng.toFixed(3)}:${to.lat.toFixed(3)}:${to.lng.toFixed(3)}`;
}

async function fetchOsrmRoute(
  from: LatLng,
  to: LatLng,
  profile: TravelProfile,
): Promise<RouteResult | null> {
  try {
    const url =
      `https://router.project-osrm.org/route/v1/${profile}/` +
      `${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}` +
      "?overview=full&geometries=geojson";
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    let response: Response;
    try {
      response = await fetch(url, { signal: controller.signal });
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok) return null;
    const payload = (await response.json()) as OsrmResponse;
    const route = payload.routes?.[0];
    if (payload.code !== "Ok" || !route?.geometry?.coordinates?.length) return null;

    saveCachedRoute({
      id: routeCacheId(from, to, profile),
      from_lat: from.lat,
      from_lng: from.lng,
      to_lat: to.lat,
      to_lng: to.lng,
      geojson: JSON.stringify(route.geometry),
      distance_m: route.distance,
      duration_s: route.duration,
      created_at: new Date().toISOString(),
    });

    return {
      coordinates: route.geometry.coordinates,
      distance_m: route.distance,
      duration_s: route.duration,
      mode: "road",
      cached: false,
    };
  } catch {
    return null;
  }
}

function cachedRoute(from: LatLng, to: LatLng, profile: TravelProfile): RouteResult | null {
  const cached = getCachedRoute(routeCacheId(from, to, profile));
  if (!cached) return null;
  try {
    const geometry = JSON.parse(cached.geojson) as { coordinates: Array<[number, number]> };
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2) return null;
    return {
      coordinates: geometry.coordinates,
      distance_m: cached.distance_m,
      duration_s: cached.duration_s,
      mode: "road",
      cached: true,
    };
  } catch {
    return null;
  }
}

/**
 * Online: OSRM + persist to expo-sqlite. Offline: cached OSRM route, else a
 * dashed direct bearing line with great-circle distance.
 */
export async function getRoute(
  from: LatLng,
  to: LatLng,
  online: boolean,
  profile: TravelProfile = "driving",
): Promise<RouteResult> {
  if (online) {
    const live = await fetchOsrmRoute(from, to, profile);
    if (live) return live;
  }

  const saved = cachedRoute(from, to, profile);
  if (saved) return saved;

  return {
    coordinates: [
      [from.lng, from.lat],
      [to.lng, to.lat],
    ],
    distance_m: haversineM(from, to),
    duration_s: 0,
    mode: "direct",
    cached: false,
    bearing: bearingDegrees(from, to),
  };
}

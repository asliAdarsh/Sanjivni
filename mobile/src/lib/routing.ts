import AsyncStorage from "@react-native-async-storage/async-storage";

import { getCachedRoute as getLegacyCachedRoute } from "./database";
import { bearingDegrees, haversineM } from "./geo";
import type { LatLng } from "../types";

export const CACHED_ROUTES_KEY = "@sanjivni/cached_routes";
export const PRECACHE_RADIUS_M = 5_000;
export const PRECACHE_LIMIT = 30;
export const PRECACHE_CONCURRENCY = 3;
const SNAP_RADIUS_M = 500;

export type TravelProfile = "driving" | "walking";

export interface RouteGeometry {
  type: "LineString";
  coordinates: Array<[number, number]>;
}

export interface CachedOsrmRoute {
  destination_id: string;
  geometry: RouteGeometry;
  distance: number;
  duration: number;
  origin: LatLng;
  destination: LatLng;
  cached_at: string;
  profile: TravelProfile;
  scope_radius_m?: number;
}

export interface RouteResult {
  coordinates: Array<[number, number]>;
  distance_m: number;
  duration_s: number;
  mode: "road" | "direct";
  cached: boolean;
  bearing?: number;
  snapped?: boolean;
  destination_id?: string;
}

export interface RouteDestination {
  id: string;
  lat: number;
  lng: number;
}

export interface GetRouteRequest {
  from: LatLng;
  to: LatLng;
  online: boolean;
  destinationId?: string;
  profile?: TravelProfile;
}

export interface PrecacheResult {
  cached: number;
  attempted: number;
  failed: number;
}

interface OsrmRoute {
  distance: number;
  duration: number;
  geometry: RouteGeometry;
}

interface OsrmResponse {
  code?: string;
  routes?: OsrmRoute[];
}

let routeCache: CachedOsrmRoute[] | null = null;
let routeCacheLoading: Promise<CachedOsrmRoute[]> | null = null;
let routeWriteChain: Promise<unknown> = Promise.resolve();

function routeValue(value: unknown): CachedOsrmRoute | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const geometry = record.geometry as RouteGeometry | undefined;
  if (
    !geometry ||
    geometry.type !== "LineString" ||
    !Array.isArray(geometry.coordinates) ||
    geometry.coordinates.length < 2
  ) {
    return null;
  }
  const origin = record.origin as LatLng | undefined;
  const destination = record.destination as LatLng | undefined;
  const first = geometry.coordinates[0];
  const last = geometry.coordinates[geometry.coordinates.length - 1];
  const originLat = Number(origin?.lat ?? first?.[1]);
  const originLng = Number(origin?.lng ?? first?.[0]);
  const destinationLat = Number(destination?.lat ?? last?.[1]);
  const destinationLng = Number(destination?.lng ?? last?.[0]);
  if (
    typeof record.destination_id !== "string" ||
    !Number.isFinite(originLat) ||
    !Number.isFinite(originLng) ||
    !Number.isFinite(destinationLat) ||
    !Number.isFinite(destinationLng)
  ) {
    return null;
  }
  return {
    destination_id: record.destination_id,
    geometry,
    distance: Number(record.distance) || 0,
    duration: Number(record.duration) || 0,
    origin: { lat: originLat, lng: originLng },
    destination: { lat: destinationLat, lng: destinationLng },
    cached_at: typeof record.cached_at === "string" ? record.cached_at : new Date().toISOString(),
    profile: record.profile === "walking" ? "walking" : "driving",
    scope_radius_m: Number(record.scope_radius_m) || undefined,
  };
}

async function readRouteCache(): Promise<CachedOsrmRoute[]> {
  if (routeCache) return routeCache;
  if (!routeCacheLoading) {
    routeCacheLoading = (async () => {
      try {
        const raw = await AsyncStorage.getItem(CACHED_ROUTES_KEY);
        const parsed = raw ? (JSON.parse(raw) as unknown) : [];
        routeCache = Array.isArray(parsed)
          ? parsed
              .map(routeValue)
              .filter((route): route is CachedOsrmRoute => Boolean(route))
          : [];
      } catch {
        routeCache = [];
      }
      return routeCache;
    })().finally(() => {
      routeCacheLoading = null;
    });
  }
  return routeCacheLoading;
}

async function upsertRoute(route: CachedOsrmRoute): Promise<void> {
  const next = routeWriteChain.then(async () => {
    const routes = await readRouteCache();
    const index = routes.findIndex(
      (entry) =>
        entry.destination_id === route.destination_id && entry.profile === route.profile,
    );
    const prior = index >= 0 ? routes[index] : null;
    const stored = {
      ...route,
      scope_radius_m: route.scope_radius_m ?? prior?.scope_radius_m,
    };
    if (index >= 0) routes[index] = stored;
    else routes.push(stored);
    routeCache = routes;
    try {
      await AsyncStorage.setItem(CACHED_ROUTES_KEY, JSON.stringify(routes));
    } catch {
      // Keep the in-memory route usable even if storage is temporarily full.
    }
  });
  routeWriteChain = next.then(
    () => undefined,
    () => undefined,
  );
  await next;
}

export async function cachedRouteCount(): Promise<number> {
  const routes = await readRouteCache();
  return routes.filter((route) => route.scope_radius_m === PRECACHE_RADIUS_M).length;
}

/** Kept for the old SQLite route cache and its exact 3-decimal key. */
export function routeCacheId(from: LatLng, to: LatLng, profile: TravelProfile): string {
  return `${profile}:${from.lat.toFixed(3)}:${from.lng.toFixed(3)}:${to.lat.toFixed(3)}:${to.lng.toFixed(3)}`;
}

async function fetchOsrm(
  from: LatLng,
  to: LatLng,
  profile: TravelProfile,
): Promise<{ geometry: RouteGeometry; distance: number; duration: number } | null> {
  const url =
    `https://router.project-osrm.org/route/v1/${profile}/` +
    `${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}` +
    "?overview=simplified&geometries=geojson";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return null;
    const payload = (await response.json()) as OsrmResponse;
    const route = payload.routes?.[0];
    if (payload.code !== "Ok" || !route?.geometry?.coordinates?.length) return null;
    return { geometry: route.geometry, distance: route.distance, duration: route.duration };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function cacheFetchedRoute(
  from: LatLng,
  to: LatLng,
  destinationId: string,
  profile: TravelProfile,
  scopeRadius?: number,
): Promise<CachedOsrmRoute | null> {
  const fetched = await fetchOsrm(from, to, profile);
  if (!fetched) return null;
  const route: CachedOsrmRoute = {
    destination_id: destinationId,
    geometry: fetched.geometry,
    distance: fetched.distance,
    duration: fetched.duration,
    origin: { lat: from.lat, lng: from.lng },
    destination: { lat: to.lat, lng: to.lng },
    cached_at: new Date().toISOString(),
    profile,
    scope_radius_m: scopeRadius,
  };
  await upsertRoute(route);
  return route;
}

function nearestOnPolyline(
  from: LatLng,
  coordinates: Array<[number, number]>,
): { index: number; ratio: number } | null {
  if (coordinates.length < 2) return null;
  const cosLat = Math.cos((from.lat * Math.PI) / 180);
  const toLocal = (lng: number, lat: number): [number, number] => [
    (lng - from.lng) * 111_320 * cosLat,
    (lat - from.lat) * 110_540,
  ];
  let best = { index: 0, ratio: 0, distance: Number.POSITIVE_INFINITY };
  let total = 0;
  let bestAlong = 0;
  for (let index = 0; index < coordinates.length - 1; index += 1) {
    const [ax, ay] = toLocal(coordinates[index][0], coordinates[index][1]);
    const [bx, by] = toLocal(coordinates[index + 1][0], coordinates[index + 1][1]);
    const dx = bx - ax;
    const dy = by - ay;
    const length = Math.hypot(dx, dy);
    const t = length > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (length * length))) : 0;
    const px = ax + t * dx;
    const py = ay + t * dy;
    const distance = Math.hypot(px, py);
    if (distance < best.distance) {
      best = { index, ratio: 0, distance };
      bestAlong = total + t * length;
    }
    total += length;
  }
  if (!Number.isFinite(best.distance) || total <= 0) return null;
  return { index: best.index, ratio: Math.max(0, Math.min(1, bestAlong / total)) };
}

function cachedResult(route: CachedOsrmRoute, from: LatLng): RouteResult {
  const originDistance = haversineM(from, route.origin);
  if (originDistance > SNAP_RADIUS_M) {
    return {
      coordinates: route.geometry.coordinates,
      distance_m: route.distance,
      duration_s: route.duration,
      mode: "road",
      cached: true,
      snapped: false,
      destination_id: route.destination_id,
    };
  }

  const nearest = nearestOnPolyline(from, route.geometry.coordinates);
  if (!nearest) {
    return {
      coordinates: route.geometry.coordinates,
      distance_m: route.distance,
      duration_s: route.duration,
      mode: "road",
      cached: true,
      snapped: false,
      destination_id: route.destination_id,
    };
  }

  const tail = route.geometry.coordinates.slice(nearest.index + 1);
  const ratio = Math.max(0, Math.min(1, 1 - nearest.ratio));
  return {
    coordinates: [[from.lng, from.lat], ...tail],
    distance_m: Math.max(0, route.distance * ratio),
    duration_s: Math.max(0, route.duration * ratio),
    mode: "road",
    cached: true,
    snapped: true,
    destination_id: route.destination_id,
  };
}

async function routeByDestination(
  destinationId: string,
  from: LatLng,
  profile: TravelProfile,
): Promise<RouteResult | null> {
  const routes = await readRouteCache();
  const matches = routes
    .filter((route) => route.destination_id === destinationId && route.profile === profile)
    .sort((a, b) => b.cached_at.localeCompare(a.cached_at));
  return matches[0] ? cachedResult(matches[0], from) : null;
}

function directRoute(from: LatLng, to: LatLng, destinationId?: string): RouteResult {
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
    destination_id: destinationId,
  };
}

function legacyCachedRoute(
  from: LatLng,
  to: LatLng,
  profile: TravelProfile,
  destinationId?: string,
): RouteResult | null {
  const cached = getLegacyCachedRoute(routeCacheId(from, to, profile));
  if (!cached) return null;
  try {
    const geometry = JSON.parse(cached.geojson) as RouteGeometry;
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2) return null;
    return {
      coordinates: geometry.coordinates,
      distance_m: cached.distance_m,
      duration_s: cached.duration_s,
      mode: "road",
      cached: true,
      destination_id: destinationId,
    };
  } catch {
    return null;
  }
}

/**
 * Online: OSRM, persisted to AsyncStorage. Offline: a cached road route for
 * the destination, snapped to the current position when it is within 500 m of
 * the cached origin. If no road cache exists, a dashed direct bearing is
 * returned instead of an error dialog.
 */
export async function getRoute(request: GetRouteRequest): Promise<RouteResult> {
  const { from, to, online, destinationId, profile = "driving" } = request;

  if (online) {
    const destination = destinationId ?? `${to.lat.toFixed(5)}:${to.lng.toFixed(5)}`;
    const fetched = await cacheFetchedRoute(from, to, destination, profile);
    if (fetched) {
      return {
        coordinates: fetched.geometry.coordinates,
        distance_m: fetched.distance,
        duration_s: fetched.duration,
        mode: "road",
        cached: false,
        destination_id: destinationId,
      };
    }
  }

  if (destinationId) {
    const cached = await routeByDestination(destinationId, from, profile);
    if (cached) return cached;
  }

  const legacy = legacyCachedRoute(from, to, profile, destinationId);
  if (legacy) return legacy;

  return directRoute(from, to, destinationId);
}

/**
 * Fetches at most 30 OSRM routes for destinations inside the 5 km safety
 * radius, three at a time. Successful routes are written to the exact
 * `@sanjivni/cached_routes` AsyncStorage key used by the offline lookup.
 */
export async function precacheRoutes(
  origin: LatLng,
  destinations: RouteDestination[],
  options?: {
    profile?: TravelProfile;
    onProgress?: (cached: number) => void;
  },
): Promise<PrecacheResult> {
  const profile = options?.profile ?? "driving";
  const seen = new Set<string>();
  const targets = destinations
    .filter((destination) => {
      if (seen.has(destination.id)) return false;
      seen.add(destination.id);
      return haversineM(origin, destination) <= PRECACHE_RADIUS_M;
    })
    .sort((a, b) => haversineM(origin, a) - haversineM(origin, b))
    .slice(0, PRECACHE_LIMIT);

  const existing = await readRouteCache();
  let cursor = 0;
  let cached = 0;
  let failed = 0;

  const worker = async (): Promise<void> => {
    while (cursor < targets.length) {
      const target = targets[cursor];
      cursor += 1;
      const prior = existing.find(
        (route) => route.destination_id === target.id && route.profile === profile,
      );
      if (prior && haversineM(origin, prior.origin) <= SNAP_RADIUS_M) {
        cached += 1;
        options?.onProgress?.(cached);
        continue;
      }
      try {
        const route = await cacheFetchedRoute(
          origin,
          { lat: target.lat, lng: target.lng },
          target.id,
          profile,
          PRECACHE_RADIUS_M,
        );
        if (route) {
          cached += 1;
          options?.onProgress?.(cached);
        } else {
          failed += 1;
        }
      } catch {
        failed += 1;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(PRECACHE_CONCURRENCY, targets.length) }, () => worker()),
  );

  return { cached, attempted: targets.length, failed };
}

import { adminUnitsFromContext } from "./deadman";
import { fetchOsmRegion } from "./osmFallback";
import { boundingBox } from "./geo";
import {
  cacheRegion,
  getAdminUnits,
  getCachedCamps,
  getCachedFacilities,
  searchCachedFacilities,
} from "./database";
import { API_URL, isApiConfigured, requireSupabase } from "./supabase";
import { useAuthStore } from "../store/useAuthStore";
import type { AdminContext, AdminUnit, Camp, Facility, RegionSyncResponse } from "../types";

export interface RegionHydration {
  meta: RegionSyncResponse["meta"] | null;
  facilities: Facility[];
  camps: Camp[];
  fromCache: boolean;
}

export async function syncRegionAt(
  lat: number,
  lng: number,
  radiusM = 25_000,
  force = false,
): Promise<RegionSyncResponse> {
  let lastError: unknown = null;

  if (isApiConfigured) {
    try {
      const response = await fetch(`${API_URL}/api/region/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lat, lng, radius_m: radiusM, force }),
      });
      if (!response.ok) throw new Error(`region_sync_${response.status}`);
      const payload = (await response.json()) as RegionSyncResponse;
      if (payload.geojson.features.length > 0) {
        cacheRegion(payload.geojson, adminUnitsFromContext(payload.meta.admin));
        return payload;
      }
    } catch (error) {
      lastError = error;
    }
  }

  try {
    const cached = await syncViaSupabase(lat, lng, radiusM, force);
    if (cached.geojson.features.length > 0) return cached;
    lastError = new Error("region_cache_empty");
  } catch (error) {
    if (error instanceof Error && error.message === "auth.session_expired") throw error;
    lastError = error;
  }

  // Last resort: direct Overpass, so hospitals still render without the API
  // side-car or a populated PostGIS cache.
  const osm = await fetchOsmRegion(lat, lng, Math.min(radiusM, 15_000));
  if (osm) return osm;

  if (lastError) throw lastError;
  return {
    geojson: { type: "FeatureCollection", features: [] },
    meta: {
      cache_hit: true,
      source: "postgis",
      radius_m: radiusM,
      bounding_box: (() => {
        const box = boundingBox(lat, lng, radiusM);
        return {
          min_lat: box.minLat,
          min_lng: box.minLng,
          max_lat: box.maxLat,
          max_lng: box.maxLng,
        };
      })(),
      admin: {
        adm1_pcode: null,
        adm1_name: null,
        adm2_pcode: null,
        adm2_name: null,
        adm3_pcode: null,
        adm3_name: null,
      },
      facility_count: 0,
      camp_count: 0,
      fetched_at: new Date().toISOString(),
    },
  };
}

async function syncViaSupabase(
  lat: number,
  lng: number,
  radiusM: number,
  force: boolean,
): Promise<RegionSyncResponse> {
  const client = requireSupabase();
  const box = boundingBox(lat, lng, radiusM);
  const [geojsonResult, adminResult] = await Promise.all([
    client.rpc("region_geojson", {
      p_min_lat: box.minLat,
      p_min_lng: box.minLng,
      p_max_lat: box.maxLat,
      p_max_lng: box.maxLng,
      p_include_camps: true,
    }),
    client.rpc("admin_context", { p_lat: lat, p_lng: lng }),
  ]);
  const syncError = geojsonResult.error ?? adminResult.error;
  if (syncError) {
    const code = "code" in syncError ? String(syncError.code ?? "") : "";
    const message = "message" in syncError ? String(syncError.message ?? "") : "";
    if (code === "PGRST301" || code === "401" || /jwt|session.*expired|invalid.*token/i.test(message)) {
      await useAuthStore.getState().expireSession();
      throw new Error("auth.session_expired");
    }
    throw syncError;
  }

  const rows = (adminResult.data ?? []) as Array<Record<string, string | null>>;
  const row = rows[0] ?? null;
  const admin: AdminContext = {
    adm1_pcode: row?.adm1_pcode ?? null,
    adm1_name: row?.adm1_name ?? null,
    adm2_pcode: row?.adm2_pcode ?? null,
    adm2_name: row?.adm2_name ?? null,
    adm3_pcode: row?.adm3_pcode ?? null,
    adm3_name: row?.adm3_name ?? null,
  };

  const geojson = (geojsonResult.data ?? { type: "FeatureCollection", features: [] }) as RegionSyncResponse["geojson"];
  cacheRegion(geojson, adminUnitsFromContext(admin));
  const facilities = geojson.features.filter((feature) => feature.properties.layer !== "camp").length;
  const camps = geojson.features.length - facilities;

  return {
    geojson,
    meta: {
      cache_hit: true,
      source: "postgis",
      radius_m: radiusM,
      bounding_box: {
        min_lat: box.minLat,
        min_lng: box.minLng,
        max_lat: box.maxLat,
        max_lng: box.maxLng,
      },
      admin,
      facility_count: facilities,
      camp_count: camps,
      fetched_at: new Date().toISOString(),
    },
  };
}

export async function fetchNearbyCamps(
  lat: number,
  lng: number,
  radiusM = 100_000,
): Promise<Camp[]> {
  const client = requireSupabase();
  const { data, error } = await client.rpc("nearby_camps", {
    p_lat: lat,
    p_lng: lng,
    p_radius_m: radiusM,
    p_limit: 200,
  });
  if (error) throw error;
  return (data ?? []) as unknown as Camp[];
}

export function loadCachedRegion(): RegionHydration {
  return {
    meta: null,
    facilities: getCachedFacilities(),
    camps: getCachedCamps(),
    fromCache: true,
  };
}

export async function searchFacilities(query: string): Promise<Facility[]> {
  const local = searchCachedFacilities(query);
  if (local.length > 0 || query.trim().length < 2) return local;
  try {
    const client = requireSupabase();
    const { data } = await client.rpc("search_facilities", { p_query: query.trim(), p_limit: 25 });
    return (data ?? []) as unknown as Facility[];
  } catch {
    return local;
  }
}

export async function fetchAdminUnitsFromServer(): Promise<AdminUnit[]> {
  try {
    const client = requireSupabase();
    const { data, error } = await client
      .from("admin_units")
      .select("pcode,level,name_en,name_local,parent_pcode,centroid_lat,centroid_lng")
      .order("level")
      .limit(500);
    if (error) throw error;
    return (data ?? []) as unknown as AdminUnit[];
  } catch {
    return getAdminUnits();
  }
}

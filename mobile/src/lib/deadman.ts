import { requireSupabase } from "./supabase";
import type { AdminContext, AdminUnit, DeadmanTimer, LatLng, SupplySnapshot } from "../types";

function normalizeTimer(data: unknown): DeadmanTimer | null {
  if (Array.isArray(data)) return (data[0] as DeadmanTimer | undefined) ?? null;
  return (data as DeadmanTimer | null) ?? null;
}

export async function fetchDeadmanTimer(): Promise<DeadmanTimer | null> {
  const client = requireSupabase();
  const { data, error } = await client.from("deadman_timers").select("*").maybeSingle();
  if (error) throw error;
  return normalizeTimer(data);
}

export async function armDeadman(
  intervalMinutes: number,
  graceMinutes: number,
  position: LatLng,
  snapshot: SupplySnapshot,
): Promise<DeadmanTimer> {
  const client = requireSupabase();
  const { data, error } = await client.rpc("arm_deadman", {
    p_interval_minutes: intervalMinutes,
    p_grace_minutes: graceMinutes,
    p_lat: position.lat,
    p_lng: position.lng,
    p_supply_snapshot: snapshot,
  });
  if (error) throw error;
  const timer = normalizeTimer(data);
  if (!timer) throw new Error("deadman_timer_missing");
  return timer;
}

export async function checkinDeadman(
  position: LatLng,
  source: string,
  snapshot?: SupplySnapshot,
): Promise<DeadmanTimer> {
  const client = requireSupabase();
  const { data, error } = await client.rpc("deadman_checkin", {
    p_lat: position.lat,
    p_lng: position.lng,
    p_source: source,
    p_supply_snapshot: snapshot ?? null,
  });
  if (error) throw error;
  const timer = normalizeTimer(data);
  if (!timer) throw new Error("deadman_timer_missing");
  return timer;
}

export async function disarmDeadman(): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc("disarm_deadman");
  if (error) throw error;
}

export async function pauseDeadmanForShelter(reason: string, minutes = 90): Promise<void> {
  const client = requireSupabase();
  const { error } = await client.rpc("pause_deadman", {
    p_reason: reason,
    p_minutes: minutes,
  });
  if (error) throw error;
}

export function adminUnitsFromContext(context: AdminContext): AdminUnit[] {
  const units: AdminUnit[] = [];
  if (context.adm1_pcode) {
    units.push({
      pcode: context.adm1_pcode,
      level: 1,
      name_en: context.adm1_name ?? context.adm1_pcode,
      name_local: null,
      parent_pcode: null,
      centroid_lat: null,
      centroid_lng: null,
    });
  }
  if (context.adm2_pcode) {
    units.push({
      pcode: context.adm2_pcode,
      level: 2,
      name_en: context.adm2_name ?? context.adm2_pcode,
      name_local: null,
      parent_pcode: context.adm1_pcode,
      centroid_lat: null,
      centroid_lng: null,
    });
  }
  if (context.adm3_pcode) {
    units.push({
      pcode: context.adm3_pcode,
      level: 3,
      name_en: context.adm3_name ?? context.adm3_pcode,
      name_local: null,
      parent_pcode: context.adm2_pcode ?? context.adm1_pcode,
      centroid_lat: null,
      centroid_lng: null,
    });
  }
  return units;
}

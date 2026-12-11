import { create } from "zustand";

import { checkinDeadman, disarmDeadman, fetchDeadmanTimer, armDeadman, pauseDeadmanForShelter } from "../lib/deadman";
import { isExpoGo } from "../lib/environment";
import { startDeadmanBackground, stopDeadmanBackground, type ShelterGeofence } from "../lib/backgroundTasks";
import { getCachedCamps, getCachedFacilities } from "../lib/database";
import { haversineM } from "../lib/geo";
import type { DeadmanTimer, LatLng, SupplySnapshot } from "../types";
import { requireSupabase } from "../lib/supabase";
import { useAuthStore } from "./useAuthStore";
import { currentEffectiveLocation, useLocationStore } from "./useLocationStore";
import { useSurvivalStore } from "./useSurvivalStore";

interface DeadmanState {
  timer: DeadmanTimer | null;
  loading: boolean;
  busy: boolean;
  error: string | null;
  lastCheckinSource: string | null;
  refresh: () => Promise<void>;
  arm: (intervalMinutes: number, graceMinutes: number) => Promise<boolean>;
  checkIn: (source: string, snapshot?: SupplySnapshot) => Promise<boolean>;
  disarm: () => Promise<void>;
  pause: (reason: string) => Promise<void>;
  alarmLevel: (now?: number) => 0 | 1 | 2 | 3;
}

let lastCheckinAt = 0;

function shelterGeofences(origin: LatLng): ShelterGeofence[] {
  const candidates: ShelterGeofence[] = [];
  for (const camp of getCachedCamps()) {
    candidates.push({
      identifier: `camp:${camp.id}`,
      latitude: camp.lat,
      longitude: camp.lng,
      radius: 300,
    });
  }
  for (const facility of getCachedFacilities()) {
    if (facility.type !== "shelter" && facility.type !== "assembly_point") continue;
    candidates.push({
      identifier: `shelter:${facility.id}`,
      latitude: facility.lat,
      longitude: facility.lng,
      radius: 250,
    });
  }
  return candidates
    .map((item) => ({ ...item, distance: haversineM(origin, { lat: item.latitude, lng: item.longitude }) }))
    .filter((item) => item.distance <= 50_000)
    .sort((a, b) => a.distance - b.distance)
    .slice(0, 60)
    .map(({ identifier, latitude, longitude, radius }) => ({ identifier, latitude, longitude, radius }));
}

export const useDeadmanStore = create<DeadmanState>((set, get) => ({
  timer: null,
  loading: false,
  busy: false,
  error: null,
  lastCheckinSource: null,

  refresh: async () => {
    set({ loading: true });
    try {
      const timer = await fetchDeadmanTimer();
      set({ timer, loading: false, error: null });
    } catch {
      set({ loading: false, timer: null });
    }
  },

  arm: async (intervalMinutes, graceMinutes) => {
    set({ busy: true, error: null });
    try {
      const position =
        currentEffectiveLocation() ?? (await useLocationStore.getState().refreshOnce());
      if (!position) {
        set({ busy: false, error: "errors.no_gps" });
        return false;
      }
      const timer = await armDeadman(
        intervalMinutes,
        graceMinutes,
        position,
        useSurvivalStore.getState().snapshot(),
      );
      set({ timer, busy: false, lastCheckinSource: "arm" });
      if (!isExpoGo) {
        await startDeadmanBackground(shelterGeofences(position), intervalMinutes);
      }
      return true;
    } catch (error) {
      set({ busy: false, error: error instanceof Error ? error.message : "errors.generic" });
      return false;
    }
  },

  checkIn: async (source, snapshot) => {
    const now = Date.now();
    if (now - lastCheckinAt < 15_000) return true;
    lastCheckinAt = now;
    set({ busy: true, error: null });
    try {
      const position = currentEffectiveLocation() ?? (await useLocationStore.getState().refreshOnce());
      if (!position) {
        set({ busy: false, error: "errors.no_gps" });
        return false;
      }
      const timer = await checkinDeadman(
        position,
        source,
        snapshot ?? useSurvivalStore.getState().snapshot(),
      );
      if (!timer) throw new Error("errors.generic");
      set({ timer, busy: false, lastCheckinSource: source });
      return true;
    } catch (error) {
      set({ busy: false, error: error instanceof Error ? error.message : "errors.generic" });
      return false;
    }
  },

  disarm: async () => {
    set({ busy: true, error: null });
    let failure: string | null = null;
    try {
      await disarmDeadman();
    } catch (error) {
      failure = error instanceof Error ? error.message : "errors.generic";
      const profileId = useAuthStore.getState().profile?.id;
      if (profileId) {
        try {
          const client = requireSupabase();
          const { error: updateError } = await client
            .from("deadman_timers")
            .update({ armed: false, stage: 0, fired_beacon_id: null })
            .eq("profile_id", profileId);
          if (updateError) failure = updateError.message;
        } catch (fallbackError) {
          failure = fallbackError instanceof Error ? fallbackError.message : failure;
        }
      }
    }

    try {
      await stopDeadmanBackground();
    } catch {
      // Expo Go or missing permissions: local state still disarms the UI.
    }

    const timer = get().timer;
    set({
      timer: timer ? { ...timer, armed: false, stage: 0 } : null,
      busy: false,
      error: failure,
    });
  },

  pause: async (reason) => {
    try {
      await pauseDeadmanForShelter(reason);
      const timer = get().timer;
      if (timer) {
        set({
          timer: {
            ...timer,
            paused_reason: reason,
            paused_until: new Date(Date.now() + 90 * 60_000).toISOString(),
          },
        });
      }
    } catch {
      // Ignore: next tick retries when inside the shelter zone.
    }
  },

  alarmLevel: (now = Date.now()) => {
    const timer = get().timer;
    if (!timer?.armed) return 0;
    if (timer.paused_until && new Date(timer.paused_until).getTime() > now) return 0;
    const elapsedMinutes = (now - new Date(timer.last_reset_at).getTime()) / 60_000;
    if (elapsedMinutes >= timer.interval_minutes + 2 * timer.grace_minutes) return 3;
    if (elapsedMinutes >= timer.interval_minutes + timer.grace_minutes) return 2;
    if (elapsedMinutes >= timer.interval_minutes) return 1;
    return 0;
  },
}));

/** Whether the app currently sits inside a cached shelter/basecamp zone. */
export function nearestShelter(origin: LatLng | null): { id: string; distance_m: number } | null {
  if (!origin) return null;
  let best: { id: string; distance_m: number } | null = null;
  for (const camp of getCachedCamps()) {
    const distance = haversineM(origin, { lat: camp.lat, lng: camp.lng });
    if (distance <= 300 && (!best || distance < best.distance_m)) best = { id: camp.id, distance_m: distance };
  }
  for (const facility of getCachedFacilities()) {
    if (facility.type !== "shelter") continue;
    const distance = haversineM(origin, { lat: facility.lat, lng: facility.lng });
    if (distance <= 250 && (!best || distance < best.distance_m)) best = { id: facility.id, distance_m: distance };
  }
  return best;
}

export function resyncDeadmanTimer(): void {
  void useDeadmanStore.getState().refresh();
}

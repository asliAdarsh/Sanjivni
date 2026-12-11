import * as Location from "expo-location";
import { useMemo } from "react";
import { create } from "zustand";

import type { LatLng } from "../types";
import { useSettingsStore } from "./useSettingsStore";

interface LocationState {
  position: LatLng | null;
  accuracy: number | null;
  permission: "unknown" | "granted" | "denied";
  starting: boolean;
  error: string | null;
  start: () => Promise<void>;
  refreshOnce: () => Promise<LatLng | null>;
}

let watcher: Location.LocationSubscription | null = null;
let refreshInFlight: Promise<LatLng | null> | null = null;

export const useLocationStore = create<LocationState>((set, get) => ({
  position: null,
  accuracy: null,
  permission: "unknown",
  starting: false,
  error: null,

  start: async () => {
    if (get().starting || watcher) return;
    set({ starting: true, error: null });
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        set({ permission: "denied", starting: false, error: "errors.permission_location" });
        return;
      }
      set({ permission: "granted" });

      const last = await Location.getLastKnownPositionAsync();
      if (last) {
        set({ position: { lat: last.coords.latitude, lng: last.coords.longitude }, accuracy: last.coords.accuracy ?? null });
      }
      const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      set({
        position: { lat: current.coords.latitude, lng: current.coords.longitude },
        accuracy: current.coords.accuracy ?? null,
      });

      watcher = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.Balanced,
          distanceInterval: 25,
          timeInterval: 30_000,
        },
        (update) => {
          set({
            position: { lat: update.coords.latitude, lng: update.coords.longitude },
            accuracy: update.coords.accuracy ?? null,
          });
        },
      );
      set({ starting: false });
    } catch {
      set({ starting: false, error: "errors.no_gps" });
    }
  },

  refreshOnce: async () => {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
    try {
      const permission = await Location.getForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        const requested = await Location.requestForegroundPermissionsAsync();
        if (requested.status !== "granted") {
          set({ permission: "denied", error: "errors.permission_location" });
          return null;
        }
      }
      const current = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const position = { lat: current.coords.latitude, lng: current.coords.longitude };
      const accuracy = current.coords.accuracy ?? null;
      const existing = get().position;
      const changed =
        !existing ||
        Math.abs(existing.lat - position.lat) > 0.000001 ||
        Math.abs(existing.lng - position.lng) > 0.000001 ||
        get().accuracy !== accuracy;
      if (changed || get().permission !== "granted" || get().error !== null) {
        set({ position, accuracy, permission: "granted", error: null });
      }
      return position;
    } catch {
      set({ error: "errors.no_gps" });
      return null;
    }
    })();
    try {
      return await refreshInFlight;
    } finally {
      refreshInFlight = null;
    }
  },
}));

/** Demo override wins when Presentation Mode is on. */
export function useEffectiveLocation(): (LatLng & { source: "demo" | "live" }) | null {
  const position = useLocationStore((state) => state.position);
  const demoMode = useSettingsStore((state) => state.demoMode);
  const demoLat = useSettingsStore((state) => state.demoLat);
  const demoLng = useSettingsStore((state) => state.demoLng);

  return useMemo(() => {
    if (demoMode && demoLat !== null && demoLng !== null) {
      return { lat: demoLat, lng: demoLng, source: "demo" as const };
    }
    return position ? { lat: position.lat, lng: position.lng, source: "live" as const } : null;
  }, [position?.lat, position?.lng, demoMode, demoLat, demoLng]);
}

export function currentEffectiveLocation(): (LatLng & { source: "demo" | "live" }) | null {
  const settings = useSettingsStore.getState();
  if (settings.demoMode && settings.demoLat !== null && settings.demoLng !== null) {
    return { lat: settings.demoLat, lng: settings.demoLng, source: "demo" };
  }
  const position = useLocationStore.getState().position;
  return position ? { lat: position.lat, lng: position.lng, source: "live" } : null;
}

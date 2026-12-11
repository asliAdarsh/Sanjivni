import * as Location from "expo-location";
import { create } from "zustand";

import type { LatLng } from "../types";
import { effectiveDemoLocation } from "./useSettingsStore";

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
      set({ position, accuracy: current.coords.accuracy ?? null, permission: "granted", error: null });
      return position;
    } catch {
      set({ error: "errors.no_gps" });
      return null;
    }
  },
}));

/** Demo override wins when Presentation Mode is on. */
export function useEffectiveLocation(): (LatLng & { source: "demo" | "live" }) | null {
  const position = useLocationStore((state) => state.position);
  const demo = effectiveDemoLocation();
  if (demo) return { ...demo, source: "demo" };
  return position ? { ...position, source: "live" } : null;
}

export function currentEffectiveLocation(): (LatLng & { source: "demo" | "live" }) | null {
  const demo = effectiveDemoLocation();
  if (demo) return { ...demo, source: "demo" };
  const position = useLocationStore.getState().position;
  return position ? { ...position, source: "live" } : null;
}

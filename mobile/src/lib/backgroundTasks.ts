import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";

import { requireSupabase } from "./supabase";

export const DEADMAN_LOCATION_TASK = "SANJIVNI_DEADMAN_LOCATION";
export const DEADMAN_GEOFENCE_TASK = "SANJIVNI_DEADMAN_GEOFENCE";

export interface ShelterGeofence {
  identifier: string;
  latitude: number;
  longitude: number;
  radius: number;
}

TaskManager.defineTask(DEADMAN_LOCATION_TASK, async ({ data, error }) => {
  if (error || !data) return;
  const { locations } = data as { locations: Location.LocationObject[] };
  const latest = locations[locations.length - 1];
  if (!latest) return;
  try {
    const client = requireSupabase();
    const session = await client.auth.getSession();
    if (!session.data.session) return;
    await client.rpc("deadman_checkin", {
      p_lat: latest.coords.latitude,
      p_lng: latest.coords.longitude,
      p_source: "background_gps",
      p_supply_snapshot: null,
    });
  } catch {
    // Offline: the next foreground check-in syncs breadcrumbs.
  }
});

interface GeofencedRegion {
  identifier?: string;
  latitude: number;
  longitude: number;
  radius: number;
}

TaskManager.defineTask(DEADMAN_GEOFENCE_TASK, async ({ data, error }) => {
  if (error || !data) return;
  const { eventType, region } = data as {
    eventType: Location.GeofencingEventType;
    region: GeofencedRegion;
  };
  try {
    const client = requireSupabase();
    const session = await client.auth.getSession();
    if (!session.data.session) return;
    if (eventType === Location.GeofencingEventType.Enter) {
      await client.rpc("pause_deadman", {
        p_reason: `shelter:${region.identifier ?? "unknown"}`,
        p_minutes: 90,
      });
    } else if (eventType === Location.GeofencingEventType.Exit) {
      await client.rpc("deadman_checkin", {
        p_lat: region.latitude,
        p_lng: region.longitude,
        p_source: "geofence_exit",
        p_supply_snapshot: null,
      });
    }
  } catch {
    // Server unreachable; timer stage stays as-is.
  }
});

export async function startDeadmanBackground(
  shelters: ShelterGeofence[],
  intervalMinutes: number,
): Promise<boolean> {
  const permission = await Location.requestBackgroundPermissionsAsync();
  if (permission.status !== "granted") return false;

  const started = await Location.hasStartedLocationUpdatesAsync(DEADMAN_LOCATION_TASK);
  if (!started) {
    await Location.startLocationUpdatesAsync(DEADMAN_LOCATION_TASK, {
      accuracy: Location.Accuracy.Balanced,
      timeInterval: Math.min(intervalMinutes * 60_000, 5 * 60_000),
      distanceInterval: 100,
      deferredUpdatesInterval: 60_000,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: "Sanjivni safety timer",
        notificationBody: "Passive check-in is watching your progress.",
        notificationColor: "#DC2626",
      },
    });
  }

  if (shelters.length > 0) {
    const geofences = shelters.slice(0, 90);
    const active = await Location.hasStartedGeofencingAsync(DEADMAN_GEOFENCE_TASK);
    if (active) await Location.stopGeofencingAsync(DEADMAN_GEOFENCE_TASK);
    await Location.startGeofencingAsync(
      DEADMAN_GEOFENCE_TASK,
      geofences.map((shelter) => ({
        identifier: shelter.identifier,
        latitude: shelter.latitude,
        longitude: shelter.longitude,
        radius: shelter.radius,
        notifyOnEnter: true,
        notifyOnExit: true,
      })),
    );
  }
  return true;
}

export async function stopDeadmanBackground(): Promise<void> {
  if (await Location.hasStartedLocationUpdatesAsync(DEADMAN_LOCATION_TASK)) {
    await Location.stopLocationUpdatesAsync(DEADMAN_LOCATION_TASK);
  }
  if (await Location.hasStartedGeofencingAsync(DEADMAN_GEOFENCE_TASK)) {
    await Location.stopGeofencingAsync(DEADMAN_GEOFENCE_TASK);
  }
}

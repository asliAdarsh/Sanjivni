import { create } from "zustand";

import { haversineM } from "../lib/geo";
import { requireSupabase } from "../lib/supabase";
import type { LatLng, RoadBlock, SosBeacon } from "../types";

interface TacticalState {
  beacons: SosBeacon[];
  roadBlocks: RoadBlock[];
  loading: boolean;
  error: string | null;
  soundEnabled: boolean;
  incoming: SosBeacon | null;
  load: (origin: LatLng | null) => Promise<void>;
  upsertBeacon: (beacon: SosBeacon, origin: LatLng | null) => void;
  acknowledge: (id: string) => Promise<void>;
  resolve: (id: string, falseAlarm?: boolean) => Promise<void>;
  removeBeacon: (id: string) => void;
  setIncoming: (beacon: SosBeacon | null) => void;
  dismissIncoming: () => void;
  setSoundEnabled: (enabled: boolean) => void;
}

function withDistance<T extends { lat: number | null; lng: number | null }>(
  item: T,
  origin: LatLng | null,
): T & { distance_m?: number } {
  if (!origin || item.lat === null || item.lng === null) return item;
  return { ...item, distance_m: haversineM(origin, { lat: item.lat, lng: item.lng }) };
}

export const useTacticalStore = create<TacticalState>((set, get) => ({
  beacons: [],
  roadBlocks: [],
  loading: false,
  error: null,
  soundEnabled: true,
  incoming: null,

  load: async (origin) => {
    set({ loading: true, error: null });
    try {
      const client = requireSupabase();
      const [beaconsResult, blocksResult] = await Promise.all([
        client
          .from("sos_beacons")
          .select("*, profiles!sos_beacons_profile_id_fkey(full_name, phone, emergency_contact)")
          .in("status", ["active", "acknowledged"])
          .order("created_at", { ascending: false }),
        client.from("road_blocks").select("*").eq("active", true).order("created_at", { ascending: false }),
      ]);
      if (beaconsResult.error) throw beaconsResult.error;
      if (blocksResult.error) throw blocksResult.error;
      set({
        beacons: ((beaconsResult.data ?? []) as unknown as SosBeacon[]).map((beacon) =>
          withDistance(beacon, origin),
        ),
        roadBlocks: (blocksResult.data ?? []) as unknown as RoadBlock[],
        loading: false,
      });
    } catch (error) {
      set({ loading: false, error: error instanceof Error ? error.message : "errors.generic" });
    }
  },

  upsertBeacon: (beacon, origin) => {
    const next = withDistance(beacon, origin);
    set((state) => {
      const existing = state.beacons.findIndex((item) => item.id === next.id);
      const beacons =
        existing === -1
          ? [next, ...state.beacons]
          : state.beacons.map((item) => (item.id === next.id ? { ...item, ...next } : item));
      const incoming =
        beacon.status === "active" && !state.beacons.some((item) => item.id === beacon.id)
          ? next
          : state.incoming;
      return { beacons, incoming };
    });
  },

  acknowledge: async (id) => {
    const client = requireSupabase();
    const { error } = await client.rpc("acknowledge_sos", { p_id: id });
    if (error) {
      set({ error: error.message });
      return;
    }
    const origin = get().beacons.find((item) => item.id === id);
    set((state) => ({
      beacons: state.beacons.map((item) =>
        item.id === id
          ? { ...item, status: "acknowledged", acknowledged_at: new Date().toISOString() }
          : item,
      ),
      incoming: state.incoming?.id === id ? null : state.incoming,
      error: origin ? null : state.error,
    }));
  },

  resolve: async (id, falseAlarm = false) => {
    const client = requireSupabase();
    const { error } = await client.rpc("close_sos", { p_id: id, p_false_alarm: falseAlarm });
    if (error) {
      set({ error: error.message });
      return;
    }
    set((state) => ({
      beacons: state.beacons.filter((item) => item.id !== id),
      incoming: state.incoming?.id === id ? null : state.incoming,
    }));
  },

  removeBeacon: (id) =>
    set((state) => ({
      beacons: state.beacons.filter((item) => item.id !== id),
      incoming: state.incoming?.id === id ? null : state.incoming,
    })),

  setIncoming: (beacon) => set({ incoming: beacon }),
  dismissIncoming: () => set({ incoming: null }),
  setSoundEnabled: (soundEnabled) => set({ soundEnabled }),
}));

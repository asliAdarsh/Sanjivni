import { useEffect } from "react";

import { supabase } from "../lib/supabase";
import { useTacticalStore } from "../store/useTacticalStore";
import type { LatLng, SosBeacon } from "../types";

/** Sub-second SOS dispatch: Realtime INSERT/UPDATE on sos_beacons. */
export function useRealtimeSOS(origin: LatLng | null, enabled = true): void {
  const load = useTacticalStore((state) => state.load);
  const upsertBeacon = useTacticalStore((state) => state.upsertBeacon);
  const removeBeacon = useTacticalStore((state) => state.removeBeacon);

  useEffect(() => {
    const client = supabase;
    if (!client || !enabled) return;
    void load(origin);

    const fetchOne = async (id: string) => {
      const { data } = await client
        .from("sos_beacons")
        .select("*, profiles!sos_beacons_profile_id_fkey(full_name, phone, emergency_contact)")
        .eq("id", id)
        .maybeSingle();
      if (!data) return;
      const beacon = data as unknown as SosBeacon;
      if (beacon.status === "resolved" || beacon.status === "false_alarm") removeBeacon(beacon.id);
      else upsertBeacon(beacon, origin);
    };

    const channel = client
      .channel("sanjivni-sos-dispatch")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "sos_beacons" },
        (payload) => {
          const row = payload.new as Record<string, unknown>; // Realtime payload is loosely typed
          if (typeof row.id === "string") void fetchOne(row.id);
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "sos_beacons" },
        (payload) => {
          const row = payload.new as Record<string, unknown>; // Realtime payload is loosely typed
          if (typeof row.id === "string") void fetchOne(row.id);
        },
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [enabled, load, upsertBeacon, removeBeacon, origin?.lat, origin?.lng]);
}

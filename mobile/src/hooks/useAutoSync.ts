import { useEffect, useRef } from "react";

import { syncRegionAt } from "../lib/region";
import { flushReportQueue } from "../lib/reports";
import { haversineM } from "../lib/geo";
import { useExploreStore } from "../store/useExploreStore";
import { useNetworkStore } from "../store/useNetworkStore";
import { useSyncStore } from "../store/useSyncStore";
import type { LatLng } from "../types";

/** Flush queued SOS beacons once connectivity returns, then every 30s. */
export function useNetworkFlush(): void {
  const online = useNetworkStore((state) => state.online);
  const flush = useSyncStore((state) => state.flush);
  const refresh = useSyncStore((state) => state.refreshQueue);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!online) return;
    void flush();
    void flushReportQueue();
    const interval = setInterval(() => {
      void flush();
      void flushReportQueue();
    }, 30_000);
    return () => clearInterval(interval);
  }, [online, flush]);
}

/**
 * Rolling 25 km bubble: when the user opens the app or moves ~8 km, pull the
 * server cache (or Overpass through the API) and rewrite the SQLite cache.
 */
export function useAutoRegionSync(position: LatLng | null): void {
  const online = useNetworkStore((state) => state.online);
  const sync = useExploreStore((state) => state.sync);
  const loaded = useExploreStore((state) => state.loaded);
  const last = useRef<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    if (!loaded) return;
    if (!online || !position) return;
    const moved = last.current
      ? haversineM(last.current, position) > 8_000
      : true;
    if (!moved) return;
    last.current = position;
    void sync(position.lat, position.lng, false);
  }, [online, position?.lat, position?.lng, sync, loaded]);
}

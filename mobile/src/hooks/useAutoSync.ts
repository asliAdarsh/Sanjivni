import { useEffect, useRef } from "react";

import { haversineM } from "../lib/geo";
import { useExploreStore } from "../store/useExploreStore";
import { useNetworkStore } from "../store/useNetworkStore";
import type { LatLng } from "../types";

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

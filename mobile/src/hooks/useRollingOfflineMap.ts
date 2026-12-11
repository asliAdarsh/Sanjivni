import { useColorScheme } from "nativewind";
import { useEffect, useRef } from "react";

import { isExpoGo } from "../lib/environment";
import { useEffectiveLocation } from "../store/useLocationStore";
import { useNetworkStore } from "../store/useNetworkStore";
import { useOfflineMapStore } from "../store/useOfflineMapStore";
import { useSettingsStore } from "../store/useSettingsStore";
import { resolveTheme } from "../lib/theme";
import { haversineM } from "../lib/geo";

/** Automatic rolling 25 km tile pack; LRU-capped by the offline store. */
export function useRollingOfflineMap(): void {
  const location = useEffectiveLocation();
  const online = useNetworkStore((state) => state.online);
  const theme = useSettingsStore((state) => state.theme);
  const { colorScheme } = useColorScheme();
  const download = useOfflineMapStore((state) => state.download);
  const last = useRef<{ lat: number; lng: number; style: "light" | "dark" } | null>(null);

  useEffect(() => {
    if (isExpoGo || !online || !location) return;
    const style = resolveTheme(theme, colorScheme);
    if (
      last.current &&
      last.current.style === style &&
      haversineM(last.current, location) < 8_000
    ) {
      return;
    }
    last.current = { lat: location.lat, lng: location.lng, style };
    void download(location, style);
  }, [online, location?.lat, location?.lng, theme, colorScheme, download]);
}

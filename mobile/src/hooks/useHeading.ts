import * as Location from "expo-location";
import { useEffect, useRef, useState } from "react";

/** Device compass heading, throttled so the map does not re-render at sensor rate. */
export function useHeading(): number {
  const [heading, setHeading] = useState(0);
  const last = useRef({ value: 0, at: 0 });

  useEffect(() => {
    let subscription: Location.LocationSubscription | null = null;
    let cancelled = false;

    const start = async () => {
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (permission.status !== "granted") return;
        subscription = await Location.watchHeadingAsync((update) => {
          if (cancelled) return;
          const value = update.trueHeading >= 0 ? update.trueHeading : update.magHeading;
          const now = Date.now();
          if (now - last.current.at < 500) return;
          if (Math.abs(value - last.current.value) < 3 && last.current.at > 0) return;
          last.current = { value, at: now };
          setHeading(value);
        });
      } catch {
        // Heading is optional; the map still shows a north-facing marker.
      }
    };
    void start();

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);

  return heading;
}

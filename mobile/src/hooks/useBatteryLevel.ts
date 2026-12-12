import * as Battery from "expo-battery";
import { useEffect, useState } from "react";

/** Battery percentage (0-100), or null when the device does not expose it. */
export function useBatteryLevel(): number | null {
  const [level, setLevel] = useState<number | null>(null);

  useEffect(() => {
    let subscription: { remove: () => void } | null = null;
    let cancelled = false;

    const update = (value: number) => {
      if (cancelled) return;
      setLevel(Math.max(0, Math.min(100, Math.round(value * 100))));
    };

    void Battery.getBatteryLevelAsync()
      .then(update)
      .catch(() => undefined);
    subscription = Battery.addBatteryLevelListener(({ batteryLevel }) => update(batteryLevel));

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);

  return level;
}

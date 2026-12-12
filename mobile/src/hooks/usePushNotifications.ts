import { useRouter } from "expo-router";
import * as Notifications from "expo-notifications";
import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";

import { registerPushForProfile } from "../lib/pushNotifications";
import { isStaffRole, useAuthStore } from "../store/useAuthStore";
import { useNetworkStore } from "../store/useNetworkStore";

function beaconIdFromResponse(
  response: Notifications.NotificationResponse,
): string | null {
  const data = response.notification.request.content.data;
  if (!data || typeof data !== "object" || data.type !== "sos") return null;
  return typeof data.beaconId === "string" ? data.beaconId : null;
}

/**
 * Registers staff push tokens and routes an SOS notification tap to the
 * tactical screen. Push delivery itself happens on the server via pg_net, so
 * it also works when this hook/app is not running.
 */
export function usePushNotifications(): void {
  const router = useRouter();
  const profile = useAuthStore((state) => state.profile);
  const staff = isStaffRole(profile?.role);
  const online = useNetworkStore((state) => state.online);
  const lastResponse = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  const lastAttempt = useRef(0);

  const openBeacon = useCallback(
    (response: Notifications.NotificationResponse) => {
      if (!staff) return;
      const identifier = response.notification.request.identifier;
      if (handled.current === identifier) return;
      const beaconId = beaconIdFromResponse(response);
      if (!beaconId) return;
      handled.current = identifier;
      router.push({
        pathname: "/(tabs)/tactical",
        params: { beacon: beaconId },
      });
    },
    [router, staff],
  );

  useEffect(() => {
    if (!staff || !profile?.id || !online) return;
    let cancelled = false;

    const attempt = () => {
      if (cancelled) return;
      const now = Date.now();
      if (now - lastAttempt.current < 60_000) return;
      lastAttempt.current = now;
      void registerPushForProfile(profile.id);
    };

    attempt();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") attempt();
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [staff, profile?.id, online]);

  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(openBeacon);
    return () => subscription.remove();
  }, [openBeacon]);

  useEffect(() => {
    if (lastResponse) openBeacon(lastResponse);
  }, [lastResponse, openBeacon]);
}

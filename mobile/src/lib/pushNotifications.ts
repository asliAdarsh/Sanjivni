import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { requireSupabase } from "./supabase";

export const SOS_CHANNEL_ID = "sos";
const PUSH_TOKEN_KEY = "@sanjivni/push_token";

export type PushRegistrationStatus =
  | "registered"
  | "denied"
  | "unsupported"
  | "error";

interface StoredPushToken {
  token: string;
  profileId: string;
  platform: "android" | "ios";
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    // Foreground arrivals still appear as a banner/list entry, but the
    // in-app GlobalSOSAlert owns the siren. Background/killed arrivals are
    // presented by Android/iOS directly.
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: true,
  }),
});

function projectId(): string | null {
  const extra = Constants.expoConfig?.extra as
    | { eas?: { projectId?: string } }
    | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? null;
}

async function configureAndroidChannel(): Promise<void> {
  if (Platform.OS !== "android") return;
  try {
    await Notifications.setNotificationChannelAsync(SOS_CHANNEL_ID, {
      name: "SOS alerts",
      description: "Emergency beacons from civilians and hikers",
      importance: Notifications.AndroidImportance.MAX,
      bypassDnd: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      sound: "siren.wav",
      vibrationPattern: [0, 500, 250, 500],
      enableLights: true,
      enableVibrate: true,
      lightColor: "#DC2626",
      audioAttributes: {
        usage: Notifications.AndroidAudioUsage.NOTIFICATION,
        contentType: Notifications.AndroidAudioContentType.SONIFICATION,
      },
    });
  } catch {
    // Expo Go or a build without the bundled sound: keep a default channel.
    try {
      await Notifications.setNotificationChannelAsync(SOS_CHANNEL_ID, {
        name: "SOS alerts",
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 500, 250, 500],
      });
    } catch {
      // The OS will fall back to the app's default notification channel.
    }
  }
}

async function readStoredToken(): Promise<StoredPushToken | null> {
  try {
    const raw = await AsyncStorage.getItem(PUSH_TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPushToken>;
    if (
      typeof parsed.token !== "string" ||
      typeof parsed.profileId !== "string" ||
      (parsed.platform !== "android" && parsed.platform !== "ios")
    ) {
      return null;
    }
    return {
      token: parsed.token,
      profileId: parsed.profileId,
      platform: parsed.platform,
    };
  } catch {
    return null;
  }
}

async function deleteTokenRow(token: string): Promise<void> {
  try {
    const client = requireSupabase();
    await client.from("device_push_tokens").delete().eq("token", token);
  } catch {
    // Signing out must work offline or after a revoked session.
  }
}

export async function unregisterPushToken(): Promise<void> {
  const stored = await readStoredToken();
  if (stored) await deleteTokenRow(stored.token);
  await AsyncStorage.removeItem(PUSH_TOKEN_KEY).catch(() => undefined);
}

/**
 * Register this physical device for Expo Push. Only staff call this; tokens
 * are stored in public.device_push_tokens and read by the SOS trigger.
 */
export async function registerPushForProfile(
  profileId: string,
): Promise<PushRegistrationStatus> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return "unsupported";
  if (!Device.isDevice) return "unsupported";

  const id = projectId();
  if (!id) return "unsupported";

  await configureAndroidChannel();

  try {
    const existing = await Notifications.getPermissionsAsync();
    const permissions =
      existing.status === "granted"
        ? existing
        : await Notifications.requestPermissionsAsync({
            ios: { allowAlert: true, allowBadge: true, allowSound: true },
          });
    if (permissions.status !== "granted") return "denied";

    const pushToken = await Notifications.getExpoPushTokenAsync({ projectId: id });
    if (!pushToken.data) return "error";

    const client = requireSupabase();
    const previous = await readStoredToken();
    const { error } = await client.from("device_push_tokens").upsert(
      {
        profile_id: profileId,
        token: pushToken.data,
        platform: Platform.OS,
        enabled: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "token" },
    );
    if (error) throw error;

    if (previous && previous.token !== pushToken.data) {
      await deleteTokenRow(previous.token);
    }

    await AsyncStorage.setItem(
      PUSH_TOKEN_KEY,
      JSON.stringify({
        token: pushToken.data,
        profileId,
        platform: Platform.OS,
      } satisfies StoredPushToken),
    );
    return "registered";
  } catch {
    return "error";
  }
}

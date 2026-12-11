import AsyncStorage from "@react-native-async-storage/async-storage";
import "react-native-url-polyfill/auto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import Constants from "expo-constants";
import { AppState } from "react-native";

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(url && anonKey);

let client: SupabaseClient | null = null;

if (url && anonKey) {
  client = createClient(url, anonKey, {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
    global: {
      headers: { "x-application-name": "sanjivni-mobile" },
    },
  });

  // Supabase recommends pausing token refresh while the app is backgrounded.
  AppState.addEventListener("change", (state) => {
    if (!client) return;
    if (state === "active") void client.auth.startAutoRefresh();
    else void client.auth.stopAutoRefresh();
  });
}

export const supabase = client;

export class SupabaseMissingError extends Error {
  constructor() {
    super("Supabase is not configured (EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY).");
    this.name = "SupabaseMissingError";
  }
}

export function requireSupabase(): SupabaseClient {
  if (!client) throw new SupabaseMissingError();
  return client;
}

function resolveApiUrl(raw: string): string {
  const cleaned = raw.replace(/\/+$/, "");
  const isLoopback = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(cleaned);
  if (cleaned && !isLoopback) return cleaned;

  // Expo Go/development: the phone cannot reach the PC's loopback. Reuse the
  // Metro host and the backend's default port instead.
  const hostUri = Constants.expoConfig?.hostUri ?? "";
  const host = hostUri.replace(/^[a-z]+:\/\//i, "").split(/[/:]/)[0];
  if (!host || host === "localhost" || host === "127.0.0.1") return cleaned;
  return `http://${host}:7860`;
}

export const API_URL = resolveApiUrl(process.env.EXPO_PUBLIC_API_URL ?? "");
export const isApiConfigured = Boolean(API_URL);

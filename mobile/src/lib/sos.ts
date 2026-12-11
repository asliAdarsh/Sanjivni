import { Linking } from "react-native";

import {
  enqueueSos,
  failQueuedSos,
  getQueuedSos,
  removeQueuedSos,
} from "./database";
import { requireSupabase } from "./supabase";
import { useAuthStore } from "../store/useAuthStore";
import type { SosBeacon, SosKind } from "../types";

export interface SubmitSosInput {
  kind: SosKind;
  message: string;
  lat: number;
  lng: number;
  battery: number | null;
  supply: Record<string, unknown>;
  breadcrumbs?: Array<{ lat: number; lng: number; ts: string }>;
  source?: "manual" | "volunteer";
}

export interface SubmitSosResult {
  status: "sent" | "queued" | "error";
  id?: string;
  error?: string;
}

async function existingActiveBeacon(): Promise<string | null> {
  const client = requireSupabase();
  const profileId = useAuthStore.getState().profile?.id;
  if (!profileId) return null;
  const { data } = await client
    .from("sos_beacons")
    .select("id")
    .eq("profile_id", profileId)
    .in("status", ["active", "acknowledged"])
    .maybeSingle();
  return data?.id ? String(data.id) : null;
}

export async function submitSos(input: SubmitSosInput): Promise<SubmitSosResult> {
  const profile = useAuthStore.getState().profile;
  if (!profile) return { status: "error", error: "auth.session_expired" };

  const payload = {
    profile_id: profile.id,
    kind: input.kind,
    source: input.source ?? "manual",
    status: "active" as const,
    message: input.message.trim() || null,
    lat: input.lat,
    lng: input.lng,
    battery_level: input.battery,
    supply_snapshot: input.supply,
    breadcrumbs: input.breadcrumbs ?? [{ lat: input.lat, lng: input.lng, ts: new Date().toISOString() }],
    last_known_at: new Date().toISOString(),
  };

  try {
    const client = requireSupabase();
    const { data, error } = await client.from("sos_beacons").insert(payload).select("id").single();
    if (!error) return { status: "sent", id: String(data.id) };
    if (error.code === "23505") {
      const existing = await existingActiveBeacon();
      return existing ? { status: "sent", id: existing } : { status: "error", error: error.message };
    }
    return { status: "error", error: error.message };
  } catch {
    const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    enqueueSos(id, payload);
    return { status: "queued", id };
  }
}

export async function flushSosQueue(): Promise<{ sent: number; remaining: number }> {
  const queued = getQueuedSos();
  if (queued.length === 0) return { sent: 0, remaining: 0 };

  let sent = 0;
  for (const item of queued) {
    try {
      const client = requireSupabase();
      const { error } = await client.from("sos_beacons").insert(item.payload);
      if (error) {
        if (error.code === "23505") {
          removeQueuedSos(item.id);
          sent += 1;
          continue;
        }
        failQueuedSos(item.id, error.message);
        break;
      }
      removeQueuedSos(item.id);
      sent += 1;
    } catch (error) {
      failQueuedSos(item.id, error instanceof Error ? error.message : "network");
      break;
    }
  }
  return { sent, remaining: getQueuedSos().length };
}

export async function cancelMySos(): Promise<boolean> {
  const profile = useAuthStore.getState().profile;
  if (!profile) return false;
  const client = requireSupabase();
  const { error } = await client
    .from("sos_beacons")
    .update({ status: "false_alarm", resolved_at: new Date().toISOString() })
    .eq("profile_id", profile.id)
    .in("status", ["active", "acknowledged"]);
  return !error;
}

export async function fetchMyActiveSos(): Promise<SosBeacon | null> {
  const profile = useAuthStore.getState().profile;
  if (!profile) return null;
  const client = requireSupabase();
  const { data, error } = await client
    .from("sos_beacons")
    .select("*")
    .eq("profile_id", profile.id)
    .in("status", ["active", "acknowledged"])
    .maybeSingle();
  if (error) return null;
  return (data as unknown as SosBeacon) ?? null;
}

export function openEmergencyDialer(): void {
  void Linking.openURL("tel:112");
}

export function openDirectCall(phone: string | null | undefined): boolean {
  const cleaned = phone?.replace(/[^\d+]/g, "") ?? "";
  if (!cleaned) return false;
  void Linking.openURL(`tel:${cleaned}`).catch(() => undefined);
  return true;
}

import * as Network from "expo-network";
import { Linking } from "react-native";

import { requireSupabase } from "./supabase";
import {
  enqueueSosBeacon,
  queuedSosCount,
  readSosQueue,
  removeSosQueueEntry,
  type QueuedSosBeacon,
} from "./sosQueue";
import { broadcastSosPacket, type SosMeshPacket } from "./meshRelay";
import { useAuthStore } from "../store/useAuthStore";
import type { SosBeacon, SosKind } from "../types";

export { SOS_QUEUE_KEY } from "./sosQueue";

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

const NETWORK_ERROR_PATTERN =
  /network request failed|failed to fetch|fetch failed|unknownhost|enotfound|econn|etimedout|timed?\s*out|networkerror|network error|socket|offline/i;

export function isNetworkError(error: unknown): boolean {
  if (!error) return false;
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : error && typeof error === "object" && "message" in error
          ? String(error.message ?? "")
          : "";
  return NETWORK_ERROR_PATTERN.test(message);
}

export async function hasInternetConnection(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    return Boolean(state.isConnected && state.isInternetReachable !== false);
  } catch {
    return false;
  }
}

async function existingActiveBeacon(): Promise<string | null> {
  const profileId = useAuthStore.getState().profile?.id;
  if (!profileId) return null;
  try {
    const client = requireSupabase();
    const { data } = await client
      .from("sos_beacons")
      .select("id")
      .eq("profile_id", profileId)
      .in("status", ["active", "acknowledged"])
      .maybeSingle();
    return data?.id ? String(data.id) : null;
  } catch {
    return null;
  }
}

function localSosId(): string {
  return `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function queueEntry(input: SubmitSosInput, profileId: string): QueuedSosBeacon {
  return {
    id: localSosId(),
    user_id: profileId,
    lat: input.lat,
    lng: input.lng,
    emergency_type: input.kind,
    description: input.message.trim() || null,
    supplies_snapshot: input.supply,
    created_at: new Date().toISOString(),
    hop_count: 0,
    battery_level: input.battery,
    breadcrumbs:
      input.breadcrumbs && input.breadcrumbs.length > 0
        ? input.breadcrumbs
        : [{ lat: input.lat, lng: input.lng, ts: new Date().toISOString() }],
    source: input.source ?? "manual",
  };
}

function queueRow(entry: QueuedSosBeacon) {
  return {
    profile_id: entry.user_id,
    kind: entry.emergency_type,
    source: entry.source ?? "manual",
    status: "active" as const,
    message: entry.description,
    lat: entry.lat,
    lng: entry.lng,
    battery_level: entry.battery_level ?? null,
    supply_snapshot: entry.supplies_snapshot,
    breadcrumbs:
      entry.breadcrumbs && entry.breadcrumbs.length > 0
        ? entry.breadcrumbs
        : [{ lat: entry.lat, lng: entry.lng, ts: entry.created_at }],
    last_known_at: entry.created_at,
  };
}

function meshPacket(entry: QueuedSosBeacon, hopCount = entry.hop_count): SosMeshPacket {
  return {
    sos_id: entry.id,
    lat: entry.lat,
    lng: entry.lng,
    type: entry.emergency_type,
    hop_count: Math.max(0, Math.min(3, hopCount)),
  };
}

async function queueOffline(
  entry: QueuedSosBeacon,
): Promise<SubmitSosResult> {
  await enqueueSosBeacon(entry);
  void broadcastSosPacket(meshPacket(entry)).catch(() => undefined);
  return { status: "queued", id: entry.id };
}

export async function submitSos(input: SubmitSosInput): Promise<SubmitSosResult> {
  const profile = useAuthStore.getState().profile;
  if (!profile) return { status: "error", error: "auth.session_expired" };

  const entry = queueEntry(input, profile.id);

  // Do not let a dead radio turn into an error dialog. The network check is
  // deliberately before Supabase so airplane mode never touches the socket.
  if (!(await hasInternetConnection())) {
    return queueOffline(entry);
  }

  try {
    const client = requireSupabase();
    const { data, error } = await client
      .from("sos_beacons")
      .insert(queueRow(entry))
      .select("id")
      .single();

    if (!error) return { status: "sent", id: String(data.id) };
    if (error.code === "23505") {
      const existing = await existingActiveBeacon();
      return existing ? { status: "sent", id: existing } : queueOffline(entry);
    }
    if (isNetworkError(error)) return queueOffline(entry);
    return { status: "error", error: error.message };
  } catch (error) {
    if (isNetworkError(error)) return queueOffline(entry);
    return {
      status: "error",
      error: error instanceof Error ? error.message : "errors.generic",
    };
  }
}

export async function flushSosQueue(): Promise<{ sent: number; remaining: number }> {
  if (!(await hasInternetConnection())) {
    return { sent: 0, remaining: await queuedSosCount() };
  }

  const queued = await readSosQueue();
  if (queued.length === 0) return { sent: 0, remaining: 0 };

  let sent = 0;
  for (const item of queued) {
    try {
      const client = requireSupabase();
      const { error } = await client.from("sos_beacons").insert(queueRow(item));
      if (error) {
        if (error.code === "23505") {
          await removeSosQueueEntry(item.id);
          sent += 1;
          continue;
        }
        // Keep the row for the next connectivity window. A rejection must
        // never silently discard an SOS; a transient DNS failure can surface
        // as an application error rather than a fetch exception.
        break;
      }
      await removeSosQueueEntry(item.id);
      sent += 1;
    } catch {
      // Same rule: leave the beacon queued for the next flush.
      break;
    }
  }

  return { sent, remaining: await queuedSosCount() };
}

/**
 * A peer relayed a compact packet while we had signal. The beacon is uploaded
 * under the relay device's authenticated profile because that is the only row
 * RLS permits a client to create; the message preserves the original packet ID
 * so dispatch can trace it back to the mesh relay.
 */
export async function uploadMeshSos(packet: SosMeshPacket): Promise<boolean> {
  if (!(await hasInternetConnection())) return false;
  const profile = useAuthStore.getState().profile;
  if (!profile) return false;
  try {
    const client = requireSupabase();
    const { error } = await client.from("sos_beacons").insert({
      profile_id: profile.id,
      kind: packet.type,
      source: "volunteer",
      status: "active",
      message: `Mesh relay ${packet.sos_id} · ${packet.hop_count} hop${packet.hop_count === 1 ? "" : "s"}`,
      lat: packet.lat,
      lng: packet.lng,
      supply_snapshot: {},
      breadcrumbs: [
        {
          lat: packet.lat,
          lng: packet.lng,
          ts: new Date().toISOString(),
          source: "mesh",
        },
      ],
      last_known_at: new Date().toISOString(),
    });
    return !error;
  } catch {
    return false;
  }
}

export async function cancelMySos(): Promise<boolean> {
  const profile = useAuthStore.getState().profile;
  if (!profile) return false;
  try {
    const client = requireSupabase();
    const { error } = await client
      .from("sos_beacons")
      .update({ status: "false_alarm", resolved_at: new Date().toISOString() })
      .eq("profile_id", profile.id)
      .in("status", ["active", "acknowledged"]);
    return !error;
  } catch {
    return false;
  }
}

export async function fetchMyActiveSos(): Promise<SosBeacon | null> {
  const profile = useAuthStore.getState().profile;
  if (!profile) return null;
  try {
    const client = requireSupabase();
    const { data, error } = await client
      .from("sos_beacons")
      .select("*")
      .eq("profile_id", profile.id)
      .in("status", ["active", "acknowledged"])
      .maybeSingle();
    if (error) return null;
    return (data as unknown as SosBeacon) ?? null;
  } catch {
    return null;
  }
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

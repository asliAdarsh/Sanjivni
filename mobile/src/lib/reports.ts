import {
  enqueueReport,
  failQueuedReport,
  getQueuedReports,
  removeQueuedReport,
} from "./database";
import { requireSupabase } from "./supabase";
import { useAuthStore } from "../store/useAuthStore";

export type CommunityReportType = "road_block" | "landslide" | "closed_facility";

export interface CommunityReportInput {
  type: CommunityReportType;
  lat: number;
  lng: number;
  note: string;
  facilityId?: string | null;
  radiusM?: number;
}

interface QueuedReportPayload {
  [key: string]: unknown;
  type: CommunityReportType;
  lat: number;
  lng: number;
  note: string;
  facility_id?: string | null;
  radius_m?: number;
  created_by: string;
}

export interface CommunityReportResult {
  status: "sent" | "queued" | "error";
  error?: string;
}

async function insertReport(payload: QueuedReportPayload): Promise<void> {
  const client = requireSupabase();
  if (payload.type === "closed_facility") {
    if (!payload.facility_id) throw new Error("facility_required");
    const { error } = await client.from("facility_reports").insert({
      facility_id: payload.facility_id,
      reported_by: payload.created_by,
      status: "closed",
      note: payload.note.trim() || null,
    });
    if (error) throw error;
    return;
  }

  const { error } = await client.from("road_blocks").insert({
    kind: payload.type,
    description: payload.note.trim() || payload.type.replace(/_/g, " "),
    lat: payload.lat,
    lng: payload.lng,
    radius_m: payload.radius_m ?? 500,
    severity: 3,
    active: true,
    created_by: payload.created_by,
  });
  if (error) throw error;
}

export async function submitCommunityReport(
  input: CommunityReportInput,
  online = true,
): Promise<CommunityReportResult> {
  const profile = useAuthStore.getState().profile;
  if (!profile) return { status: "error", error: "auth.session_expired" };
  if (input.type === "closed_facility" && !input.facilityId) {
    return { status: "error", error: "facility_required" };
  }

  const payload: QueuedReportPayload = {
    type: input.type,
    lat: input.lat,
    lng: input.lng,
    note: input.note,
    facility_id: input.facilityId ?? null,
    radius_m: input.radiusM ?? 500,
    created_by: profile.id,
  };

  const queue = () => {
    enqueueReport(`report-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, payload);
    return { status: "queued" as const };
  };

  if (!online) return queue();

  try {
    await insertReport(payload);
    return { status: "sent" };
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error ? String(error.code ?? "") : "";
    const message = error instanceof Error ? error.message : "network";
    if (message === "facility_required") return { status: "error", error: message };
    if (code === "PGRST301" || /jwt|session.*expired|invalid.*token/i.test(message)) {
      await useAuthStore.getState().expireSession();
      return { status: "error", error: "auth.session_expired" };
    }
    if (code === "42501") return { status: "error", error: message };
    return queue();
  }
}

export async function flushReportQueue(): Promise<{ sent: number; remaining: number }> {
  const queued = getQueuedReports();
  let sent = 0;

  for (const item of queued) {
    const payload = item.payload as unknown as QueuedReportPayload;
    if (!payload?.type || typeof payload.lat !== "number" || typeof payload.lng !== "number") {
      removeQueuedReport(item.id);
      continue;
    }
    try {
      await insertReport(payload);
      removeQueuedReport(item.id);
      sent += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "network";
      failQueuedReport(item.id, message);
      break;
    }
  }

  return { sent, remaining: getQueuedReports().length };
}

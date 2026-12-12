import AsyncStorage from "@react-native-async-storage/async-storage";

import { getQueuedSos, removeQueuedSos as removeLegacyQueuedSos } from "./database";
import type { SosKind } from "../types";

export const SOS_QUEUE_KEY = "@sanjivni/sos_queue";

export interface QueuedSosBeacon {
  id: string;
  user_id: string;
  lat: number;
  lng: number;
  emergency_type: SosKind;
  description: string | null;
  supplies_snapshot: Record<string, unknown>;
  created_at: string;
  hop_count: number;
  battery_level?: number | null;
  breadcrumbs?: Array<{ lat: number; lng: number; ts: string }>;
  source?: "manual" | "volunteer";
}

const SOS_KINDS: SosKind[] = ["medical", "trapped", "lost", "supply", "other"];

let queueCache: QueuedSosBeacon[] | null = null;
let queueLoading: Promise<QueuedSosBeacon[]> | null = null;
let mutationChain: Promise<unknown> = Promise.resolve();

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asKind(value: unknown): SosKind {
  return SOS_KINDS.includes(value as SosKind) ? (value as SosKind) : "other";
}

function normalizeQueueEntry(value: unknown): QueuedSosBeacon | null {
  if (!isRecord(value)) return null;
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  const id = typeof value.id === "string" && value.id ? value.id : null;
  const userId =
    typeof value.user_id === "string"
      ? value.user_id
      : typeof value.profile_id === "string"
        ? value.profile_id
        : null;
  if (!id || !userId || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const snapshot = isRecord(value.supplies_snapshot)
    ? value.supplies_snapshot
    : isRecord(value.supply_snapshot)
      ? value.supply_snapshot
      : {};

  const breadcrumbs = Array.isArray(value.breadcrumbs)
    ? value.breadcrumbs.filter(
        (crumb): crumb is { lat: number; lng: number; ts: string } =>
          isRecord(crumb) &&
          Number.isFinite(Number(crumb.lat)) &&
          Number.isFinite(Number(crumb.lng)) &&
          typeof crumb.ts === "string",
      )
    : undefined;

  return {
    id,
    user_id: userId,
    lat,
    lng,
    emergency_type: asKind(value.emergency_type ?? value.kind),
    description:
      typeof value.description === "string"
        ? value.description
        : typeof value.message === "string"
          ? value.message
          : null,
    supplies_snapshot: snapshot,
    created_at:
      typeof value.created_at === "string" ? value.created_at : new Date().toISOString(),
    hop_count: Math.max(0, Math.min(3, Number(value.hop_count) || 0)),
    battery_level: Number.isFinite(Number(value.battery_level))
      ? Number(value.battery_level)
      : null,
    breadcrumbs,
    source: value.source === "volunteer" ? "volunteer" : "manual",
  };
}

function legacyQueueEntries(): QueuedSosBeacon[] {
  try {
    return getQueuedSos()
      .map((item) =>
        normalizeQueueEntry({
          id: item.id,
          ...item.payload,
          created_at: item.created_at,
        }),
      )
      .filter((item): item is QueuedSosBeacon => Boolean(item));
  } catch {
    return [];
  }
}

function removeLegacyEntries(ids: string[]): void {
  for (const id of ids) {
    try {
      removeLegacyQueuedSos(id);
    } catch {
      // The SQLite cache is optional; the AsyncStorage queue is authoritative.
    }
  }
}

async function readQueue(): Promise<QueuedSosBeacon[]> {
  if (queueCache) return queueCache;
  if (!queueLoading) {
    queueLoading = (async () => {
      let parsed: unknown = [];
      try {
        const raw = await AsyncStorage.getItem(SOS_QUEUE_KEY);
        parsed = raw ? (JSON.parse(raw) as unknown) : [];
      } catch {
        parsed = [];
      }
      const queue = Array.isArray(parsed)
        ? parsed
            .map(normalizeQueueEntry)
            .filter((item): item is QueuedSosBeacon => Boolean(item))
        : [];

      const legacy = legacyQueueEntries();
      if (legacy.length > 0) {
        const known = new Set(queue.map((item) => item.id));
        for (const item of legacy) {
          if (!known.has(item.id)) {
            queue.push(item);
            known.add(item.id);
          }
        }
        queue.sort((a, b) => a.created_at.localeCompare(b.created_at));
        removeLegacyEntries(legacy.map((item) => item.id));
        await AsyncStorage.setItem(SOS_QUEUE_KEY, JSON.stringify(queue));
      }

      queueCache = queue;
      return queue;
    })().finally(() => {
      queueLoading = null;
    });
  }
  return queueLoading;
}

function mutateQueue<T>(
  operation: (queue: QueuedSosBeacon[]) => T | Promise<T>,
): Promise<T> {
  const next = mutationChain.then(async () => {
    const queue = await readQueue();
    const result = await operation(queue);
    await AsyncStorage.setItem(SOS_QUEUE_KEY, JSON.stringify(queue));
    queueCache = queue;
    return result;
  });
  mutationChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export async function readSosQueue(): Promise<QueuedSosBeacon[]> {
  return [...(await readQueue())];
}

export async function enqueueSosBeacon(
  entry: QueuedSosBeacon,
): Promise<QueuedSosBeacon> {
  return mutateQueue((queue) => {
    const existing = queue.findIndex((item) => item.id === entry.id);
    if (existing >= 0) {
      queue[existing] = entry;
    } else {
      queue.push(entry);
      queue.sort((a, b) => a.created_at.localeCompare(b.created_at));
    }
    return entry;
  });
}

export async function removeSosQueueEntry(id: string): Promise<void> {
  await mutateQueue((queue) => {
    const index = queue.findIndex((item) => item.id === id);
    if (index >= 0) queue.splice(index, 1);
  });
}

export async function queuedSosCount(): Promise<number> {
  return (await readQueue()).length;
}

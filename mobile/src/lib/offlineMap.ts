import AsyncStorage from "@react-native-async-storage/async-storage";
import type {
  OfflinePack,
  OfflinePackCreateOptions,
  OfflinePackError,
  OfflinePackProgressListener,
} from "@maplibre/maplibre-react-native";

import { isExpoGo } from "./environment";
import { boundingBox, haversineM } from "./geo";
import { MAP_STYLE_URLS, OFFLINE_BUBBLE_KM, OFFLINE_MAP_CAP_BYTES, OFFLINE_MAP_ZOOM } from "./theme";

const REGISTRY_KEY = "sanjivni.offline.packs.v1";
const ESTIMATED_PACK_BYTES = 20 * 1024 * 1024;

interface OfflineManagerApi {
  getPacks(): Promise<OfflinePack[]>;
  deletePack(id: string): Promise<void>;
  createPack(
    options: OfflinePackCreateOptions,
    progressListener: OfflinePackProgressListener,
    errorListener: (pack: OfflinePack, error: OfflinePackError) => void,
  ): Promise<OfflinePack>;
}

/** Lazily required so Expo Go never evaluates the missing native MapLibre module. */
function offlineManager(): OfflineManagerApi {
  const nativeModule = require("@maplibre/maplibre-react-native") as {
    OfflineManager: OfflineManagerApi;
  };
  return nativeModule.OfflineManager;
}

export interface OfflinePackEntry {
  id: string;
  label: string;
  style: "light" | "dark";
  lat: number;
  lng: number;
  createdAt: number;
  lastUsedAt: number;
  bytes: number;
}

export interface OfflineProgress {
  percentage: number;
  completedResourceSize: number;
  state: "inactive" | "active" | "complete";
}

async function readRegistry(): Promise<OfflinePackEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(REGISTRY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as OfflinePackEntry[]) : [];
  } catch {
    return [];
  }
}

async function writeRegistry(entries: OfflinePackEntry[]): Promise<void> {
  await AsyncStorage.setItem(REGISTRY_KEY, JSON.stringify(entries));
}

async function reconcileRegistry(): Promise<OfflinePackEntry[]> {
  const registry = await readRegistry();
  const packs = await offlineManager().getPacks();
  const activeIds = new Set(packs.map((pack) => pack.id));
  const known = new Set(registry.map((entry) => entry.id));
  const next = registry.filter((entry) => activeIds.has(entry.id));

  for (const pack of packs) {
    if (known.has(pack.id)) continue;
    const metadata = pack.metadata as Record<string, unknown>;
    next.push({
      id: pack.id,
      label: typeof metadata.label === "string" ? metadata.label : `pack-${pack.id.slice(0, 6)}`,
      style: metadata.style === "dark" ? "dark" : "light",
      lat: Number(metadata.lat ?? 0),
      lng: Number(metadata.lng ?? 0),
      createdAt: Number(metadata.createdAt ?? Date.now()),
      lastUsedAt: Number(metadata.lastUsedAt ?? Date.now()),
      bytes: ESTIMATED_PACK_BYTES,
    });
  }
  await writeRegistry(next);
  return next;
}

async function evictFor(registry: OfflinePackEntry[], incomingBytes: number): Promise<OfflinePackEntry[]> {
  let entries = [...registry];
  let total = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  while (entries.length > 0 && total + incomingBytes > OFFLINE_MAP_CAP_BYTES) {
    entries.sort((a, b) => a.lastUsedAt - b.lastUsedAt);
    const victim = entries.shift();
    if (!victim) break;
    try {
      await offlineManager().deletePack(victim.id);
    } catch {
      // Native pack may already be gone.
    }
    total -= victim.bytes;
  }
  await writeRegistry(entries);
  return entries;
}

export async function ensureOfflineBubble(
  center: { lat: number; lng: number },
  style: "light" | "dark",
  onProgress?: (progress: OfflineProgress) => void,
): Promise<OfflinePackEntry | null> {
  if (isExpoGo) return null;
  let registry = await reconcileRegistry();
  const reusable = registry.find(
    (entry) =>
      entry.style === style && haversineM(center, { lat: entry.lat, lng: entry.lng }) < 8_000,
  );
  if (reusable) {
    reusable.lastUsedAt = Date.now();
    registry = registry.map((entry) => (entry.id === reusable.id ? reusable : entry));
    await writeRegistry(registry);
    return reusable;
  }

  registry = await evictFor(registry, ESTIMATED_PACK_BYTES);
  const box = boundingBox(center.lat, center.lng, OFFLINE_BUBBLE_KM * 1000);
  const createdAt = Date.now();
  const metadata = {
    label: `${style} ${center.lat.toFixed(3)},${center.lng.toFixed(3)}`,
    style,
    lat: center.lat,
    lng: center.lng,
    createdAt,
    lastUsedAt: createdAt,
  };

  const pack = await offlineManager().createPack(
    {
      mapStyle: MAP_STYLE_URLS[style],
      bounds: [box.minLng, box.minLat, box.maxLng, box.maxLat],
      minZoom: OFFLINE_MAP_ZOOM.min,
      maxZoom: OFFLINE_MAP_ZOOM.max,
      metadata,
    },
    (_offlinePack, status) => {
      const progress: OfflineProgress = {
        percentage: status.percentage,
        completedResourceSize: status.completedResourceSize,
        state: status.state,
      };
      onProgress?.(progress);
      if (status.state === "complete") {
        void (async () => {
          const entries = await readRegistry();
          const next = entries.map((entry) =>
            entry.id === _offlinePack.id
              ? { ...entry, bytes: Math.max(status.completedResourceSize, 1), lastUsedAt: Date.now() }
              : entry,
          );
          await writeRegistry(next);
        })();
      }
    },
    () => {
      onProgress?.({ percentage: 0, completedResourceSize: 0, state: "inactive" });
    },
  );
  const packId = pack.id;

  const entry: OfflinePackEntry = {
    id: packId,
    label: metadata.label,
    style,
    lat: center.lat,
    lng: center.lng,
    createdAt,
    lastUsedAt: createdAt,
    bytes: ESTIMATED_PACK_BYTES,
  };
  const next = [...registry.filter((item) => item.id !== packId), entry];
  await writeRegistry(next);
  return entry;
}

export async function offlinePackStorage(): Promise<{ entries: OfflinePackEntry[]; totalBytes: number }> {
  if (isExpoGo) return { entries: [], totalBytes: 0 };
  const entries = await reconcileRegistry();
  const totalBytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  return { entries, totalBytes };
}

export async function clearOfflinePacks(): Promise<void> {
  if (isExpoGo) return;
  const entries = await reconcileRegistry();
  await Promise.all(
    entries.map(async (entry) => {
      try {
        await offlineManager().deletePack(entry.id);
      } catch {
        // Already deleted natively.
      }
    }),
  );
  await writeRegistry([]);
}

import { create } from "zustand";

import { isExpoGo } from "../lib/environment";
import {
  clearOfflinePacks,
  ensureOfflineBubble,
  offlinePackStorage,
  type OfflinePackEntry,
} from "../lib/offlineMap";

interface OfflineMapState {
  entries: OfflinePackEntry[];
  totalBytes: number;
  downloading: boolean;
  percentage: number;
  error: string | null;
  refresh: () => Promise<void>;
  download: (center: { lat: number; lng: number }, style: "light" | "dark") => Promise<void>;
  clear: () => Promise<void>;
}

export const useOfflineMapStore = create<OfflineMapState>((set) => ({
  entries: [],
  totalBytes: 0,
  downloading: false,
  percentage: 0,
  error: null,

  refresh: async () => {
    try {
      const storage = await offlinePackStorage();
      set({ entries: storage.entries, totalBytes: storage.totalBytes });
    } catch {
      set({ error: "errors.offline_map_failed" });
    }
  },

  download: async (center, style) => {
    if (isExpoGo) {
      set({ error: "explore.offline_unavailable" });
      return;
    }
    set({ downloading: true, percentage: 0, error: null });
    try {
      await ensureOfflineBubble(center, style, (progress) => {
        set({ percentage: progress.percentage });
      });
      const storage = await offlinePackStorage();
      set({
        entries: storage.entries,
        totalBytes: storage.totalBytes,
        downloading: false,
        percentage: 100,
      });
    } catch {
      set({ downloading: false, error: "errors.offline_map_failed" });
    }
  },

  clear: async () => {
    try {
      await clearOfflinePacks();
      set({ entries: [], totalBytes: 0, percentage: 0 });
    } catch {
      set({ error: "errors.offline_map_failed" });
    }
  },
}));

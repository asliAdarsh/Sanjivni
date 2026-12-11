import { create } from "zustand";

import { queueCount } from "../lib/database";
import { flushSosQueue } from "../lib/sos";
import { useNetworkStore } from "./useNetworkStore";

interface SyncState {
  queued: number;
  flushing: boolean;
  lastFlushAt: string | null;
  refreshQueue: () => void;
  flush: () => Promise<number>;
}

export const useSyncStore = create<SyncState>((set) => ({
  queued: 0,
  flushing: false,
  lastFlushAt: null,
  refreshQueue: () => {
    try {
      set({ queued: queueCount() });
    } catch {
      set({ queued: 0 });
    }
  },
  flush: async () => {
    if (useSyncStore.getState().flushing) return 0;
    set({ flushing: true });
    try {
      const result = await flushSosQueue();
      set({
        queued: result.remaining,
        flushing: false,
        lastFlushAt: new Date().toISOString(),
      });
      if (result.sent > 0) await useNetworkStore.getState().refresh();
      return result.sent;
    } catch {
      set({ flushing: false, queued: queueCount() });
      return 0;
    }
  },
}));

import { create } from "zustand";

import { flushSosQueue } from "../lib/sos";
import { queuedSosCount } from "../lib/sosQueue";
import { useNetworkStore } from "./useNetworkStore";

interface SyncState {
  queued: number;
  flushing: boolean;
  lastFlushAt: string | null;
  refreshQueue: () => Promise<void>;
  flush: () => Promise<number>;
}

export const useSyncStore = create<SyncState>((set) => ({
  queued: 0,
  flushing: false,
  lastFlushAt: null,
  refreshQueue: async () => {
    try {
      set({ queued: await queuedSosCount() });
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
      set({ flushing: false, queued: await queuedSosCount() });
      return 0;
    }
  },
}));

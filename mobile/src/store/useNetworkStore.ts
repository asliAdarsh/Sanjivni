import * as Network from "expo-network";
import { create } from "zustand";

interface NetworkState {
  online: boolean;
  hydrated: boolean;
  start: () => Promise<void>;
  refresh: () => Promise<void>;
}

export const useNetworkStore = create<NetworkState>((set) => ({
  online: true,
  hydrated: false,
  start: async () => {
    try {
      const state = await Network.getNetworkStateAsync();
      set({ online: Boolean(state.isConnected && state.isInternetReachable !== false), hydrated: true });
    } catch {
      set({ hydrated: true });
    }
    Network.addNetworkStateListener((state) => {
      set({ online: Boolean(state.isConnected && state.isInternetReachable !== false) });
    });
  },
  refresh: async () => {
    try {
      const state = await Network.getNetworkStateAsync();
      set({ online: Boolean(state.isConnected && state.isInternetReachable !== false) });
    } catch {
      set({ online: false });
    }
  },
}));

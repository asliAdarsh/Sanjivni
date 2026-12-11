import { create } from "zustand";

import { cacheCamps } from "../lib/database";
import {
  fetchNearbyCamps,
  loadCachedRegion,
  searchFacilities,
  syncRegionAt,
} from "../lib/region";
import type { Camp, Facility, RegionMeta, RegionSyncResponse } from "../types";

export interface AdminFilter {
  adm1: string | null;
  adm2: string | null;
  adm3: string | null;
}

interface ExploreState {
  facilities: Facility[];
  camps: Camp[];
  meta: RegionMeta | null;
  searchResults: Facility[] | null;
  filter: AdminFilter;
  query: string;
  loaded: boolean;
  syncing: boolean;
  error: string | null;
  hydrate: () => void;
  sync: (lat: number, lng: number, force: boolean) => Promise<RegionSyncResponse | null>;
  syncCamps: (lat: number, lng: number) => Promise<void>;
  setFilter: (patch: Partial<AdminFilter>) => void;
  setQuery: (query: string) => Promise<void>;
  clearError: () => void;
}

export const useExploreStore = create<ExploreState>((set, get) => ({
  facilities: [],
  camps: [],
  meta: null,
  searchResults: null,
  filter: { adm1: null, adm2: null, adm3: null },
  query: "",
  loaded: false,
  syncing: false,
  error: null,

  hydrate: () => {
    const cached = loadCachedRegion();
    set({
      facilities: cached.facilities,
      camps: cached.camps,
      loaded: true,
    });
  },

  sync: async (lat, lng, force) => {
    set({ syncing: true, error: null });
    try {
      const result = await syncRegionAt(lat, lng, 25_000, force);
      set({
        meta: result.meta,
        syncing: false,
        loaded: true,
        error: null,
      });
      get().hydrate();
      await get().syncCamps(lat, lng);
      return result;
    } catch (error) {
      set({
        syncing: false,
        error: error instanceof Error ? error.message : "errors.sync_failed",
      });
      return null;
    }
  },

  syncCamps: async (lat, lng) => {
    try {
      const camps = await fetchNearbyCamps(lat, lng);
      if (camps.length > 0) cacheCamps(camps);
      set({ camps });
    } catch {
      // Keep the cached camp list when the RPC is unavailable.
    }
  },

  setFilter: (patch) => set({ filter: { ...get().filter, ...patch } }),

  setQuery: async (query) => {
    set({ query });
    if (query.trim().length < 2) {
      set({ searchResults: null });
      return;
    }
    const results = await searchFacilities(query);
    set({ searchResults: results });
  },

  clearError: () => set({ error: null }),
}));

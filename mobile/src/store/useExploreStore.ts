import { create } from "zustand";

import { adminUnitsFromContext } from "../lib/deadman";
import { cacheCamps, getAdminUnits } from "../lib/database";
import {
  fetchAdminUnitsFromServer,
  fetchNearbyCamps,
  loadCachedRegion,
  searchFacilities,
  syncRegionAt,
} from "../lib/region";
import type { AdminUnit, Camp, Facility, RegionMeta, RegionSyncResponse } from "../types";

export interface AdminFilter {
  adm1: string | null;
  adm2: string | null;
  adm3: string | null;
}

interface ExploreState {
  facilities: Facility[];
  camps: Camp[];
  adminUnits: AdminUnit[];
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
  adminUnits: [],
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
      adminUnits: getAdminUnits(),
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
      const hierarchy = adminUnitsFromContext(result.meta.admin);
      const allUnits = await fetchAdminUnitsFromServer();
      const merged = new Map(allUnits.map((unit) => [unit.pcode, unit]));
      for (const unit of hierarchy) merged.set(unit.pcode, unit);
      set({ adminUnits: [...merged.values()].sort((a, b) => a.level - b.level) });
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

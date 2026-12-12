import { create } from "zustand";

import { requireSupabase } from "../lib/supabase";
import type { AdminUnit, Camp, CampKind, Facility, PillarRow } from "../types";

export interface StockDraft {
  pillar: PillarRow["pillar"];
  quantity: string;
  unit: string;
  per_person_daily: string;
  available_volunteers: string;
  required_volunteers: string;
}

export interface CampDetailsPatch {
  name: string;
  capacity: number | null;
  contact_phone: string | null;
  notes: string | null;
}

export interface CreateCampInput {
  name: string;
  kind: CampKind;
  lat: number;
  lng: number;
  capacity: number | null;
  sheltered_count: number;
  contact_phone: string | null;
  notes: string | null;
  facility_id: string | null;
  adm1_pcode: string | null;
  adm2_pcode: string | null;
  adm3_pcode: string | null;
}

interface CampState {
  camps: Camp[];
  facilities: Facility[];
  adminUnits: AdminUnit[];
  selectedId: string | null;
  board: PillarRow[];
  loading: boolean;
  saving: boolean;
  error: string | null;
  loadCamps: (lat: number | null, lng: number | null) => Promise<void>;
  loadFacilities: (lat: number, lng: number, radiusM?: number) => Promise<void>;
  loadAdminUnits: () => Promise<void>;
  select: (campId: string | null) => void;
  loadBoard: (campId: string) => Promise<void>;
  saveStock: (campId: string, drafts: StockDraft[], shelteredCount: number) => Promise<boolean>;
  createCamp: (input: CreateCampInput, profileId: string) => Promise<string | null>;
  updateCampDetails: (campId: string, patch: CampDetailsPatch) => Promise<boolean>;
  setFacilityCampMode: (facilityId: string, enabled: boolean) => Promise<boolean>;
}

export const useCampStore = create<CampState>((set, get) => ({
  camps: [],
  facilities: [],
  adminUnits: [],
  selectedId: null,
  board: [],
  loading: false,
  saving: false,
  error: null,

  loadCamps: async (lat, lng) => {
    set({ loading: true, error: null });
    try {
      const client = requireSupabase();
      if (lat !== null && lng !== null) {
        const { data, error } = await client.rpc("nearby_camps", {
          p_lat: lat,
          p_lng: lng,
          p_radius_m: 100_000,
          p_limit: 200,
        });
        if (error) throw error;
        const camps = (data ?? []) as unknown as Camp[];
        set({ camps, loading: false, selectedId: get().selectedId ?? camps[0]?.id ?? null });
        return;
      }
      const { data, error } = await client
        .from("camps")
        .select("*")
        .neq("status", "closed")
        .order("name")
        .limit(200);
      if (error) throw error;
      const camps = (data ?? []) as unknown as Camp[];
      set({ camps, loading: false, selectedId: get().selectedId ?? camps[0]?.id ?? null });
    } catch (error) {
      set({ loading: false, error: error instanceof Error ? error.message : "errors.generic" });
    }
  },

  loadFacilities: async (lat, lng, radiusM = 50_000) => {
    try {
      const client = requireSupabase();
      const { data, error } = await client.rpc("nearby_facilities", {
        p_lat: lat,
        p_lng: lng,
        p_radius_m: radiusM,
        p_limit: 200,
      });
      if (error) throw error;
      set({ facilities: (data ?? []) as unknown as Facility[] });
    } catch (error) {
      set({ error: error instanceof Error ? error.message : "errors.generic" });
    }
  },

  loadAdminUnits: async () => {
    try {
      const client = requireSupabase();
      const { data, error } = await client
        .from("admin_units")
        .select("*")
        .order("level")
        .limit(500);
      if (error) throw error;
      set({ adminUnits: (data ?? []) as unknown as AdminUnit[] });
    } catch {
      // Offline: drill-down falls back to the locally cached admin units.
    }
  },

  select: (campId) => {
    set({ selectedId: campId });
    if (campId) void get().loadBoard(campId);
  },

  loadBoard: async (campId) => {
    try {
      const client = requireSupabase();
      const { data, error } = await client
        .from("camp_pillar_board")
        .select("*")
        .eq("camp_id", campId);
      if (error) throw error;
      set({ board: (data ?? []) as unknown as PillarRow[], error: null });
    } catch (error) {
      set({ error: error instanceof Error ? error.message : "errors.generic" });
    }
  },

  saveStock: async (campId, drafts, shelteredCount) => {
    set({ saving: true, error: null });
    try {
      const client = requireSupabase();
      const numeric = (value: string) => Number(value.replace(",", "."));
      const rows = drafts.map((draft) => {
        const perPerson = draft.per_person_daily.trim();
        const quantity = numeric(draft.quantity);
        return {
          camp_id: campId,
          pillar: draft.pillar,
          quantity: Number.isFinite(quantity) ? Math.max(0, quantity) : 0,
          unit: draft.unit,
          per_person_daily: perPerson === "" ? null : Math.max(0, numeric(perPerson) || 0),
          available_volunteers: Math.max(0, Math.round(Number(draft.available_volunteers) || 0)),
          required_volunteers: Math.max(0, Math.round(Number(draft.required_volunteers) || 0)),
        };
      });
      const { error: stockError } = await client
        .from("camp_stock")
        .upsert(rows, { onConflict: "camp_id,pillar" });
      if (stockError) throw stockError;
      const { error: campError } = await client
        .from("camps")
        .update({ sheltered_count: shelteredCount })
        .eq("id", campId);
      if (campError) throw campError;
      await get().loadBoard(campId);
      set({
        saving: false,
        camps: get().camps.map((camp) =>
          camp.id === campId ? { ...camp, sheltered_count: shelteredCount } : camp,
        ),
      });
      return true;
    } catch (error) {
      set({ saving: false, error: error instanceof Error ? error.message : "errors.generic" });
      return false;
    }
  },

  createCamp: async (input, profileId) => {
    set({ saving: true, error: null });
    try {
      const client = requireSupabase();
      const { data, error } = await client
        .from("camps")
        .insert({
          name: input.name.trim(),
          kind: input.kind,
          lat: input.lat,
          lng: input.lng,
          capacity: input.capacity,
          sheltered_count: input.sheltered_count,
          contact_phone: input.contact_phone,
          notes: input.notes,
          facility_id: input.facility_id,
          adm1_pcode: input.adm1_pcode,
          adm2_pcode: input.adm2_pcode,
          adm3_pcode: input.adm3_pcode,
          created_by: profileId,
        })
        .select("id")
        .single();
      if (error) throw error;
      const campId = String(data.id);
      set({ saving: false });
      await get().loadCamps(input.lat, input.lng);
      get().select(campId);
      return campId;
    } catch (error) {
      set({ saving: false, error: error instanceof Error ? error.message : "errors.generic" });
      return null;
    }
  },

  updateCampDetails: async (campId, patch) => {
    set({ saving: true, error: null });
    try {
      const client = requireSupabase();
      const { error } = await client.from("camps").update(patch).eq("id", campId);
      if (error) throw error;
      set({
        saving: false,
        camps: get().camps.map((camp) => (camp.id === campId ? { ...camp, ...patch } : camp)),
      });
      return true;
    } catch (error) {
      set({ saving: false, error: error instanceof Error ? error.message : "errors.generic" });
      return false;
    }
  },

  setFacilityCampMode: async (facilityId, enabled) => {
    set({ saving: true, error: null });
    try {
      const client = requireSupabase();
      const { error } = await client
        .from("facilities")
        .update({ is_camp_mode: enabled })
        .eq("id", facilityId);
      if (error) throw error;
      set({
        saving: false,
        facilities: get().facilities.map((facility) =>
          facility.id === facilityId ? { ...facility, is_camp_mode: enabled } : facility,
        ),
      });
      await get().loadCamps(null, null);
      return true;
    } catch (error) {
      set({ saving: false, error: error instanceof Error ? error.message : "errors.generic" });
      return false;
    }
  },
}));

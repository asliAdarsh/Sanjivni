import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { survivalHours } from "../lib/burnRate";
import type { SupplySnapshot } from "../types";

const DEFAULTS: SupplySnapshot = {
  water_l: 3,
  food_days: 2,
  medicine_doses: 6,
  battery_pct: 80,
  battery_drain_pct_per_hour: 10,
  warm_gear: false,
  people: 1,
  recorded_at: new Date().toISOString(),
};

interface SurvivalState extends SupplySnapshot {
  update: (patch: Partial<SupplySnapshot>) => void;
  snapshot: () => SupplySnapshot;
  hours: () => number;
}

export const useSurvivalStore = create<SurvivalState>()(
  persist(
    (set, get) => ({
      ...DEFAULTS,
      update: (patch) => set({ ...patch, recorded_at: new Date().toISOString() }),
      snapshot: () => {
        const state = get();
        return {
          water_l: state.water_l,
          food_days: state.food_days,
          medicine_doses: state.medicine_doses,
          battery_pct: state.battery_pct,
          battery_drain_pct_per_hour: state.battery_drain_pct_per_hour,
          warm_gear: state.warm_gear,
          people: state.people,
          recorded_at: state.recorded_at,
        };
      },
      hours: () => survivalHours(get()),
    }),
    {
      name: "sanjivni.survival",
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        water_l: state.water_l,
        food_days: state.food_days,
        medicine_doses: state.medicine_doses,
        battery_pct: state.battery_pct,
        battery_drain_pct_per_hour: state.battery_drain_pct_per_hour,
        warm_gear: state.warm_gear,
        people: state.people,
        recorded_at: state.recorded_at,
      }),
    },
  ),
);

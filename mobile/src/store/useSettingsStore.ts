import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { deviceLanguage, setLanguage, type AppLanguage } from "../i18n";
import type { ThemeMode } from "../types";

interface SettingsState {
  theme: ThemeMode;
  language: AppLanguage;
  demoMode: boolean;
  demoLat: number | null;
  demoLng: number | null;
  setTheme: (theme: ThemeMode) => void;
  setLanguage: (language: AppLanguage) => void;
  setDemoLocation: (lat: number | null, lng: number | null) => void;
  toggleDemoMode: () => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      theme: "system",
      language: deviceLanguage(),
      demoMode: false,
      demoLat: null,
      demoLng: null,
      setTheme: (theme) => set({ theme }),
      setLanguage: (language) => {
        set({ language });
        void setLanguage(language);
      },
      setDemoLocation: (lat, lng) =>
        set({ demoLat: lat, demoLng: lng, demoMode: lat !== null && lng !== null }),
      toggleDemoMode: () => {
        const { demoMode, demoLat, demoLng } = get();
        if (demoMode) {
          set({ demoMode: false });
          return;
        }
        set({
          demoMode: demoLat !== null && demoLng !== null,
          demoLat: demoLat ?? 26.7677,
          demoLng: demoLng ?? 75.8504,
        });
      },
    }),
    {
      name: "sanjivni.settings",
      storage: createJSONStorage(() => AsyncStorage),
      onRehydrateStorage: () => (state) => {
        if (state?.language) void setLanguage(state.language);
      },
    },
  ),
);

export function effectiveDemoLocation(): { lat: number; lng: number } | null {
  const { demoMode, demoLat, demoLng } = useSettingsStore.getState();
  if (!demoMode || demoLat === null || demoLng === null) return null;
  return { lat: demoLat, lng: demoLng };
}

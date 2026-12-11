import type { ThemeMode } from "../types";

/** OpenFreeMap vector styles: no API key, offline-capable with MapLibre packs. */
export const MAP_STYLE_URLS: Record<"light" | "dark", string> = {
  light: "https://tiles.openfreemap.org/styles/liberty",
  dark: "https://tiles.openfreemap.org/styles/dark",
};

/** Presentation-mode presets (see Profile). */
export const DEMO_LOCATIONS = {
  poornima: { lat: 26.7677, lng: 75.8504, labelKey: "profile.demo_poornima" },
  junction: { lat: 26.9196, lng: 75.788, labelKey: "profile.demo_junction" },
} as const;

export const OFFLINE_MAP_CAP_BYTES = 150 * 1024 * 1024;
export const OFFLINE_MAP_ZOOM = { min: 8, max: 14 } as const;
export const OFFLINE_BUBBLE_KM = 25;

export function resolveTheme(mode: ThemeMode, system: "light" | "dark" | null | undefined): "light" | "dark" {
  if (mode === "system") return system === "dark" ? "dark" : "light";
  return mode;
}

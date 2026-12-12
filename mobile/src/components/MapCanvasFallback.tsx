import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, View, type LayoutChangeEvent } from "react-native";
import Svg, { Polyline } from "react-native-svg";

import type { Facility } from "../types";
import { AppText } from "./AppText";
import { Badge } from "./Badge";
import type { MapCanvasProps } from "./mapTypes";

interface Located {
  lat: number;
  lng: number;
}

const FACILITY_COLORS: Record<Facility["type"], string> = {
  hospital: "#DC2626",
  clinic: "#D97706",
  health_post: "#D97706",
  doctors: "#D97706",
  pharmacy: "#059669",
  shelter: "#0EA5E9",
  assembly_point: "#0EA5E9",
  police_station: "#3F3F46",
  bus_station: "#71717A",
  train_station: "#71717A",
  fire_station: "#B91C1C",
};

export default function MapCanvasFallback({
  center,
  height = 300,
  facilities = [],
  camps = [],
  beacons = [],
  hazards = [],
  route,
  routeMode = "road",
  onSelectFacility,
  onSelectCamp,
}: MapCanvasProps) {
  const { t } = useTranslation();
  const [width, setWidth] = useState(0);
  const usableBeacons = beacons.filter(
    (beacon): beacon is typeof beacon & Located => beacon.lat !== null && beacon.lng !== null,
  );

  const bounds = useMemo(() => {
    const points: Located[] = [
      center,
      ...facilities,
      ...camps,
      ...usableBeacons,
      ...hazards,
      ...(route ?? []).map(([lng, lat]) => ({ lat, lng })),
    ];
    const lats = points.map((point) => point.lat);
    const lngs = points.map((point) => point.lng);
    let minLat = Math.min(...lats);
    let maxLat = Math.max(...lats);
    let minLng = Math.min(...lngs);
    let maxLng = Math.max(...lngs);
    const latPad = Math.max((maxLat - minLat) * 0.18, 0.004);
    const lngPad = Math.max((maxLng - minLng) * 0.18, 0.004);
    minLat -= latPad;
    maxLat += latPad;
    minLng -= lngPad;
    maxLng += lngPad;
    return { minLat, maxLat, minLng, maxLng };
  }, [center, facilities, camps, usableBeacons, hazards, route]);

  const project = (point: Located): { x: number; y: number } => ({
    x: ((point.lng - bounds.minLng) / (bounds.maxLng - bounds.minLng || 1)) * width,
    y: (1 - (point.lat - bounds.minLat) / (bounds.maxLat - bounds.minLat || 1)) * height,
  });

  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  const routePoints =
    route && width > 0
      ? route.map(([lng, lat]) => {
          const point = project({ lat, lng });
          return `${point.x},${point.y}`;
        }).join(" ")
      : null;

  const empty = facilities.length === 0 && camps.length === 0 && usableBeacons.length === 0;

  return (
    <View
      onLayout={onLayout}
      className="overflow-hidden rounded-card border border-line bg-ash dark:border-graphite dark:bg-charcoal"
      style={{ height }}
    >
      {[25, 50, 75].map((percent) => (
        <View
          key={`h-${percent}`}
          className="absolute left-0 right-0 h-px bg-line/70 dark:bg-smoke/60"
          style={{ top: `${percent}%` }}
        />
      ))}
      {[25, 50, 75].map((percent) => (
        <View
          key={`v-${percent}`}
          className="absolute bottom-0 top-0 w-px bg-line/70 dark:bg-smoke/60"
          style={{ left: `${percent}%` }}
        />
      ))}

      {routePoints ? (
        <Svg width={width} height={height} style={{ position: "absolute", left: 0, top: 0 }}>
          <Polyline
            points={routePoints}
            fill="none"
            stroke="#DC2626"
            strokeWidth={3}
            strokeDasharray={routeMode === "direct" ? "4,4" : undefined}
          />
        </Svg>
      ) : null}

      {width > 0
        ? facilities.map((facility) => {
            const point = project(facility);
            return (
              <Pressable
                key={`f-${facility.id}`}
                accessibilityLabel={facility.name_en}
                onPress={() => onSelectFacility?.(facility)}
                hitSlop={8}
                className="absolute h-3 w-3 rounded-full border-2 border-white"
                style={{
                  left: point.x - 6,
                  top: point.y - 6,
                  backgroundColor: FACILITY_COLORS[facility.type],
                }}
              />
            );
          })
        : null}

      {width > 0
        ? camps.map((camp) => {
            const point = project(camp);
            return (
              <Pressable
                key={`c-${camp.id}`}
                accessibilityLabel={camp.name}
                onPress={() => onSelectCamp?.(camp)}
                hitSlop={8}
                className="absolute h-3.5 w-3.5 rounded-full border-2 border-white bg-emerald"
                style={{ left: point.x - 7, top: point.y - 7 }}
              />
            );
          })
        : null}

      {width > 0
        ? usableBeacons.map((beacon) => {
            const point = project(beacon);
            return (
              <View
                key={`b-${beacon.id}`}
                accessibilityLabel={beacon.kind}
                className="absolute h-4 w-4 rounded-full border-2 border-white bg-crimson"
                style={{ left: point.x - 8, top: point.y - 8 }}
              />
            );
          })
        : null}

      {width > 0
        ? hazards.map((hazard) => {
            const point = project(hazard);
            return (
              <View
                key={`h-${hazard.id}`}
                className="absolute h-3 w-3 rounded-full border-2 border-white bg-amber"
                style={{ left: point.x - 6, top: point.y - 6 }}
              />
            );
          })
        : null}

      {width > 0 ? (
        <View
          className="absolute h-4 w-4 rounded-full border-2 border-ink dark:border-chalk"
          style={{ left: project(center).x - 8, top: project(center).y - 8 }}
        />
      ) : null}

      <View className="absolute left-2 top-2">
        <Badge tone="low" label={t("explore.map_fallback")} />
      </View>

      {empty ? (
        <View className="absolute inset-0 items-center justify-center px-8">
          <AppText variant="caption" className="text-center">
            {t("explore.no_results")}
          </AppText>
        </View>
      ) : null}

      <View className="absolute bottom-2 left-2 right-2 flex-row flex-wrap items-center gap-3">
        <Legend color="#52525B" label={t("explore.facilities")} />
        <Legend color="#059669" label={t("explore.camps")} />
        {usableBeacons.length > 0 ? <Legend color="#DC2626" label={t("sos.title")} /> : null}
        {hazards.length > 0 ? <Legend color="#D97706" label={t("tactical.road_blocks")} /> : null}
      </View>
    </View>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View className="flex-row items-center gap-1">
      <View className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
      <AppText variant="caption">{label}</AppText>
    </View>
  );
}

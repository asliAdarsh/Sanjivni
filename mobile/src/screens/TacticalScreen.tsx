import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Modal, Pressable, useColorScheme, View } from "react-native";
import { Lock, Radio, Route, Siren, Volume2, VolumeX, X } from "lucide-react-native";

import { AppText } from "../components/AppText";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import MapCanvas from "../components/MapCanvas";
import { ScreenScroll, SectionTitle } from "../components/Screen";
import { Segmented } from "../components/Segmented";
import { TextField } from "../components/TextField";
import { formatDistance } from "../lib/geo";
import { openDirectCall } from "../lib/sos";
import { API_URL, isApiConfigured, requireSupabase } from "../lib/supabase";
import { useAuthStore, isStaffRole } from "../store/useAuthStore";
import { useEffectiveLocation, useLocationStore } from "../store/useLocationStore";
import { useTacticalStore } from "../store/useTacticalStore";
import type { RoadKind, SosBeacon } from "../types";

interface RouteResult {
  distance_m: number;
  duration_s: number;
  detour_used: boolean;
  geojson: { geometry: { coordinates: Array<[number, number]> } };
}

const ROAD_KINDS: RoadKind[] = ["road_block", "landslide", "flood", "bridge_out"];

export default function TacticalScreen() {
  const { t } = useTranslation();
  const role = useAuthStore((state) => state.profile?.role);
  const profile = useAuthStore((state) => state.profile);
  const staff = isStaffRole(role);
  const location = useEffectiveLocation();
  const refreshLocation = useLocationStore((state) => state.refreshOnce);
  const beacons = useTacticalStore((state) => state.beacons);
  const roadBlocks = useTacticalStore((state) => state.roadBlocks);
  const loading = useTacticalStore((state) => state.loading);
  const load = useTacticalStore((state) => state.load);
  const acknowledge = useTacticalStore((state) => state.acknowledge);
  const resolve = useTacticalStore((state) => state.resolve);
  const soundEnabled = useTacticalStore((state) => state.soundEnabled);
  const setSoundEnabled = useTacticalStore((state) => state.setSoundEnabled);
  const [routeCoords, setRouteCoords] = useState<Array<[number, number]>>();
  const [routeInfo, setRouteInfo] = useState<RouteResult | null>(null);
  const [routing, setRouting] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [blockKind, setBlockKind] = useState<RoadKind>("road_block");
  const [blockRadius, setBlockRadius] = useState("500");
  const [blockSeverity, setBlockSeverity] = useState("3");
  const [blockNote, setBlockNote] = useState("");
  const [blockBusy, setBlockBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (staff) void load(location);
      void refreshLocation();
    }, [staff, load, location?.lat, location?.lng, refreshLocation]),
  );

  if (!staff) {
    return (
      <ScreenScroll>
        <Card className="items-center gap-2 py-10">
          <Lock size={24} color="#71717A" />
          <AppText variant="heading">{t("tactical.title")}</AppText>
          <AppText variant="caption" className="text-center">
            {t("errors.not_staff")}
          </AppText>
        </Card>
      </ScreenScroll>
    );
  }

  const center = location ?? { lat: 26.7677, lng: 75.8504 };

  const routeTo = async (beacon: SosBeacon) => {
    if (!isApiConfigured) {
      Alert.alert(t("tactical.route"), t("errors.not_configured"));
      return;
    }
    if (beacon.lat === null || beacon.lng === null) {
      Alert.alert(t("tactical.route"), t("errors.no_gps"));
      return;
    }
    setRouting(true);
    try {
      const point = location ?? (await refreshLocation());
      if (!point) throw new Error("no_gps");
      const params = new URLSearchParams({
        from_lat: String(point.lat),
        from_lng: String(point.lng),
        to_lat: String(beacon.lat),
        to_lng: String(beacon.lng),
      });
      const response = await fetch(`${API_URL}/api/route?${params.toString()}`);
      if (!response.ok) throw new Error(`route_${response.status}`);
      const result = (await response.json()) as RouteResult;
      setRouteInfo(result);
      setRouteCoords(result.geojson.geometry.coordinates);
    } catch {
      Alert.alert(t("tactical.route"), t("tactical.route_failed"));
    } finally {
      setRouting(false);
    }
  };

  const submitBlock = async () => {
    if (!profile) return;
    const point = location ?? (await refreshLocation());
    if (!point) {
      Alert.alert(t("tactical.report_block"), t("errors.no_gps"));
      return;
    }
    setBlockBusy(true);
    try {
      const client = requireSupabase();
      const { error } = await client.from("road_blocks").insert({
        kind: blockKind,
        description: blockNote.trim() || t(`roadKind.${blockKind}`),
        lat: point.lat,
        lng: point.lng,
        radius_m: Math.max(10, Math.min(20_000, Number(blockRadius) || 500)),
        severity: Math.max(1, Math.min(5, Number(blockSeverity) || 3)),
        active: true,
        created_by: profile.id,
      });
      if (error) throw error;
      setReportOpen(false);
      setBlockNote("");
      await load(point);
      Alert.alert(t("tactical.report_block"), t("tactical.reports_sent"));
    } catch {
      Alert.alert(t("tactical.report_block"), t("errors.generic"));
    } finally {
      setBlockBusy(false);
    }
  };

  const colorScheme = useColorScheme();

  return (
    <ScreenScroll>
      <View className="flex-row items-start justify-between">
        <View className="gap-1">
          <AppText variant="display">{t("tactical.title")}</AppText>
          <View className="flex-row items-center gap-2">
            <Badge tone={loading ? "low" : "stable"} label={loading ? t("tactical.connecting") : t("tactical.live")} />
            <Pressable
              onPress={() => setSoundEnabled(!soundEnabled)}
              className="flex-row items-center gap-1 rounded-pill border border-line px-2 py-0.5 dark:border-graphite"
            >
              {soundEnabled ? <Volume2 size={12} color="#71717A" /> : <VolumeX size={12} color="#71717A" />}
              <AppText variant="caption">
                {soundEnabled ? t("tactical.siren_on") : t("tactical.siren_off")}
              </AppText>
            </Pressable>
          </View>
        </View>
        <Button compact variant="ghost" title={t("tactical.report_block")} onPress={() => setReportOpen(true)} />
      </View>

      <MapCanvas
        center={{ lat: center.lat, lng: center.lng }}
        theme={colorScheme === "dark" ? "dark" : "light"}
        beacons={beacons}
        hazards={roadBlocks}
        route={routeCoords}
        height={320}
      />

      {routeInfo ? (
        <Card className="gap-1">
          <View className="flex-row items-start justify-between gap-2">
            <View className="flex-1 gap-1">
              <AppText variant="heading">
                {formatDistance(routeInfo.distance_m)} ·{" "}
                {Math.round(routeInfo.duration_s / 60)} {t("common.min_short")}
              </AppText>
              <AppText variant="caption">
                {routeInfo.detour_used
                  ? `${t("tactical.route")} · ${t("common.refresh")}`
                  : t("tactical.route")}
              </AppText>
            </View>
            <Pressable
              accessibilityLabel={t("explore.clear_route")}
              onPress={() => {
                setRouteCoords(undefined);
                setRouteInfo(null);
              }}
              className="p-1"
            >
              <X size={16} color="#71717A" />
            </Pressable>
          </View>
        </Card>
      ) : null}

      <SectionTitle
        title={`${t("tactical.active_beacons")} · ${beacons.length}`}
        action={<Radio size={14} color="#DC2626" />}
      />

      {beacons.length === 0 ? (
        <Card>
          <AppText variant="body">{t("tactical.no_beacons")}</AppText>
        </Card>
      ) : (
        beacons.map((beacon) => (
          <Card key={beacon.id} className="gap-2">
            <View className="flex-row items-start justify-between gap-2">
              <View className="flex-1 gap-1">
                <AppText variant="heading">
                  {beacon.profiles?.full_name || t("tactical.stranded")}
                </AppText>
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Badge tone={beacon.status} label={t(`sos.${beacon.status}`)} />
                  <Badge tone="neutral" label={t(`sosKind.${beacon.kind}`)} />
                  <AppText variant="caption">{formatDistance(beacon.distance_m)}</AppText>
                </View>
              </View>
              <Siren size={18} color="#DC2626" />
            </View>
            {beacon.message ? <AppText variant="caption">{beacon.message}</AppText> : null}
            <AppText variant="caption">
              {t("common.last_seen")}: {new Date(beacon.last_known_at ?? beacon.created_at).toLocaleTimeString()}
              {beacon.battery_level !== null ? ` · ${t("survival.battery")} ${Math.round(Number(beacon.battery_level))}%` : ""}
            </AppText>
            <View className="flex-row flex-wrap gap-2">
              <Button
                compact
                variant="danger"
                title={t("tactical.call")}
                onPress={() => {
                  if (!openDirectCall(beacon.profiles?.phone ?? null)) {
                    Alert.alert(t("tactical.call"), t("explore.no_phone"));
                  }
                }}
              />
              <Button
                compact
                variant="ghost"
                title={t("tactical.acknowledge")}
                onPress={() => void acknowledge(beacon.id)}
                disabled={beacon.status !== "active"}
              />
              <Button compact variant="subtle" title={t("tactical.resolve")} onPress={() => void resolve(beacon.id)} />
              <Button
                compact
                variant="subtle"
                title={t("tactical.route")}
                loading={routing}
                onPress={() => void routeTo(beacon)}
              />
            </View>
          </Card>
        ))
      )}

      <SectionTitle title={`${t("tactical.road_blocks")} · ${roadBlocks.length}`} />
      {roadBlocks.slice(0, 10).map((block) => (
        <Card key={block.id} className="gap-1">
          <View className="flex-row items-center justify-between">
            <AppText variant="heading" className="text-[14px]">
              {t(`roadKind.${block.kind}`)}
            </AppText>
            <Badge tone="low" label={`${block.radius_m} m`} />
          </View>
          <AppText variant="caption">{block.description || t("common.unknown")}</AppText>
          <AppText variant="caption">
            {block.lat.toFixed(4)}, {block.lng.toFixed(4)}
          </AppText>
        </Card>
      ))}

      <Modal visible={reportOpen} transparent animationType="slide" onRequestClose={() => setReportOpen(false)}>
        <View className="flex-1 justify-end bg-obsidian/60">
          <View className="gap-3 rounded-t-3xl bg-paper p-5 dark:bg-charcoal">
            <View className="flex-row items-center gap-2">
              <Route size={18} color="#D97706" />
              <AppText variant="title">{t("tactical.report_block")}</AppText>
            </View>
            <Segmented
              value={blockKind}
              onChange={setBlockKind}
              options={ROAD_KINDS.map((kind) => ({ value: kind, label: t(`roadKind.${kind}`) }))}
            />
            <View className="flex-row gap-2">
              <TextField
                className="flex-1"
                label={t("tactical.radius")}
                value={blockRadius}
                onChangeText={setBlockRadius}
                keyboardType="number-pad"
              />
              <TextField
                className="flex-1"
                label={t("tactical.severity")}
                value={blockSeverity}
                onChangeText={setBlockSeverity}
                keyboardType="number-pad"
              />
            </View>
            <TextField label={t("tactical.description")} value={blockNote} onChangeText={setBlockNote} multiline />
            <View className="flex-row gap-2">
              <Button className="flex-1" variant="ghost" title={t("common.cancel")} onPress={() => setReportOpen(false)} />
              <Button className="flex-1" title={t("tactical.submit_report")} loading={blockBusy} onPress={() => void submitBlock()} />
            </View>
          </View>
        </View>
      </Modal>
    </ScreenScroll>
  );
}

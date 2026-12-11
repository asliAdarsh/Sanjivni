import * as Haptics from "expo-haptics";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Modal, Pressable, ScrollView, useColorScheme, View } from "react-native";
import { MapPin, Navigation, Phone, TriangleAlert, X } from "lucide-react-native";

import { AppText } from "../components/AppText";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ChipScroller } from "../components/ChipScroller";
import MapCanvas from "../components/MapCanvas";
import { Screen } from "../components/Screen";
import { Segmented } from "../components/Segmented";
import { TextField } from "../components/TextField";
import { bearingDegrees, compassLabel, formatDistance, formatDuration, haversineM } from "../lib/geo";
import { getRoute, type RouteResult } from "../lib/routes";
import { submitCommunityReport, type CommunityReportType } from "../lib/reports";
import { openDirectCall } from "../lib/sos";
import { requireSupabase, supabase } from "../lib/supabase";
import { resolveTheme } from "../lib/theme";
import { useAuthStore } from "../store/useAuthStore";
import { useExploreStore } from "../store/useExploreStore";
import {
  currentEffectiveLocation,
  useEffectiveLocation,
  useLocationStore,
} from "../store/useLocationStore";
import { useNetworkStore } from "../store/useNetworkStore";
import { useSettingsStore } from "../store/useSettingsStore";
import type { Camp, Facility, OperationalStatus } from "../types";

type TypeFilter = "all" | "care" | "pharmacy" | "shelter" | "camp" | "services";

export default function ExploreScreen() {
  const { t } = useTranslation();
  const system = useColorScheme();
  const theme = useSettingsStore((state) => state.theme);
  const scheme = resolveTheme(theme, system);
  const location = useEffectiveLocation();
  const startLocation = useLocationStore((state) => state.start);
  const refreshLocation = useLocationStore((state) => state.refreshOnce);
  const online = useNetworkStore((state) => state.online);
  const profile = useAuthStore((state) => state.profile);
  const {
    facilities,
    camps,
    adminUnits,
    meta,
    syncing,
    error,
    searchResults,
    filter,
    query,
    hydrate,
    sync,
    syncCamps,
    setFilter,
    setQuery,
    clearError,
  } = useExploreStore();

  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [selectedFacility, setSelectedFacility] = useState<Facility | null>(null);
  const [selectedCamp, setSelectedCamp] = useState<Camp | null>(null);
  const [searchText, setSearchText] = useState(query);
  const [reportTarget, setReportTarget] = useState<Facility | null>(null);
  const [communityOpen, setCommunityOpen] = useState(false);
  const [communityType, setCommunityType] = useState<CommunityReportType>("road_block");
  const [communityNote, setCommunityNote] = useState("");
  const [communityFacilityId, setCommunityFacilityId] = useState<string | null>(null);
  const [communityBusy, setCommunityBusy] = useState(false);
  const [routeInfo, setRouteInfo] = useState<RouteResult | null>(null);
  const [routeCoords, setRouteCoords] = useState<Array<[number, number]> | undefined>();
  const [routeMode, setRouteMode] = useState<"road" | "direct">("road");
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeTargetLabel, setRouteTargetLabel] = useState("");
  const [routeTargetId, setRouteTargetId] = useState<string | null>(null);
  const lastCampSync = useRef(0);
  const campRefreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const handledCampRoute = useRef<string | null>(null);
  const { campRoute } = useLocalSearchParams<{ campRoute?: string }>();
  const router = useRouter();

  useEffect(() => {
    hydrate();
    void startLocation();
  }, [hydrate, startLocation]);

  useFocusEffect(
    useCallback(() => {
      void refreshLocation();
      const point = currentEffectiveLocation();
      if (point && Date.now() - lastCampSync.current > 15_000) {
        lastCampSync.current = Date.now();
        void syncCamps(point.lat, point.lng);
      }
    }, [refreshLocation, syncCamps]),
  );

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    const channel = client
      .channel("explore-camps")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "camps" },
        () => {
          clearTimeout(campRefreshTimer.current);
          campRefreshTimer.current = setTimeout(() => {
            const point = currentEffectiveLocation();
            if (point) void useExploreStore.getState().syncCamps(point.lat, point.lng);
          }, 400);
        },
      )
      .subscribe();
    return () => {
      clearTimeout(campRefreshTimer.current);
      void client.removeChannel(channel);
    };
  }, []);


  const center = location ?? { lat: 26.7677, lng: 75.8504, source: "demo" as const };

  const filteredFacilities = useMemo(() => {
    const source = searchResults ?? facilities;
    return source.filter((facility) => {
      if (filter.adm1 && facility.adm1_pcode !== filter.adm1) return false;
      if (filter.adm2 && facility.adm2_pcode !== filter.adm2) return false;
      if (filter.adm3 && facility.adm3_pcode !== filter.adm3) return false;
      if (typeFilter === "all") return true;
      if (typeFilter === "care")
        return (
          facility.type === "hospital" ||
          facility.type === "clinic" ||
          facility.type === "health_post"
        );
      if (typeFilter === "pharmacy")
        return facility.type === "pharmacy" || facility.type === "doctors";
      if (typeFilter === "shelter")
        return facility.type === "shelter" || facility.type === "assembly_point";
      if (typeFilter === "services")
        return (
          facility.type === "police_station" ||
          facility.type === "bus_station" ||
          facility.type === "train_station" ||
          facility.type === "fire_station"
        );
      return false;
    });
  }, [searchResults, facilities, filter, typeFilter]);

  const visibleFacilities = useMemo(
    () =>
      filteredFacilities
        .map((facility) => ({
          ...facility,
          distance_m: haversineM(center, { lat: facility.lat, lng: facility.lng }),
        }))
        .sort((a, b) => (a.distance_m ?? 0) - (b.distance_m ?? 0)),
    [filteredFacilities, center],
  );

  const filteredCamps = useMemo(
    () =>
      (typeFilter === "all" || typeFilter === "camp" ? camps : []).filter((camp) => {
        if (filter.adm1 && camp.adm1_pcode !== filter.adm1) return false;
        if (filter.adm2 && camp.adm2_pcode !== filter.adm2) return false;
        if (filter.adm3 && camp.adm3_pcode !== filter.adm3) return false;
        if (searchText.trim().length >= 2) {
          const needle = searchText.trim().toLowerCase();
          if (!camp.name.toLowerCase().includes(needle)) return false;
        }
        return true;
      }),
    [camps, filter, typeFilter, searchText],
  );

  const visibleCamps = useMemo(
    () =>
      filteredCamps
        .map((camp) => ({
          ...camp,
          distance_m: haversineM(center, { lat: camp.lat, lng: camp.lng }),
        }))
        .sort((a, b) => (a.distance_m ?? 0) - (b.distance_m ?? 0)),
    [filteredCamps, center],
  );

  const selectedTarget = selectedFacility ?? selectedCamp;
  const selectedDistance = selectedTarget
    ? haversineM(center, { lat: selectedTarget.lat, lng: selectedTarget.lng })
    : null;

  const clearSelection = () => {
    setSelectedFacility(null);
    setSelectedCamp(null);
  };

  const clearRoute = () => {
    setRouteInfo(null);
    setRouteCoords(undefined);
    setRouteMode("road");
    setRouteTargetLabel("");
    setRouteTargetId(null);
  };

  const selectFacility = (facility: Facility) => {
    if (routeTargetId !== facility.id) clearRoute();
    setSelectedCamp(null);
    setSelectedFacility(facility);
  };

  const selectCamp = (camp: Camp) => {
    if (routeTargetId !== camp.id) clearRoute();
    setSelectedFacility(null);
    setSelectedCamp(camp);
  };

  const syncNow = async () => {
    if (!online) {
      Alert.alert(t("explore.sync"), t("errors.network"));
      return;
    }
    await sync(center.lat, center.lng, true);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const unitsAt = (level: 1 | 2 | 3) => adminUnits.filter((unit) => unit.level === level);

  const submitFacilityReport = async (status: OperationalStatus, note: string) => {
    if (!reportTarget || !profile) return;
    try {
      const client = requireSupabase();
      const { error: reportError } = await client.from("facility_reports").insert({
        facility_id: reportTarget.id,
        reported_by: profile.id,
        status,
        note: note.trim() || null,
      });
      if (reportError) throw reportError;
      useExploreStore.setState({
        facilities: useExploreStore
          .getState()
          .facilities.map((facility) =>
            facility.id === reportTarget.id ? { ...facility, operational_status: status } : facility,
          ),
      });
      setReportTarget(null);
      Alert.alert(t("reports.report_facility"), t("reports.thanks"));
    } catch (reportError) {
      Alert.alert(
        t("errors.generic"),
        reportError instanceof Error ? reportError.message : t("errors.generic"),
      );
    }
  };

  const openCommunityReport = (preferredFacility: Facility | null = selectedFacility) => {
    setCommunityType(preferredFacility ? "closed_facility" : "road_block");
    setCommunityFacilityId(preferredFacility?.id ?? visibleFacilities[0]?.id ?? null);
    setCommunityNote("");
    setCommunityOpen(true);
  };

  const submitCommunity = async () => {
    const point = location ?? (await refreshLocation());
    if (!point) {
      Alert.alert(t("explore.report_hazard"), t("errors.no_gps"));
      return;
    }
    if (communityType === "closed_facility" && !communityFacilityId) {
      Alert.alert(t("explore.report_hazard"), t("explore.select_facility"));
      return;
    }
    setCommunityBusy(true);
    const result = await submitCommunityReport({
      type: communityType,
      lat: point.lat,
      lng: point.lng,
      note: communityNote,
      facilityId: communityFacilityId,
    }, online);
    setCommunityBusy(false);

    if (result.status === "error") {
      Alert.alert(
        t("explore.report_hazard"),
        result.error === "facility_required"
          ? t("explore.select_facility")
          : t("errors.generic"),
      );
      return;
    }

    if (result.status === "sent" && communityType === "closed_facility" && communityFacilityId) {
      useExploreStore.setState({
        facilities: useExploreStore
          .getState()
          .facilities.map((facility) =>
            facility.id === communityFacilityId
              ? { ...facility, operational_status: "closed" }
              : facility,
          ),
      });
    }

    setCommunityOpen(false);
    Alert.alert(
      t("explore.report_hazard"),
      result.status === "queued" ? t("explore.report_queued") : t("explore.report_submitted"),
    );
  };

  const requestRoute = async (targetArg?: Facility | Camp) => {
    const target = targetArg ?? selectedTarget;
    if (!target) return;
    const point = location ?? (await refreshLocation());
    if (!point) {
      Alert.alert(t("explore.get_route"), t("errors.no_gps"));
      return;
    }
    setRouteLoading(true);
    try {
      const result = await getRoute(
        { lat: point.lat, lng: point.lng },
        { lat: target.lat, lng: target.lng },
        online,
        "driving",
      );
      setRouteInfo(result);
      setRouteCoords(result.coordinates);
      setRouteMode(result.mode);
      setRouteTargetLabel(
        "name_en" in target ? target.name_en : target.name,
      );
      setRouteTargetId(target.id);
      await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } finally {
      setRouteLoading(false);
    }
  };

  useEffect(() => {
    const id = typeof campRoute === "string" && campRoute ? campRoute : null;
    if (!id) {
      handledCampRoute.current = null;
      return;
    }
    if (handledCampRoute.current === id) return;
    const camp = camps.find((item) => item.id === id);
    if (!camp) return;
    handledCampRoute.current = id;
    setFilter({ adm1: null, adm2: null, adm3: null });
    setTypeFilter("all");
    setSelectedFacility(null);
    setSelectedCamp(camp);
    void requestRoute(camp);
    router.setParams({ campRoute: "" });
    // requestRoute is stable enough for this one-shot navigation intent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campRoute, camps, router]);

  const routeLabel = routeInfo
    ? routeInfo.mode === "direct"
      ? t("explore.route_direct")
      : routeInfo.cached
        ? t("explore.route_cached")
        : t("explore.route_live")
    : null;

  return (
    <Screen>
      <ScrollView contentContainerClassName="gap-3 pb-28" showsVerticalScrollIndicator={false}>
        <View className="gap-2 px-4 pt-3">
          <View className="flex-row items-end justify-between">
            <View>
              <AppText variant="title">{t("explore.title")}</AppText>
              <AppText variant="caption">
                {meta
                  ? `${meta.cache_hit ? t("explore.cached") : t("explore.live")} · ${meta.facility_count} ${t("explore.facilities")} · ${meta.camp_count} ${t("explore.camps")}`
                  : `${facilities.length} ${t("explore.facilities")} · ${camps.length} ${t("explore.camps")}`}
              </AppText>
            </View>
            <Badge
              tone={online ? "stable" : "low"}
              label={online ? t("common.online") : t("common.offline")}
            />
          </View>
          <TextField
            placeholder={t("explore.search_placeholder")}
            value={searchText}
            onChangeText={(value) => {
              setSearchText(value);
              void setQuery(value);
            }}
          />
          <ChipScroller
            value={typeFilter}
            onChange={setTypeFilter}
            options={[
              { value: "all", label: t("common.all") },
              { value: "care", label: t("facilityTypes.hospital") },
              { value: "pharmacy", label: t("facilityTypes.pharmacy") },
              { value: "shelter", label: t("facilityTypes.shelter") },
              { value: "services", label: t("explore.services") },
              { value: "camp", label: t("explore.camps") },
            ]}
          />
          <View className="flex-row items-center justify-between">
            <Button
              compact
              variant="ghost"
              title={syncing ? t("explore.syncing") : t("explore.sync")}
              onPress={() => void syncNow()}
              loading={syncing}
            />
            <AppText variant="caption">
              {meta
                ? `${t("explore.last_sync")}: ${new Date(meta.fetched_at).toLocaleTimeString()}`
                : ""}
            </AppText>
          </View>
          {adminUnits.length > 0 ? (
            <Card className="gap-2 p-3">
              <AppText variant="label">{t("explore.drilldown")}</AppText>
              {([1, 2, 3] as const).map((level) => {
                const options = unitsAt(level);
                if (options.length === 0) return null;
                const activePcode =
                  level === 1 ? filter.adm1 : level === 2 ? filter.adm2 : filter.adm3;
                const setLevel = (pcode: string | null) => {
                  if (level === 1) setFilter({ adm1: pcode, adm2: null, adm3: null });
                  if (level === 2) setFilter({ adm2: pcode, adm3: null });
                  if (level === 3) setFilter({ adm3: pcode });
                };
                return (
                  <View key={level} className="gap-1">
                    <AppText variant="caption">
                      {level === 1
                        ? t("explore.province")
                        : level === 2
                          ? t("explore.district")
                          : t("explore.municipality")}
                    </AppText>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerClassName="gap-1.5"
                    >
                      <Pressable
                        onPress={() => setLevel(null)}
                        className={`shrink-0 rounded-pill border px-3 py-1 ${
                          activePcode === null
                            ? "border-ink bg-ink dark:border-chalk dark:bg-chalk"
                            : "border-line dark:border-graphite"
                        }`}
                      >
                        <AppText
                          variant="caption"
                          numberOfLines={1}
                          className={activePcode === null ? "text-paper dark:text-obsidian" : ""}
                        >
                          {t("explore.all_areas")}
                        </AppText>
                      </Pressable>
                      {options.map((unit) => {
                        const active = activePcode === unit.pcode;
                        return (
                          <Pressable
                            key={unit.pcode}
                            onPress={() => setLevel(unit.pcode)}
                            className={`shrink-0 rounded-pill border px-3 py-1 ${
                              active
                                ? "border-ink bg-ink dark:border-chalk dark:bg-chalk"
                                : "border-line dark:border-graphite"
                            }`}
                          >
                            <AppText
                              variant="caption"
                              numberOfLines={1}
                              className={active ? "text-paper dark:text-obsidian" : ""}
                            >
                              {unit.name_en}
                            </AppText>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  </View>
                );
              })}
            </Card>
          ) : null}
          {error ? (
            <Pressable onPress={clearError}>
              <Badge tone="critical" label={t("errors.sync_failed")} className="self-start" />
            </Pressable>
          ) : null}
        </View>

        <View className="px-4">
          <Card className="gap-2 p-3">
            <View className="flex-row items-center justify-between">
              <AppText variant="label">{t("explore.map_data")}</AppText>
              <Badge
                tone={online ? "stable" : "low"}
                label={online ? t("explore.live_stream") : t("explore.cached")}
              />
            </View>
            <AppText variant="caption">
              {t("explore.map_cache_hint", { count: facilities.length + camps.length })}
            </AppText>
            <Button
              compact
              variant="ghost"
              title={t("explore.report_hazard")}
              onPress={() => openCommunityReport()}
            />
          </Card>
        </View>

        <View className="px-4">
          <MapCanvas
            center={{ lat: center.lat, lng: center.lng }}
            theme={scheme}
            facilities={filteredFacilities}
            camps={filteredCamps}
            height={300}
            route={routeCoords}
            routeMode={routeMode}
            onSelectFacility={selectFacility}
            onSelectCamp={selectCamp}
          />
        </View>

        {routeInfo ? (
          <RouteSummaryCard
            route={routeInfo}
            label={routeLabel ?? ""}
            target={routeTargetLabel}
            onClear={clearRoute}
          />
        ) : null}

        <View className="gap-2 px-4">
          <View className="flex-row items-center justify-between">
            <AppText variant="label">
              {t("explore.nearby")} · {visibleFacilities.length + visibleCamps.length}
            </AppText>
            {location?.source === "demo" ? (
              <Badge tone="low" label={t("demo.banner")} />
            ) : null}
          </View>

          {visibleCamps.slice(0, 30).map((camp) => (
            <Pressable key={camp.id} onPress={() => selectCamp(camp)}>
              <Card className="gap-1.5">
                <View className="flex-row items-center justify-between">
                  <AppText variant="heading" className="flex-1" numberOfLines={1}>
                    {camp.name}
                  </AppText>
                  <AppText variant="caption">{formatDistance(camp.distance_m)}</AppText>
                </View>
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Badge tone="stable" label={t(`campKinds.${camp.kind}`)} />
                  <Badge tone="neutral" label={`${t("camp.sheltered")} ${camp.sheltered_count}`} />
                  {camp.board
                    ? Object.entries(camp.board)
                        .filter(([, entry]) => entry && entry.status !== "stable")
                        .slice(0, 2)
                        .map(([pillar, entry]) => (
                          <Badge
                            key={pillar}
                            tone={entry?.status ?? "stable"}
                            label={t(`pillar.${pillar}`)}
                          />
                        ))
                    : null}
                </View>
                <View className="flex-row items-center gap-1.5">
                  <MapPin size={12} color="#71717A" />
                  <AppText variant="caption" className="flex-1" numberOfLines={1}>
                    {camp.notes ?? `${camp.lat.toFixed(4)}, ${camp.lng.toFixed(4)}`}
                  </AppText>
                </View>
              </Card>
            </Pressable>
          ))}

          {visibleFacilities.slice(0, 80).map((facility) => (
            <Pressable key={facility.id} onPress={() => selectFacility(facility)}>
              <Card className="gap-1.5">
                <View className="flex-row items-center justify-between">
                  <AppText variant="heading" className="flex-1" numberOfLines={1}>
                    {facility.name_en}
                  </AppText>
                  <AppText variant="caption">{formatDistance(facility.distance_m)}</AppText>
                </View>
                {facility.name_local ? (
                  <AppText variant="caption" numberOfLines={1}>
                    {facility.name_local}
                  </AppText>
                ) : null}
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Badge tone="neutral" label={t(`facilityTypes.${facility.type}`)} />
                  <Badge
                    tone={facility.operational_status}
                    label={t(`status.${facility.operational_status}`)}
                  />
                  {facility.beds_available !== null ? (
                    <Badge
                      tone="stable"
                      label={`${facility.beds_available} ${t("explore.beds_available")}`}
                    />
                  ) : null}
                </View>
                <View className="flex-row items-center gap-1.5">
                  <Phone size={12} color="#71717A" />
                  <AppText variant="caption" className="flex-1" numberOfLines={1}>
                    {facility.phone ?? facility.address ?? t("common.unknown")}
                  </AppText>
                </View>
              </Card>
            </Pressable>
          ))}

          {visibleFacilities.length === 0 && visibleCamps.length === 0 ? (
            <Card>
              <AppText variant="body">{t("explore.no_results")}</AppText>
            </Card>
          ) : null}
        </View>

        <FacilityDetailSheet
          facility={selectedFacility}
          camp={selectedCamp}
          distance={selectedDistance}
          route={routeInfo}
          routeLabel={routeLabel}
          routeLoading={routeLoading}
          onRoute={() => void requestRoute()}
          onClose={clearSelection}
          onCall={() => {
            const phone = selectedFacility?.phone ?? selectedCamp?.contact_phone ?? null;
            if (!openDirectCall(phone)) {
              Alert.alert(t("explore.call"), t("explore.no_phone"));
            }
          }}
          onReportFacility={() => {
            if (!selectedFacility) return;
            const target = selectedFacility;
            clearSelection();
            setReportTarget(target);
          }}
          onReportHazard={() => {
            const facility = selectedFacility;
            clearSelection();
            openCommunityReport(facility);
          }}
        />

        <ReportFacilityModal
          facility={reportTarget}
          onClose={() => setReportTarget(null)}
          onSubmit={submitFacilityReport}
        />

        <CommunityReportModal
          visible={communityOpen}
          type={communityType}
          note={communityNote}
          facilityId={communityFacilityId}
          facilities={visibleFacilities}
          busy={communityBusy}
          onType={setCommunityType}
          onNote={setCommunityNote}
          onFacility={setCommunityFacilityId}
          onClose={() => setCommunityOpen(false)}
          onSubmit={() => void submitCommunity()}
        />
      </ScrollView>
    </Screen>
  );
}

function RouteSummaryCard({
  route,
  label,
  target,
  onClear,
}: {
  route: RouteResult;
  label: string;
  target: string;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View className="px-4">
      <Card className="gap-1 p-3">
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-1 gap-1">
            <Badge tone={route.mode === "direct" ? "low" : "stable"} label={label} />
            {target ? (
              <AppText variant="caption" numberOfLines={1}>
                {target}
              </AppText>
            ) : null}
          </View>
          <Pressable onPress={onClear} accessibilityLabel={t("explore.clear_route")} className="p-1">
            <X size={16} color="#71717A" />
          </Pressable>
        </View>
        <View className="flex-row items-center justify-between">
          <AppText variant="caption">
            {formatDistance(route.distance_m)}
            {route.duration_s > 0
              ? ` · ${Math.round(route.duration_s / 60)} ${t("common.min_short")}`
              : ` · ${t("explore.bearing")} ${compassLabel(route.bearing ?? 0)} ${Math.round(
                  route.bearing ?? 0,
                )}°`}
          </AppText>
        </View>
        <AppText variant="caption">
          {route.mode === "direct" ? t("explore.route_direct") : t("explore.eta")}
        </AppText>
      </Card>
    </View>
  );
}

function FacilityDetailSheet({
  facility,
  camp,
  distance,
  route,
  routeLabel,
  routeLoading,
  onRoute,
  onClose,
  onCall,
  onReportFacility,
  onReportHazard,
}: {
  facility: Facility | null;
  camp: Camp | null;
  distance: number | null;
  route: RouteResult | null;
  routeLabel: string | null;
  routeLoading: boolean;
  onRoute: () => void;
  onClose: () => void;
  onCall: () => void;
  onReportFacility: () => void;
  onReportHazard: () => void;
}) {
  const { t } = useTranslation();
  const target = facility ?? camp;
  if (!target) return null;
  const boardEntries = camp ? Object.entries(camp.board ?? {}) : [];

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-obsidian/60">
        <View className="max-h-[80%] rounded-t-3xl bg-paper p-5 dark:bg-charcoal">
          <ScrollView contentContainerClassName="gap-3" showsVerticalScrollIndicator={false}>
            <View className="flex-row items-start justify-between gap-2">
              <View className="flex-1 gap-1">
                <AppText variant="title">{facility?.name_en ?? camp?.name}</AppText>
                {facility?.name_local ? (
                  <AppText variant="caption">{facility.name_local}</AppText>
                ) : null}
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Badge
                    tone={facility?.operational_status ?? "stable"}
                    label={t(`status.${facility?.operational_status ?? "active"}`)}
                  />
                  <Badge
                    tone="neutral"
                    label={
                      facility
                        ? t(`facilityTypes.${facility.type}`)
                        : t(`campKinds.${camp?.kind ?? "relief"}`)
                    }
                  />
                  <AppText variant="caption">{formatDistance(distance)}</AppText>
                </View>
              </View>
              <Pressable onPress={onClose} accessibilityLabel={t("common.close")}>
                <X size={18} color="#71717A" />
              </Pressable>
            </View>

            {facility?.address ? <AppText variant="caption">{facility.address}</AppText> : null}
            {camp ? (
              <AppText variant="caption">
                {t("camp.sheltered")}: {camp.sheltered_count}
                {camp.capacity ? ` / ${camp.capacity}` : ""}
              </AppText>
            ) : null}

            {camp ? (
              <View className="gap-1.5">
                <AppText variant="label">{t("explore.camp_needs")}</AppText>
                {boardEntries.length > 0 ? (
                  <View className="flex-row flex-wrap gap-1.5">
                    {boardEntries.map(([pillar, entry]) => (
                      <Badge
                        key={pillar}
                        tone={entry?.status ?? "stable"}
                        label={`${t(`pillar.${pillar}`)}: ${
                          entry?.hours_left !== null && entry?.hours_left !== undefined
                            ? formatDuration(entry.hours_left)
                            : t(`status.${entry?.status ?? "stable"}`)
                        }`}
                      />
                    ))}
                  </View>
                ) : (
                  <AppText variant="caption">{t("explore.no_camp_needs")}</AppText>
                )}
              </View>
            ) : null}

            {route ? (
              <View className="gap-1 rounded-xl border border-line p-3 dark:border-graphite">
                <View className="flex-row items-center justify-between">
                  <Badge tone={route.mode === "direct" ? "low" : "stable"} label={routeLabel ?? ""} />
                  <AppText variant="caption">
                    {formatDistance(route.distance_m)}
                    {route.duration_s > 0
                      ? ` · ${Math.round(route.duration_s / 60)} ${t("common.min_short")}`
                      : ` · ${t("explore.bearing")} ${compassLabel(route.bearing ?? 0)} ${Math.round(
                          route.bearing ?? 0,
                        )}°`}
                  </AppText>
                </View>
              </View>
            ) : null}

            <View className="flex-row gap-2">
              <Button
                className="flex-1"
                title={t("explore.get_route")}
                loading={routeLoading}
                onPress={onRoute}
              />
              <Button className="flex-1" variant="ghost" title={t("explore.call")} onPress={onCall} />
            </View>
            <View className="flex-row gap-2">
              {facility ? (
                <Button
                  className="flex-1"
                  variant="subtle"
                  title={t("explore.facility_reports")}
                  onPress={onReportFacility}
                />
              ) : null}
              <Button
                className="flex-1"
                variant="subtle"
                title={t("explore.report_hazard")}
                onPress={onReportHazard}
              />
            </View>
            <View className="flex-row items-center gap-1">
              <Navigation size={12} color="#71717A" />
              <AppText variant="caption">
                {t("explore.route_distance")} · {formatDistance(distance)}
              </AppText>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function CommunityReportModal({
  visible,
  type,
  note,
  facilityId,
  facilities,
  busy,
  onType,
  onNote,
  onFacility,
  onClose,
  onSubmit,
}: {
  visible: boolean;
  type: CommunityReportType;
  note: string;
  facilityId: string | null;
  facilities: Facility[];
  busy: boolean;
  onType: (type: CommunityReportType) => void;
  onNote: (note: string) => void;
  onFacility: (id: string | null) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-obsidian/60">
        <View className="max-h-[85%] rounded-t-3xl bg-paper p-5 dark:bg-charcoal">
          <ScrollView contentContainerClassName="gap-3" showsVerticalScrollIndicator={false}>
            <View className="flex-row items-center gap-2">
              <TriangleAlert size={18} color="#D97706" />
              <AppText variant="title">{t("explore.report_hazard")}</AppText>
            </View>
            <AppText variant="label">{t("explore.report_type")}</AppText>
            <ChipScroller
              value={type}
              onChange={onType}
              options={[
                { value: "road_block", label: t("explore.report_road_block") },
                { value: "landslide", label: t("explore.report_landslide") },
                { value: "closed_facility", label: t("explore.report_closed_facility") },
              ]}
            />
            {type === "closed_facility" ? (
              <View className="gap-1.5">
                <AppText variant="label">{t("explore.facility_reports")}</AppText>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-1.5">
                  {facilities.slice(0, 20).map((facility) => {
                    const active = facilityId === facility.id;
                    return (
                      <Pressable
                        key={facility.id}
                        onPress={() => onFacility(facility.id)}
                        className={`shrink-0 rounded-pill border px-3 py-1 ${
                          active
                            ? "border-ink bg-ink dark:border-chalk dark:bg-chalk"
                            : "border-line dark:border-graphite"
                        }`}
                      >
                        <AppText
                          variant="caption"
                          numberOfLines={1}
                          className={active ? "text-paper dark:text-obsidian" : ""}
                        >
                          {facility.name_en}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                {facilities.length === 0 ? (
                  <AppText variant="caption">{t("explore.no_results")}</AppText>
                ) : null}
              </View>
            ) : null}
            <TextField
              label={t("explore.report_note")}
              value={note}
              onChangeText={onNote}
              multiline
              placeholder={t("explore.report_note")}
            />
            <View className="flex-row gap-2">
              <Button className="flex-1" variant="ghost" title={t("common.cancel")} onPress={onClose} />
              <Button
                className="flex-1"
                title={t("tactical.submit_report")}
                loading={busy}
                onPress={onSubmit}
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function ReportFacilityModal({
  facility,
  onClose,
  onSubmit,
}: {
  facility: Facility | null;
  onClose: () => void;
  onSubmit: (status: OperationalStatus, note: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<OperationalStatus>("closed");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setStatus("closed");
    setNote("");
  }, [facility?.id]);

  return (
    <Modal visible={Boolean(facility)} transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-obsidian/60">
        <View className="gap-3 rounded-t-3xl bg-paper p-5 dark:bg-charcoal">
          <AppText variant="title">{t("reports.report_facility")}</AppText>
          <AppText variant="caption">{facility?.name_en}</AppText>
          <Segmented
            value={status}
            onChange={setStatus}
            options={[
              { value: "closed", label: t("reports.report_closed") },
              { value: "open", label: t("reports.report_open") },
            ]}
          />
          <TextField label={t("reports.note")} value={note} onChangeText={setNote} multiline />
          <View className="flex-row gap-2">
            <Button className="flex-1" variant="ghost" title={t("common.cancel")} onPress={onClose} />
            <Button
              className="flex-1"
              title={t("reports.submit")}
              loading={busy}
              onPress={async () => {
                setBusy(true);
                await onSubmit(status, note);
                setBusy(false);
              }}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

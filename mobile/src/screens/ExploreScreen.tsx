import * as Haptics from "expo-haptics";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Modal, Pressable, ScrollView, useColorScheme, View } from "react-native";
import { MapPin, Phone, X } from "lucide-react-native";

import { AppText } from "../components/AppText";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import MapCanvas from "../components/MapCanvas";
import { Screen } from "../components/Screen";
import { Segmented } from "../components/Segmented";
import { TextField } from "../components/TextField";
import { isExpoGo } from "../lib/environment";
import { formatDistance, haversineM } from "../lib/geo";
import { openDirectCall } from "../lib/sos";
import { requireSupabase } from "../lib/supabase";
import { resolveTheme } from "../lib/theme";
import { useAuthStore } from "../store/useAuthStore";
import { useExploreStore } from "../store/useExploreStore";
import { useEffectiveLocation, useLocationStore } from "../store/useLocationStore";
import { useNetworkStore } from "../store/useNetworkStore";
import { useOfflineMapStore } from "../store/useOfflineMapStore";
import { useSettingsStore } from "../store/useSettingsStore";
import type { Camp, Facility, OperationalStatus } from "../types";

type TypeFilter = "all" | "care" | "pharmacy" | "shelter" | "camp";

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
    setFilter,
    setQuery,
    clearError,
  } = useExploreStore();

  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [selectedFacility, setSelectedFacility] = useState<Facility | null>(null);
  const [selectedCamp, setSelectedCamp] = useState<Camp | null>(null);
  const [searchText, setSearchText] = useState(query);
  const [reportTarget, setReportTarget] = useState<Facility | null>(null);
  const offlineEntries = useOfflineMapStore((state) => state.entries);
  const offlineBytes = useOfflineMapStore((state) => state.totalBytes);
  const offlineDownloading = useOfflineMapStore((state) => state.downloading);
  const offlinePercentage = useOfflineMapStore((state) => state.percentage);
  const refreshOffline = useOfflineMapStore((state) => state.refresh);
  const downloadOffline = useOfflineMapStore((state) => state.download);
  const clearOffline = useOfflineMapStore((state) => state.clear);

  useEffect(() => {
    hydrate();
    void startLocation();
    void refreshOffline();
  }, [hydrate, startLocation, refreshOffline]);

  useFocusEffect(
    useCallback(() => {
      void refreshLocation();
    }, [refreshLocation]),
  );

  const center = location ?? { lat: 26.7677, lng: 75.8504, source: "demo" as const };

  const visibleFacilities = useMemo(() => {
    const source = searchResults ?? facilities;
    return source
      .filter((facility) => {
        if (filter.adm1 && facility.adm1_pcode !== filter.adm1) return false;
        if (filter.adm2 && facility.adm2_pcode !== filter.adm2) return false;
        if (filter.adm3 && facility.adm3_pcode !== filter.adm3) return false;
        if (typeFilter === "all") return true;
        if (typeFilter === "care") return facility.type === "hospital" || facility.type === "clinic" || facility.type === "health_post";
        if (typeFilter === "pharmacy") return facility.type === "pharmacy" || facility.type === "doctors";
        if (typeFilter === "shelter")
          return facility.type === "shelter" || facility.type === "assembly_point";
        return false;
      })
      .map((facility) => ({
        ...facility,
        distance_m: haversineM(center, { lat: facility.lat, lng: facility.lng }),
      }))
      .sort((a, b) => (a.distance_m ?? 0) - (b.distance_m ?? 0));
  }, [searchResults, facilities, filter, typeFilter, center]);

  const visibleCamps = useMemo(
    () =>
      (typeFilter === "all" || typeFilter === "camp" ? camps : [])
        .filter((camp) => {
          if (filter.adm1 && camp.adm1_pcode !== filter.adm1) return false;
          if (filter.adm2 && camp.adm2_pcode !== filter.adm2) return false;
          if (filter.adm3 && camp.adm3_pcode !== filter.adm3) return false;
          if (searchText.trim().length >= 2) {
            const needle = searchText.trim().toLowerCase();
            if (!camp.name.toLowerCase().includes(needle)) return false;
          }
          return true;
        })
        .map((camp) => ({
          ...camp,
          distance_m: haversineM(center, { lat: camp.lat, lng: camp.lng }),
        }))
        .sort((a, b) => (a.distance_m ?? 0) - (b.distance_m ?? 0)),
    [camps, filter, typeFilter, center],
  );

  const syncNow = async () => {
    if (!online) {
      Alert.alert(t("explore.sync"), t("errors.network"));
      return;
    }
    await sync(center.lat, center.lng, true);
    await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const unitsAt = (level: 1 | 2 | 3) => adminUnits.filter((unit) => unit.level === level);

  const submitReport = async (status: OperationalStatus, note: string) => {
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
      Alert.alert(t("errors.generic"), reportError instanceof Error ? reportError.message : t("errors.generic"));
    }
  };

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
            <Badge tone={online ? "stable" : "low"} label={online ? t("common.online") : t("common.offline")} />
          </View>
          <TextField
            placeholder={t("explore.search_placeholder")}
            value={searchText}
            onChangeText={(value) => {
              setSearchText(value);
              void setQuery(value);
            }}
          />
          <View className="flex-row items-center gap-2">
            <Segmented
              className="flex-1"
              value={typeFilter}
              onChange={setTypeFilter}
              options={[
                { value: "all", label: t("common.all") },
                { value: "care", label: t("facilityTypes.hospital") },
                { value: "pharmacy", label: t("facilityTypes.pharmacy") },
                { value: "shelter", label: t("facilityTypes.shelter") },
                { value: "camp", label: t("explore.camps") },
              ]}
            />
          </View>
          <View className="flex-row items-center justify-between">
            <Button
              compact
              variant="ghost"
              title={syncing ? t("explore.syncing") : t("explore.sync")}
              onPress={() => void syncNow()}
              loading={syncing}
            />
            <AppText variant="caption">
              {meta ? `${t("explore.last_sync")}: ${new Date(meta.fetched_at).toLocaleTimeString()}` : ""}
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
                      {level === 1 ? t("explore.province") : level === 2 ? t("explore.district") : t("explore.municipality")}
                    </AppText>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-1.5">
                      <Pressable
                        onPress={() => setLevel(null)}
                        className={`rounded-pill border px-3 py-1 ${
                          activePcode === null
                            ? "border-ink bg-ink dark:border-chalk dark:bg-chalk"
                            : "border-line dark:border-graphite"
                        }`}
                      >
                        <AppText
                          variant="caption"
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
                            className={`rounded-pill border px-3 py-1 ${
                              active ? "border-ink bg-ink dark:border-chalk dark:bg-chalk" : "border-line dark:border-graphite"
                            }`}
                          >
                            <AppText
                              variant="caption"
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
              <AppText variant="label">{t("explore.offline_map")}</AppText>
              <AppText variant="caption">
                {(offlineBytes / (1024 * 1024)).toFixed(1)} MB · {offlineEntries.length} {t("explore.tile_pack")}
              </AppText>
            </View>
            {isExpoGo ? (
              <AppText variant="caption">{t("explore.preview_hint")}</AppText>
            ) : null}
            {offlineDownloading ? (
              <View className="gap-1">
                <AppText variant="caption">{t("explore.downloading")} {Math.round(offlinePercentage)}%</AppText>
                <View className="h-1 overflow-hidden rounded-full bg-ash dark:bg-graphite">
                  <View
                    className="h-full bg-emerald"
                    style={{ width: `${Math.max(2, offlinePercentage)}%` }}
                  />
                </View>
              </View>
            ) : null}
            <View className="flex-row gap-2">
              <Button
                className="flex-1"
                compact
                variant="ghost"
                title={isExpoGo ? t("explore.offline_unavailable") : t("explore.download_area")}
                onPress={() => void downloadOffline({ lat: center.lat, lng: center.lng }, scheme)}
                disabled={offlineDownloading || isExpoGo}
              />
              <Button
                className="flex-1"
                compact
                variant="subtle"
                title={t("explore.clear_cache")}
                onPress={() => void clearOffline()}
                disabled={offlineEntries.length === 0 || isExpoGo}
              />
            </View>
          </Card>
        </View>

        <View className="px-4">
          <MapCanvas
            center={{ lat: center.lat, lng: center.lng }}
            theme={scheme}
            facilities={visibleFacilities}
            camps={visibleCamps}
            height={300}
            onSelectFacility={setSelectedFacility}
            onSelectCamp={setSelectedCamp}
          />
        </View>

        {selectedFacility || selectedCamp ? (
          <View className="px-4">
            <Card className="gap-2">
              <View className="flex-row items-start justify-between gap-2">
                <View className="flex-1 gap-1">
                  <AppText variant="heading">
                    {selectedFacility?.name_en ?? selectedCamp?.name}
                  </AppText>
                  {selectedFacility?.name_local ? (
                    <AppText variant="caption">{selectedFacility.name_local}</AppText>
                  ) : null}
                  <View className="flex-row flex-wrap items-center gap-1.5">
                    <Badge
                      tone={selectedFacility?.operational_status ?? "stable"}
                      label={t(
                        `status.${selectedFacility?.operational_status ?? "active"}`,
                      )}
                    />
                    <Badge
                      tone="neutral"
                      label={
                        selectedFacility
                          ? t(`facilityTypes.${selectedFacility.type}`)
                          : t(`campKinds.${selectedCamp?.kind ?? "relief"}`)
                      }
                    />
                    <AppText variant="caption">
                      {formatDistance(
                        haversineM(center, {
                          lat: selectedFacility?.lat ?? selectedCamp?.lat ?? center.lat,
                          lng: selectedFacility?.lng ?? selectedCamp?.lng ?? center.lng,
                        }),
                      )}
                    </AppText>
                  </View>
                </View>
                <Pressable
                  onPress={() => {
                    setSelectedFacility(null);
                    setSelectedCamp(null);
                  }}
                >
                  <X size={18} color="#71717A" />
                </Pressable>
              </View>
              {selectedFacility?.address ? (
                <AppText variant="caption">{selectedFacility.address}</AppText>
              ) : null}
              {selectedCamp ? (
                <AppText variant="caption">
                  {t("camp.sheltered")}: {selectedCamp.sheltered_count}
                  {selectedCamp.capacity ? ` / ${selectedCamp.capacity}` : ""}
                </AppText>
              ) : null}
              <View className="flex-row gap-2">
                <Button
                  className="flex-1"
                  variant="ghost"
                  title={t("explore.call")}
                  onPress={() => openDirectCall(selectedFacility?.phone ?? selectedCamp?.contact_phone)}
                />
                {selectedFacility ? (
                  <Button
                    className="flex-1"
                    variant="subtle"
                    title={t("explore.facility_reports")}
                    onPress={() => setReportTarget(selectedFacility)}
                  />
                ) : null}
              </View>
            </Card>
          </View>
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

          {visibleCamps.map((camp) => (
            <Pressable key={camp.id} onPress={() => setSelectedCamp(camp)}>
              <Card className="gap-1.5">
                <View className="flex-row items-center justify-between">
                  <AppText variant="heading" className="flex-1">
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
                  <AppText variant="caption" className="flex-1">
                    {camp.notes ?? `${camp.lat.toFixed(4)}, ${camp.lng.toFixed(4)}`}
                  </AppText>
                </View>
              </Card>
            </Pressable>
          ))}

          {visibleFacilities.map((facility) => (
            <Pressable key={facility.id} onPress={() => setSelectedFacility(facility)}>
              <Card className="gap-1.5">
                <View className="flex-row items-center justify-between">
                  <AppText variant="heading" className="flex-1">
                    {facility.name_en}
                  </AppText>
                  <AppText variant="caption">{formatDistance(facility.distance_m)}</AppText>
                </View>
                {facility.name_local ? (
                  <AppText variant="caption">{facility.name_local}</AppText>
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
                  <AppText variant="caption" className="flex-1">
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

        <ReportFacilityModal
          facility={reportTarget}
          onClose={() => setReportTarget(null)}
          onSubmit={submitReport}
        />
      </ScrollView>
    </Screen>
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

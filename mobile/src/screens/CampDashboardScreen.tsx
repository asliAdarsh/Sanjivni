import * as Haptics from "expo-haptics";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Modal, Pressable, ScrollView, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { ChevronDown, ChevronUp, Tent } from "lucide-react-native";

import { AppText } from "../components/AppText";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { VolunteerScanModal } from "../components/VolunteerScanModal";
import { PillarGrid } from "../components/PillarGrid";
import { ScreenScroll, SectionTitle } from "../components/Screen";
import { Segmented } from "../components/Segmented";
import { TextField } from "../components/TextField";
import { ToggleRow } from "../components/ToggleRow";
import { getCachedCamps, getCachedFacilities } from "../lib/database";
import { shareFacilitiesCSV, shareFacilitiesGeoJSON } from "../lib/export";
import { formatDistance } from "../lib/geo";
import { openDirectCall } from "../lib/sos";
import { requireSupabase } from "../lib/supabase";
import { useAuthStore, canManageRole } from "../store/useAuthStore";
import { useCampStore, type StockDraft } from "../store/useCampStore";
import { useEffectiveLocation, useLocationStore } from "../store/useLocationStore";
import { useExploreStore } from "../store/useExploreStore";
import type { CampKind, MedicalDesert, Pillar, Skill, VolunteerMatch } from "../types";

const CAMP_KINDS: CampKind[] = ["relief", "medical", "temporary", "basecamp"];
const PILLARS: Pillar[] = ["food", "water", "medicine", "blankets", "volunteers"];
const DEFAULT_UNITS: Record<Pillar, string> = {
  food: "kg",
  water: "L",
  medicine: "kits",
  blankets: "units",
  volunteers: "people",
};

export default function CampDashboardScreen() {
  const { t } = useTranslation();
  const profile = useAuthStore((state) => state.profile);
  const role = profile?.role;
  const canManage = canManageRole(role);
  const location = useEffectiveLocation();
  const refreshLocation = useLocationStore((state) => state.refreshOnce);
  const camps = useCampStore((state) => state.camps);
  const facilities = useCampStore((state) => state.facilities);
  const board = useCampStore((state) => state.board);
  const selectedId = useCampStore((state) => state.selectedId);
  const loading = useCampStore((state) => state.loading);
  const saving = useCampStore((state) => state.saving);
  const error = useCampStore((state) => state.error);
  const loadCamps = useCampStore((state) => state.loadCamps);
  const loadFacilities = useCampStore((state) => state.loadFacilities);
  const select = useCampStore((state) => state.select);
  const loadBoard = useCampStore((state) => state.loadBoard);
  const saveStock = useCampStore((state) => state.saveStock);
  const createCamp = useCampStore((state) => state.createCamp);
  const setFacilityCampMode = useCampStore((state) => state.setFacilityCampMode);
  const updateCampDetails = useCampStore((state) => state.updateCampDetails);
  const exploreFacilities = useExploreStore((state) => state.facilities);
  const meta = useExploreStore((state) => state.meta);
  const hydrateExplore = useExploreStore((state) => state.hydrate);

  const [drafts, setDrafts] = useState<StockDraft[]>([]);
  const [sheltered, setSheltered] = useState("0");
  const [createOpen, setCreateOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [deserts, setDeserts] = useState<MedicalDesert[]>([]);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<CampKind>("relief");
  const [capacity, setCapacity] = useState("100");
  const [contact, setContact] = useState("");
  const [notes, setNotes] = useState("");
  const [facilityId, setFacilityId] = useState<string | null>(null);
  const router = useRouter();
  const [loadingDeserts, setLoadingDeserts] = useState(false);
  const [volunteers, setVolunteers] = useState<VolunteerMatch[]>([]);
  const [skillFilter, setSkillFilter] = useState<Skill | "all">("all");
  const [loadingVolunteers, setLoadingVolunteers] = useState(false);
  const [detailName, setDetailName] = useState("");
  const [detailCapacity, setDetailCapacity] = useState("");
  const [detailContact, setDetailContact] = useState("");
  const [detailNotes, setDetailNotes] = useState("");

  const selectedCamp = useMemo(
    () => camps.find((camp) => camp.id === selectedId) ?? null,
    [camps, selectedId],
  );

  useEffect(() => {
    hydrateExplore();
  }, [hydrateExplore]);

  useEffect(() => {
    if (board.length === 0) return;
    setDrafts(
      PILLARS.map((pillar) => {
        const row = board.find((item) => item.pillar === pillar);
        return {
          pillar,
          quantity: String(row?.quantity ?? 0),
          unit: row?.unit ?? DEFAULT_UNITS[pillar],
          per_person_daily:
            row?.per_person_daily === null || row?.per_person_daily === undefined
              ? ""
              : String(row.per_person_daily),
          available_volunteers: String(row?.available_volunteers ?? 0),
          required_volunteers: String(row?.required_volunteers ?? 0),
        };
      }),
    );
  }, [board]);

  useEffect(() => {
    if (!selectedCamp) return;
    setDetailsOpen(true);
    setSheltered(String(selectedCamp.sheltered_count));
    setDetailName(selectedCamp.name);
    setDetailCapacity(selectedCamp.capacity ? String(selectedCamp.capacity) : "");
    setDetailContact(selectedCamp.contact_phone ?? "");
    setDetailNotes(selectedCamp.notes ?? "");
  }, [selectedCamp?.id]);

  useEffect(() => {
    if (selectedCamp) setSheltered(String(selectedCamp.sheltered_count));
  }, [selectedCamp?.sheltered_count]);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        const point = location ?? (await refreshLocation());
        await loadCamps(point?.lat ?? null, point?.lng ?? null);
        if (point) await loadFacilities(point.lat, point.lng);
      })();
    }, [location?.lat, location?.lng, refreshLocation, loadCamps, loadFacilities]),
  );

  useEffect(() => {
    if (selectedId) void loadBoard(selectedId);
  }, [selectedId, loadBoard]);

  const loadDeserts = async () => {
    setLoadingDeserts(true);
    try {
      const client = requireSupabase();
      const { data, error: desertError } = await client.rpc("medical_deserts", {
        p_radius_m: 10_000,
        p_limit: 100,
      });
      if (desertError) throw desertError;
      setDeserts((data ?? []) as unknown as MedicalDesert[]);
    } catch {
      setDeserts([]);
    } finally {
      setLoadingDeserts(false);
    }
  };

  const loadVolunteers = async (skill: Skill | "all") => {
    const point = location ?? (await refreshLocation());
    if (!point) return;
    setLoadingVolunteers(true);
    try {
      const client = requireSupabase();
      const { data, error: volunteerError } = await client.rpc("find_volunteers", {
        p_skill: skill === "all" ? null : skill,
        p_lat: point.lat,
        p_lng: point.lng,
        p_radius_m: 50_000,
        p_limit: 50,
      });
      if (volunteerError) throw volunteerError;
      setVolunteers((data ?? []) as unknown as VolunteerMatch[]);
    } catch {
      setVolunteers([]);
    } finally {
      setLoadingVolunteers(false);
    }
  };

  const assignVolunteer = async (volunteer: VolunteerMatch) => {
    if (!selectedId || !profile) return;
    try {
      const client = requireSupabase();
      const { error: shiftError } = await client.from("volunteer_shifts").insert({
        camp_id: selectedId,
        volunteer_id: volunteer.id,
        verified_by: profile.id,
        method: "manual",
      });
      if (shiftError) throw shiftError;
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(t("camp.volunteer_checkin"), t("camp.assigned_shift"));
    } catch {
      Alert.alert(t("camp.volunteer_checkin"), t("errors.generic"));
    }
  };

  const openCampOnMap = () => {
    if (!selectedCamp) return;
    router.navigate({
      pathname: "/(tabs)/explore",
      params: { campRoute: selectedCamp.id },
    });
  };

  const saveCampDetails = async () => {
    if (!selectedCamp || !canManage) return;
    const ok = await updateCampDetails(selectedCamp.id, {
      name: detailName.trim() || selectedCamp.name,
      capacity: detailCapacity.trim() === "" ? null : Math.max(0, Number(detailCapacity) || 0),
      contact_phone: detailContact.trim() || null,
      notes: detailNotes.trim() || null,
    });
    if (ok) {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(t("camp.dashboard"), t("camp.supply_saved"));
    } else {
      Alert.alert(t("camp.dashboard"), t("errors.generic"));
    }
  };

  const updateDraft = (pillar: Pillar, patch: Partial<StockDraft>) => {
    setDrafts((current) =>
      current.map((draft) => (draft.pillar === pillar ? { ...draft, ...patch } : draft)),
    );
  };

  const saveBoard = async () => {
    if (!selectedId) return;
    const ok = await saveStock(selectedId, drafts, Math.max(0, Number(sheltered) || 0));
    if (ok) {
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      Alert.alert(t("camp.dashboard"), t("camp.board_updated"));
    }
  };

  const submitCamp = async () => {
    if (!profile) return;
    const point = location ?? (await refreshLocation());
    if (!point) {
      Alert.alert(t("camp.create_camp"), t("errors.no_gps"));
      return;
    }
    if (name.trim().length < 2) return;
    const campId = await createCamp(
      {
        name,
        kind,
        lat: point.lat,
        lng: point.lng,
        capacity: Number(capacity) || null,
        sheltered_count: 0,
        contact_phone: contact.trim() || null,
        notes: notes.trim() || null,
        facility_id: facilityId,
        adm1_pcode: meta?.admin.adm1_pcode ?? null,
        adm2_pcode: meta?.admin.adm2_pcode ?? null,
        adm3_pcode: meta?.admin.adm3_pcode ?? profile.assigned_pcode ?? null,
      },
      profile.id,
    );
    if (campId) {
      setCreateOpen(false);
      setName("");
      setNotes("");
      setFacilityId(null);
      Alert.alert(t("camp.create_camp"), t("camp.camp_created"));
    }
  };

  const exportGeoJSON = async () => {
    const facilities = exploreFacilities.length > 0 ? exploreFacilities : getCachedFacilities();
    await shareFacilitiesGeoJSON(facilities, camps.length > 0 ? camps : getCachedCamps());
  };

  const exportCSV = async () => {
    const facilities = exploreFacilities.length > 0 ? exploreFacilities : getCachedFacilities();
    await shareFacilitiesCSV(facilities, camps.length > 0 ? camps : getCachedCamps());
  };

  if (!profile || (role !== "camp_admin" && role !== "planner" && role !== "rescuer")) {
    return (
      <ScreenScroll>
        <Card className="items-center gap-2 py-10">
          <Tent size={24} color="#71717A" />
          <AppText variant="heading">{t("camp.dashboard")}</AppText>
          <AppText variant="caption">{t("errors.not_staff")}</AppText>
        </Card>
      </ScreenScroll>
    );
  }

  const manageableFacilities = facilities.filter(
    (facility) => facility.type === "hospital" || facility.type === "clinic" || facility.type === "health_post",
  );

  return (
    <ScreenScroll>
      <View className="flex-row flex-wrap items-end justify-between gap-2">
        <View className="flex-1 gap-1">
          <AppText variant="display">{t("camp.dashboard")}</AppText>
          <AppText variant="caption">
            {profile.assigned_pcode ? `${t("profile.pcode")}: ${profile.assigned_pcode}` : t("camp.temporary_hint")}
          </AppText>
        </View>
        <Button compact variant="ghost" title={t("camp.create_camp")} onPress={() => setCreateOpen(true)} />
      </View>

      {error ? <Badge tone="critical" label={error} className="self-start" /> : null}

      <SectionTitle title={t("camp.select_camp")} />
      <View className="gap-2">
        {camps.map((camp) => {
          const active = camp.id === selectedId;
          const expanded = active && detailsOpen;
          return (
            <Pressable
              key={camp.id}
              onPress={() => {
                if (active) {
                  setDetailsOpen((value) => !value);
                } else {
                  select(camp.id);
                  setDetailsOpen(true);
                }
              }}
              className={`rounded-xl border px-3 py-3 ${
                active
                  ? "border-ink bg-ash dark:border-chalk dark:bg-graphite"
                  : "border-line bg-paper dark:border-graphite dark:bg-charcoal"
              }`}
            >
              <View className="flex-row items-center justify-between gap-2">
                <View className="flex-1 gap-0.5">
                  <AppText variant="heading" className="text-[14px]" numberOfLines={1}>
                    {camp.name}
                  </AppText>
                  <AppText variant="caption">
                    {t(`campKinds.${camp.kind}`)} · {t("camp.sheltered")} {camp.sheltered_count}
                    {camp.capacity ? ` / ${camp.capacity}` : ""}
                  </AppText>
                </View>
                <View className="flex-row items-center gap-2">
                  <Badge tone={camp.status} label={t(`status.${camp.status}`)} />
                  {active ? (
                    expanded ? <ChevronUp size={16} color="#71717A" /> : <ChevronDown size={16} color="#71717A" />
                  ) : (
                    <ChevronDown size={16} color="#A1A1AA" />
                  )}
                </View>
              </View>
            </Pressable>
          );
        })}
        {camps.length === 0 ? (
          <Card>
            <AppText variant="caption">
              {loading ? t("common.loading") : t("camp.no_camp_assigned")}
            </AppText>
          </Card>
        ) : null}
      </View>

      {selectedCamp && detailsOpen ? (
        <>
          <SectionTitle title={t("camp.details")} />
          <Card className="gap-3">
            <View className="flex-row items-start justify-between gap-2">
              <View className="flex-1 gap-1">
                <AppText variant="title" numberOfLines={2}>{selectedCamp.name}</AppText>
                <View className="flex-row flex-wrap items-center gap-1.5">
                  <Badge tone="stable" label={t(`campKinds.${selectedCamp.kind}`)} />
                  <Badge tone={selectedCamp.status} label={t(`status.${selectedCamp.status}`)} />
                  <AppText variant="caption">
                    {selectedCamp.lat.toFixed(4)}, {selectedCamp.lng.toFixed(4)}
                  </AppText>
                </View>
              </View>
              <View className="items-end gap-1">
                {!canManage ? <Badge tone="neutral" label={t("camp.area_locked")} /> : null}
                <Pressable
                  onPress={() => setDetailsOpen(false)}
                  accessibilityLabel={t("common.close")}
                  className="p-1"
                >
                  <ChevronUp size={17} color="#71717A" />
                </Pressable>
              </View>
            </View>
            <View className="flex-row gap-2">
              <TextField
                className="flex-1"
                label={t("camp.sheltered")}
                value={sheltered}
                onChangeText={setSheltered}
                keyboardType="number-pad"
                editable={canManage}
              />
              <TextField
                className="flex-1"
                label={t("camp.capacity")}
                value={selectedCamp.capacity ? String(selectedCamp.capacity) : "—"}
                editable={false}
              />
            </View>
            {selectedCamp.contact_phone ? (
              <AppText variant="caption">
                {t("camp.contact")}: {selectedCamp.contact_phone}
              </AppText>
            ) : null}
            <View className="gap-2 rounded-xl border border-line p-3 dark:border-graphite">
              <AppText variant="label">{t("camp.details")}</AppText>
              <TextField
                label={t("camp.name")}
                value={detailName}
                onChangeText={setDetailName}
                editable={canManage}
              />
              <View className="flex-row gap-2">
                <TextField
                  className="flex-1"
                  label={t("camp.capacity")}
                  value={detailCapacity}
                  onChangeText={setDetailCapacity}
                  keyboardType="number-pad"
                  editable={canManage}
                />
                <TextField
                  className="flex-1"
                  label={t("camp.contact")}
                  value={detailContact}
                  onChangeText={setDetailContact}
                  keyboardType="phone-pad"
                  editable={canManage}
                />
              </View>
              <TextField
                label={t("camp.notes")}
                value={detailNotes}
                onChangeText={setDetailNotes}
                multiline
                editable={canManage}
              />
              {canManage ? (
                <Button
                  compact
                  variant="ghost"
                  title={t("camp.save_details")}
                  onPress={() => void saveCampDetails()}
                  loading={saving}
                />
              ) : null}
            </View>
            <View className="flex-row flex-wrap gap-2">
              <Button
                className="flex-1"
                compact
                variant="subtle"
                title={t("camp.route_to_camp")}
                onPress={openCampOnMap}
              />
              <Button
                className="flex-1"
                compact
                variant="ghost"
                title={t("camp.skill_filter")}
                onPress={() => void loadVolunteers(skillFilter)}
                loading={loadingVolunteers}
              />
            </View>
          </Card>

          <SectionTitle
            title={t("camp.stock")}
            action={
              canManage ? (
                <Button compact variant="ghost" title={t("camp.save_stock")} onPress={() => void saveBoard()} loading={saving} />
              ) : null
            }
          />

          {drafts.length > 0 ? (
            <View className="gap-2">
              {drafts.map((draft) => (
                <Card key={draft.pillar} className="gap-2">
                  <View className="flex-row items-center justify-between">
                    <AppText variant="heading" className="text-[14px]">
                      {t(`pillar.${draft.pillar}`)}
                    </AppText>
                    <Badge
                      tone={board.find((row) => row.pillar === draft.pillar)?.status ?? "stable"}
                      label={`${t("camp.unit")}: ${draft.unit}`}
                    />
                  </View>
                  {draft.pillar === "volunteers" ? (
                    <View className="flex-row gap-2">
                      <TextField
                        className="flex-1"
                        label={t("camp.available")}
                        value={draft.available_volunteers}
                        onChangeText={(value) =>
                          updateDraft(draft.pillar, { available_volunteers: value })
                        }
                        keyboardType="number-pad"
                        editable={canManage}
                      />
                      <TextField
                        className="flex-1"
                        label={t("camp.required")}
                        value={draft.required_volunteers}
                        onChangeText={(value) =>
                          updateDraft(draft.pillar, { required_volunteers: value })
                        }
                        keyboardType="number-pad"
                        editable={canManage}
                      />
                    </View>
                  ) : (
                    <View className="flex-row gap-2">
                      <TextField
                        className="flex-1"
                        label={t("camp.stock")}
                        value={draft.quantity}
                        onChangeText={(value) => updateDraft(draft.pillar, { quantity: value })}
                        keyboardType="decimal-pad"
                        editable={canManage}
                      />
                      <TextField
                        className="flex-1"
                        label={t("camp.per_person_day")}
                        value={draft.per_person_daily}
                        onChangeText={(value) =>
                          updateDraft(draft.pillar, { per_person_daily: value })
                        }
                        keyboardType="decimal-pad"
                        editable={canManage}
                      />
                    </View>
                  )}
                </Card>
              ))}
            </View>
          ) : null}

          {selectedCamp.sheltered_count <= 0 ? (
            <AppText variant="caption" className="text-amber">
              {t("camp.sheltered_hint")}
            </AppText>
          ) : null}

          <PillarGrid
            rows={board.map((row) => ({
              pillar: row.pillar,
              quantity: row.quantity,
              unit: row.unit,
              hours_left: row.hours_left,
              status: row.status,
              available_volunteers: row.available_volunteers,
              required_volunteers: row.required_volunteers,
              per_person_daily: row.per_person_daily ?? null,
            }))}
          />

          {canManage ? (
            <>
              <SectionTitle title={t("camp.volunteer_checkin")} />
              <Card className="gap-2">
                <View className="flex-row gap-2">
                  <Button
                    className="flex-1"
                    variant="ghost"
                    title={t("camp.scan_qr")}
                    onPress={() => setScanOpen(true)}
                  />
                  <Button
                    className="flex-1"
                    variant="subtle"
                    title={t("camp.match_supply")}
                    onPress={() => void loadDeserts()}
                    loading={loadingDeserts}
                  />
                </View>
                <View className="gap-1.5">
                  <AppText variant="label">{t("camp.skill_filter")}</AppText>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-1.5">
                    {(["all", "first_aid", "driving", "cooking", "local_guide", "medical", "logistics"] as Array<Skill | "all">).map(
                      (skill) => {
                        const active = skillFilter === skill;
                        return (
                          <Pressable
                            key={skill}
                            onPress={() => {
                              setSkillFilter(skill);
                              void loadVolunteers(skill);
                            }}
                            className={`rounded-pill border px-3 py-1 ${
                              active
                                ? "border-ink bg-ink dark:border-chalk dark:bg-chalk"
                                : "border-line dark:border-graphite"
                            }`}
                          >
                            <AppText
                              variant="caption"
                              className={active ? "text-paper dark:text-obsidian" : ""}
                            >
                              {skill === "all" ? t("camp.skill_any") : t(`skills.${skill}`)}
                            </AppText>
                          </Pressable>
                        );
                      },
                    )}
                  </ScrollView>
                  {volunteers.length === 0 ? (
                    <AppText variant="caption">{t("camp.no_volunteers")}</AppText>
                  ) : (
                    volunteers.slice(0, 8).map((volunteer) => (
                      <View key={volunteer.id} className="gap-1 rounded-xl border border-line p-2 dark:border-graphite">
                        <View className="flex-row items-center justify-between">
                          <AppText variant="heading" className="text-[14px]">
                            {volunteer.full_name || t("profile.volunteer")}
                          </AppText>
                          <AppText variant="caption">{formatDistance(volunteer.distance_m)}</AppText>
                        </View>
                        <View className="flex-row flex-wrap gap-1">
                          {volunteer.skills.map((skill) => (
                            <Badge key={skill} tone="stable" label={t(`skills.${skill}`)} />
                          ))}
                        </View>
                        <View className="flex-row gap-2">
                          <Button
                            compact
                            className="flex-1"
                            title={t("camp.assign")}
                            onPress={() => void assignVolunteer(volunteer)}
                          />
                          <Button
                            compact
                            className="flex-1"
                            variant="ghost"
                            title={t("explore.call")}
                            onPress={() => openDirectCall(volunteer.phone)}
                          />
                        </View>
                      </View>
                    ))
                  )}
                </View>
                {deserts.length > 0 ? (
                  <View className="gap-1">
                    <AppText variant="label">{t("camp.medical_deserts")}</AppText>
                    {deserts.slice(0, 8).map((desert) => (
                      <View key={desert.adm3_pcode} className="flex-row items-center justify-between">
                        <AppText variant="caption">{desert.adm3_name}</AppText>
                        <AppText variant="caption">
                          {desert.nearest_facility_m
                            ? `${(desert.nearest_facility_m / 1000).toFixed(1)} km`
                            : "—"}
                        </AppText>
                      </View>
                    ))}
                  </View>
                ) : null}
              </Card>
            </>
          ) : null}

          <SectionTitle title={t("camp.camp_mode")} />
          <Card className="gap-2">
            {manageableFacilities.slice(0, 8).map((facility) => (
              <ToggleRow
                key={facility.id}
                label={facility.name_en}
                hint={t(`facilityTypes.${facility.type}`)}
                value={facility.is_camp_mode}
                disabled={!canManage}
                onChange={(enabled) => void setFacilityCampMode(facility.id, enabled)}
              />
            ))}
            {manageableFacilities.length === 0 ? (
              <AppText variant="caption">{t("camp.no_camp_assigned")}</AppText>
            ) : null}
          </Card>
        </>
      ) : null}

      <SectionTitle title={t("camp.supply_risk")} />
      <Card className="gap-2">
        {[...camps]
          .sort((a, b) => {
            const rank = (camp: typeof a) =>
              Object.values(camp.board ?? {}).reduce(
                (score, entry) =>
                  score + (entry?.status === "critical" ? 2 : entry?.status === "low" ? 1 : 0),
                0,
              );
            return rank(b) - rank(a);
          })
          .slice(0, 5)
          .map((camp) => {
            const critical = Object.values(camp.board ?? {}).filter(
              (entry) => entry?.status === "critical",
            ).length;
            return (
              <Pressable key={camp.id} onPress={() => select(camp.id)}>
                <View className="flex-row items-center justify-between py-1">
                  <View className="flex-1">
                    <AppText variant="heading" className="text-[14px]">
                      {camp.name}
                    </AppText>
                    <AppText variant="caption">
                      {t("camp.sheltered")}: {camp.sheltered_count}
                    </AppText>
                  </View>
                  <Badge tone={critical > 0 ? "critical" : "stable"} label={`${critical} ${t("status.critical")}`} />
                </View>
              </Pressable>
            );
          })}
        {camps.length === 0 ? <AppText variant="caption">{t("camp.no_camp_assigned")}</AppText> : null}
      </Card>

      <SectionTitle title={t("camp.export")} />
      <View className="flex-row gap-2">
        <Button
          className="flex-1"
          variant="ghost"
          title={t("camp.export_geojson")}
          onPress={() => void exportGeoJSON()}
        />
        <Button
          className="flex-1"
          variant="ghost"
          title={t("camp.export_csv")}
          onPress={() => void exportCSV()}
        />
      </View>

      <Modal visible={createOpen} transparent animationType="slide" onRequestClose={() => setCreateOpen(false)}>
        <View className="flex-1 justify-end bg-obsidian/60 px-4 pb-4">
          <ScrollView
            className="max-h-[90%] overflow-hidden rounded-3xl"
            contentContainerClassName="gap-3 bg-paper p-5 pb-6 dark:bg-charcoal"
          >
            <View className="flex-row items-center gap-2">
              <Tent size={18} color="#059669" />
              <AppText variant="title">{t("camp.create_camp")}</AppText>
            </View>
            <TextField label={t("camp.name")} value={name} onChangeText={setName} placeholder={t("camp.name")} />
            <View className="gap-1.5">
              <AppText variant="label">{t("camp.kind")}</AppText>
              <Segmented
                value={kind}
                onChange={setKind}
                options={CAMP_KINDS.map((value) => ({ value, label: t(`campKinds.${value}`) }))}
              />
            </View>
            <View className="flex-row gap-2">
              <TextField
                className="flex-1"
                label={t("camp.capacity")}
                value={capacity}
                onChangeText={setCapacity}
                keyboardType="number-pad"
              />
              <TextField
                className="flex-1"
                label={t("camp.contact")}
                value={contact}
                onChangeText={setContact}
                keyboardType="phone-pad"
              />
            </View>
            {manageableFacilities.length > 0 ? (
              <View className="gap-1.5">
                <AppText variant="label">{t("camp.facility")}</AppText>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-1.5">
                  <Pressable
                    onPress={() => setFacilityId(null)}
                    className={`rounded-pill border px-3 py-1 ${
                      facilityId === null ? "border-ink bg-ink dark:border-chalk dark:bg-chalk" : "border-line dark:border-graphite"
                    }`}
                  >
                    <AppText variant="caption" className={facilityId === null ? "text-paper dark:text-obsidian" : ""}>
                      {t("common.optional")}
                    </AppText>
                  </Pressable>
                  {manageableFacilities.slice(0, 20).map((facility) => (
                    <Pressable
                      key={facility.id}
                      onPress={() => setFacilityId(facility.id)}
                      className={`rounded-pill border px-3 py-1 ${
                        facilityId === facility.id
                          ? "border-ink bg-ink dark:border-chalk dark:bg-chalk"
                          : "border-line dark:border-graphite"
                      }`}
                    >
                      <AppText
                        variant="caption"
                        className={facilityId === facility.id ? "text-paper dark:text-obsidian" : ""}
                      >
                        {facility.name_en}
                      </AppText>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            ) : null}
            <TextField label={t("camp.notes")} value={notes} onChangeText={setNotes} multiline />
            <AppText variant="caption">{t("camp.temporary_hint")}</AppText>
            <View className="flex-row gap-2">
              <Button className="flex-1" variant="ghost" title={t("common.cancel")} onPress={() => setCreateOpen(false)} />
              <Button className="flex-1" title={t("common.save")} loading={saving} onPress={() => void submitCamp()} />
            </View>
          </ScrollView>
        </View>
      </Modal>

      <VolunteerScanModal
        visible={scanOpen}
        campId={selectedId}
        onClose={() => setScanOpen(false)}
        onCheckedIn={() => {
          setScanOpen(false);
          Alert.alert(t("camp.volunteer_checkin"), t("camp.shift_started"));
        }}
      />

    </ScreenScroll>
  );
}

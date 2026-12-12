import * as Haptics from "expo-haptics";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Pressable, View } from "react-native";
import { BatteryCharging, Droplets, Timer, Utensils } from "lucide-react-native";
import type { ReactNode } from "react";

import { AppText } from "../components/AppText";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ScreenScroll, SectionTitle } from "../components/Screen";
import { ChipScroller } from "../components/ChipScroller";
import { Segmented } from "../components/Segmented";
import { SOSButton } from "../components/SOSButton";
import { TextField } from "../components/TextField";
import { ToggleRow } from "../components/ToggleRow";
import { formatDuration } from "../lib/geo";
import { translateError } from "../lib/i18nError";
import { useBatteryLevel } from "../hooks/useBatteryLevel";
import { openEmergencyDialer, fetchMyActiveSos, cancelMySos, submitSos } from "../lib/sos";
import { useDeadmanStore } from "../store/useDeadmanStore";
import { useEffectiveLocation, useLocationStore } from "../store/useLocationStore";
import { useNetworkStore } from "../store/useNetworkStore";
import { useSurvivalStore } from "../store/useSurvivalStore";
import { useSyncStore } from "../store/useSyncStore";
import { useAuthStore } from "../store/useAuthStore";
import type { SosBeacon, SosKind } from "../types";

const SOS_KINDS: SosKind[] = ["medical", "trapped", "lost", "supply", "other"];

export default function SurvivalScreen() {
  const { t } = useTranslation();
  const location = useEffectiveLocation();
  const batteryLevel = useBatteryLevel();
  const refreshLocation = useLocationStore((state) => state.refreshOnce);
  const supplies = useSurvivalStore();
  const profile = useAuthStore((state) => state.profile);
  const online = useNetworkStore((state) => state.online);
  const timer = useDeadmanStore((state) => state.timer);
  const busy = useDeadmanStore((state) => state.busy);
  const deadmanError = useDeadmanStore((state) => state.error);
  const arm = useDeadmanStore((state) => state.arm);
  const checkIn = useDeadmanStore((state) => state.checkIn);
  const disarm = useDeadmanStore((state) => state.disarm);
  const refreshTimer = useDeadmanStore((state) => state.refresh);
  const queued = useSyncStore((state) => state.queued);
  const flushQueue = useSyncStore((state) => state.flush);
  const refreshQueue = useSyncStore((state) => state.refreshQueue);

  const [form, setForm] = useState({
    water: String(supplies.water_l),
    food: String(supplies.food_days),
    medicine: String(supplies.medicine_doses),
    battery: String(supplies.battery_pct),
    drain: String(supplies.battery_drain_pct_per_hour),
    people: String(supplies.people),
  });
  const [warmGear, setWarmGear] = useState(supplies.warm_gear);
  const [intervalMinutes, setIntervalMinutes] = useState(120);
  const [sosKind, setSosKind] = useState<SosKind>("medical");
  const [sosMessage, setSosMessage] = useState("");
  const [activeSos, setActiveSos] = useState<SosBeacon | null>(null);
  const [sending, setSending] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void refreshTimer();
      void fetchMyActiveSos().then(setActiveSos);
      void refreshQueue();
    }, [refreshTimer, refreshQueue]),
  );

  useEffect(() => {
    setForm({
      water: String(supplies.water_l),
      food: String(supplies.food_days),
      medicine: String(supplies.medicine_doses),
      battery: String(supplies.battery_pct),
      drain: String(supplies.battery_drain_pct_per_hour),
      people: String(supplies.people),
    });
    setWarmGear(supplies.warm_gear);
  }, [
    supplies.water_l,
    supplies.food_days,
    supplies.medicine_doses,
    supplies.battery_pct,
    supplies.battery_drain_pct_per_hour,
    supplies.people,
    supplies.warm_gear,
  ]);

  useEffect(() => {
    if (batteryLevel === null) return;
    setForm((current) =>
      current.battery === String(batteryLevel)
        ? current
        : { ...current, battery: String(batteryLevel) },
    );
    if (supplies.battery_pct !== batteryLevel) {
      supplies.update({ battery_pct: batteryLevel });
    }
  }, [batteryLevel, supplies]);

  const saveSupplies = () => {
    supplies.update({
      water_l: Math.max(0, Number(form.water) || 0),
      food_days: Math.max(0, Number(form.food) || 0),
      medicine_doses: Math.max(0, Number(form.medicine) || 0),
      battery_pct: Math.min(100, Math.max(0, Number(form.battery) || 0)),
      battery_drain_pct_per_hour: Math.max(0.1, Number(form.drain) || 10),
      people: Math.max(1, Math.round(Number(form.people) || 1)),
      warm_gear: warmGear,
    });
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Alert.alert(t("survival.save"), t("survival.saved"));
  };

  const sendSos = async () => {
    setSending(true);
    try {
      const point = location ?? (await refreshLocation());
      if (!point) {
        Alert.alert(t("sos.title"), t("errors.no_gps"));
        return;
      }
      if (!profile) return;
      const result = await submitSos({
        kind: sosKind,
        message: sosMessage,
        lat: point.lat,
        lng: point.lng,
        battery: supplies.battery_pct,
        supply: supplies.snapshot() as unknown as Record<string, unknown>,
        breadcrumbs: timer?.breadcrumbs ?? [],
      });
      if (result.status === "sent") {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        Alert.alert(t("sos.title"), t("sos.beacon_sent"));
        setActiveSos(await fetchMyActiveSos());
      } else if (result.status === "queued") {
        await refreshQueue();
        Alert.alert(t("sos.queued"), t("sos.queued_hint"));
      } else {
        Alert.alert(t("sos.title"), result.error ?? t("errors.generic"));
      }
    } finally {
      setSending(false);
    }
  };

  const cancelSos = async () => {
    const ok = await cancelMySos();
    if (ok) {
      setActiveSos(null);
      Alert.alert(t("sos.title"), t("sos.cancelled"));
    }
  };

  const survivalWindow = supplies.hours();
  const waterHours = (supplies.water_l / 3) * 24;
  const foodHours = supplies.food_days * 24;
  const batteryHours =
    supplies.battery_drain_pct_per_hour > 0
      ? supplies.battery_pct / supplies.battery_drain_pct_per_hour
      : 0;

  const pausedUntil = timer?.paused_until ? new Date(timer.paused_until) : null;
  const paused = Boolean(pausedUntil && pausedUntil.getTime() > Date.now());
  const nextCheckin = timer?.armed
    ? new Date(new Date(timer.last_reset_at).getTime() + timer.interval_minutes * 60_000)
    : null;

  return (
    <ScreenScroll>
      <View className="gap-1">
        <AppText variant="display">{t("survival.title")}</AppText>
        <AppText variant="caption">{t("survival.subtitle")}</AppText>
      </View>

      <Card className="gap-3">
        <View className="flex-row items-end justify-between">
          <View className="gap-1">
            <AppText variant="label">{t("survival.survival_hours")}</AppText>
            <AppText variant="display" className="text-[40px] leading-[44px]">
              {survivalWindow}
              <AppText variant="heading" className="text-[16px] text-muted"> h</AppText>
            </AppText>
          </View>
          <Badge
            tone={survivalWindow <= 12 ? "critical" : survivalWindow <= 48 ? "low" : "stable"}
            label={
              survivalWindow <= 12
                ? t("survival.critical")
                : survivalWindow <= 48
                  ? t("survival.low")
                  : t("survival.stable")
            }
          />
        </View>
        <View className="flex-row gap-2">
          <Metric icon={<Droplets size={14} color="#0EA5E9" />} label={t("survival.water")} value={formatDuration(waterHours)} />
          <Metric icon={<Utensils size={14} color="#D97706" />} label={t("survival.food")} value={formatDuration(foodHours)} />
          <Metric icon={<BatteryCharging size={14} color="#059669" />} label={t("survival.battery")} value={formatDuration(batteryHours)} />
        </View>
        <AppText variant="caption">{t("survival.assumptions")}</AppText>
      </Card>

      <SectionTitle title={t("survival.log_title")} />
      <Card className="gap-3">
        <AppText variant="caption">{t("survival.log_hint")}</AppText>
        <View className="flex-row gap-2">
          <TextField
            className="flex-1"
            label={t("survival.water_liters")}
            value={form.water}
            onChangeText={(water) => setForm((current) => ({ ...current, water }))}
            keyboardType="decimal-pad"
          />
          <TextField
            className="flex-1"
            label={t("survival.food_days")}
            value={form.food}
            onChangeText={(food) => setForm((current) => ({ ...current, food }))}
            keyboardType="decimal-pad"
          />
        </View>
        <View className="flex-row gap-2">
          <TextField
            className="flex-1"
            label={t("survival.medicine_doses")}
            value={form.medicine}
            onChangeText={(medicine) => setForm((current) => ({ ...current, medicine }))}
            keyboardType="number-pad"
          />
          <TextField
            className="flex-1"
            label={t("survival.people")}
            value={form.people}
            onChangeText={(people) => setForm((current) => ({ ...current, people }))}
            keyboardType="number-pad"
          />
        </View>
        <View className="flex-row gap-2">
          <TextField
            className="flex-1"
            label={t("survival.battery_percent")}
            value={form.battery}
            onChangeText={(battery) => setForm((current) => ({ ...current, battery }))}
            keyboardType="number-pad"
          />
          <TextField
            className="flex-1"
            label={t("survival.battery_drain")}
            value={form.drain}
            onChangeText={(drain) => setForm((current) => ({ ...current, drain }))}
            keyboardType="decimal-pad"
            hint={t("survival.drain_hint")}
          />
        </View>
        <ToggleRow
          label={t("survival.warm_blanket")}
          value={warmGear}
          onChange={setWarmGear}
        />
        <AppText variant="caption">{t("survival.battery_auto")}</AppText>
        <Button title={t("survival.save")} onPress={saveSupplies} />
      </Card>

      <SectionTitle
        title={t("deadman.title")}
        action={
          <Badge
            tone={timer?.armed ? (paused ? "low" : "active") : "neutral"}
            label={
              timer?.armed
                ? paused
                  ? t("deadman.paused")
                  : t("deadman.armed")
                : t("deadman.disarmed")
            }
          />
        }
      />
      <Card className="gap-3">
        <View className="flex-row items-start gap-2">
          <Timer size={18} color="#71717A" />
          <View className="flex-1 gap-1">
            <AppText variant="caption">{t("deadman.subtitle")}</AppText>
            {nextCheckin ? (
              <AppText variant="caption">
                {t("deadman.next_checkin")}: {nextCheckin.toLocaleTimeString()}
              </AppText>
            ) : null}
          </View>
        </View>

        <View className="gap-1.5">
          <AppText variant="label">{t("deadman.interval")}</AppText>
          <Segmented
            value={String(intervalMinutes)}
            onChange={(value) => setIntervalMinutes(Number(value))}
            options={[
              { value: "60", label: "60 min" },
              { value: "120", label: "120 min" },
              { value: "240", label: "240 min" },
            ]}
          />
        </View>

        {timer?.armed ? (
          <View className="gap-2">
            <Button
              title={t("deadman.check_in")}
              onPress={() =>
                void checkIn("manual").then(
                  (ok) => ok && Alert.alert(t("deadman.title"), t("deadman.checkin_success")),
                )
              }
              loading={busy}
            />
            <Button
              variant="ghost"
              title={t("deadman.disarm")}
              onPress={() =>
                void disarm().then(() => {
                  if (useDeadmanStore.getState().error) {
                    Alert.alert(t("deadman.disarm"), t("errors.generic"));
                  }
                })
              }
              loading={busy}
            />
          </View>
        ) : (
          <Button
            title={t("deadman.arm")}
            onPress={() =>
              void arm(intervalMinutes, 15).then((ok) => {
                Alert.alert(
                  t("deadman.title"),
                  ok ? t("deadman.checkin_success") : t("errors.generic"),
                );
              })
            }
            loading={busy}
          />
        )}
        {deadmanError ? (
          <Badge
            tone="critical"
            label={translateError(t, deadmanError) ?? t("errors.generic")}
            className="self-start"
          />
        ) : null}

        <View className="gap-1 rounded-xl bg-ash p-3 dark:bg-obsidian">
          <AppText variant="label">{t("deadman.escalation")}</AppText>
          <AppText variant="caption">• {t("deadman.t0")}</AppText>
          <AppText variant="caption">• {t("deadman.t15")}</AppText>
          <AppText variant="caption">• {t("deadman.t30")}</AppText>
          <AppText variant="caption" className="mt-1">
            {t("deadman.passive_hint")}
          </AppText>
        </View>
      </Card>

      <SectionTitle title={t("sos.title")} />
      <Card className="items-center gap-3">
        <SOSButton onPress={() => void sendSos()} loading={sending} />
        <View className="w-full gap-1.5">
          <AppText variant="label">{t("sos.kind")}</AppText>
          <ChipScroller
            value={sosKind}
            onChange={setSosKind}
            options={SOS_KINDS.map((kind) => ({ value: kind, label: t(`sosKind.${kind}`) }))}
          />
        </View>
        <TextField
          className="w-full"
          label={t("sos.message")}
          value={sosMessage}
          onChangeText={setSosMessage}
          placeholder={t("sos.message")}
          multiline
        />
        {activeSos ? (
          <View className="w-full gap-2 rounded-xl border border-crimson/30 bg-crimson/5 p-3">
            <View className="flex-row items-center justify-between">
              <AppText variant="heading" className="text-crimson">
                {t("sos.active")}
              </AppText>
              <Badge tone={activeSos.status} label={t(`sos.${activeSos.status}`)} />
            </View>
            <Button variant="ghost" title={t("sos.cancel_sos")} onPress={() => void cancelSos()} />
          </View>
        ) : null}
        <View className="w-full flex-row items-center justify-between">
          <AppText variant="caption">
            {t("sos.queue")}: {queued} · {online ? t("common.online") : t("common.offline")}
          </AppText>
          {queued > 0 ? (
            <Pressable onPress={() => void flushQueue()} accessibilityRole="button">
              <AppText variant="caption" className="font-semibold text-crimson">
                {t("sos.flush_now")}
              </AppText>
            </Pressable>
          ) : null}
        </View>
        <Button variant="ghost" title={t("sos.call_emergency")} onPress={openEmergencyDialer} />
        {profile?.emergency_contact ? (
          <AppText variant="caption">
            {t("auth.emergency_contact")}: {profile.emergency_contact}
          </AppText>
        ) : (
          <AppText variant="caption" className="text-amber">
            {t("sos.no_emergency_contact")}
          </AppText>
        )}
      </Card>

      <View className="h-6" />
    </ScreenScroll>
  );
}

function Metric({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <View className="flex-1 gap-0.5 rounded-xl border border-line p-2 dark:border-graphite">
      <View className="flex-row items-center gap-1">
        {icon}
        <AppText variant="caption">{label}</AppText>
      </View>
      <AppText variant="mono">{value}</AppText>
    </View>
  );
}

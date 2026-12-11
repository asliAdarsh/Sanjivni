import { X } from "lucide-react-native";
import { Alert, Modal, Pressable, ScrollView, View } from "react-native";
import { useTranslation } from "react-i18next";

import { formatDistance } from "../lib/geo";
import { openDirectCall } from "../lib/sos";
import type { SosBeacon } from "../types";
import { AppText } from "./AppText";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { Card } from "./Card";

export function IncomingSOSModal({
  beacon,
  onAcknowledge,
  onResolve,
  onClose,
}: {
  beacon: SosBeacon | null;
  onAcknowledge: (id: string) => void;
  onResolve: (id: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  if (!beacon) return null;
  const name = beacon.profiles?.full_name || t("tactical.stranded");
  const supply = beacon.supply_snapshot as Record<string, unknown>;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View className="flex-1 justify-center bg-obsidian/70 px-4">
        <Card className="gap-3 border-crimson/40">
          <View className="flex-row items-start justify-between gap-3">
            <View className="flex-1 gap-1">
              <AppText variant="caption" className="font-semibold uppercase tracking-widest text-crimson">
                {t("sos.incoming")}
              </AppText>
              <AppText variant="title">{name}</AppText>
              <View className="flex-row flex-wrap items-center gap-2">
                <Badge tone={beacon.status} label={t(`sos.${beacon.status}`)} />
                <Badge tone="neutral" label={t(`sosKind.${beacon.kind}`)} />
                <AppText variant="caption">{formatDistance(beacon.distance_m)}</AppText>
              </View>
            </View>
            <Pressable onPress={onClose} accessibilityLabel={t("common.close")} className="p-1">
              <X size={18} color="#71717A" />
            </Pressable>
          </View>

          {beacon.message ? <AppText variant="body">{beacon.message}</AppText> : null}

          <ScrollView className="max-h-32" contentContainerClassName="gap-1">
            {supply.water_l !== undefined ? (
              <AppText variant="caption">
                {t("survival.water")}: {String(supply.water_l)} L · {t("survival.food")}:{" "}
                {String(supply.food_days)} {t("units.days")} · {t("survival.battery")}:{" "}
                {String(supply.battery_pct)}%
              </AppText>
            ) : null}
            {beacon.battery_level !== null ? (
              <AppText variant="caption">
                {t("survival.battery")}: {Math.round(Number(beacon.battery_level))}%
              </AppText>
            ) : null}
            <AppText variant="caption">
              {t("common.last_seen")}: {new Date(beacon.last_known_at ?? beacon.created_at).toLocaleString()}
            </AppText>
          </ScrollView>

          <View className="gap-2">
            <Button
              variant="danger"
              title={t("tactical.call")}
              onPress={() => {
                if (!openDirectCall(beacon.profiles?.phone ?? null)) {
                  Alert.alert(t("tactical.call"), t("explore.no_phone"));
                }
              }}
            />
            <View className="flex-row gap-2">
              <Button
                className="flex-1"
                variant="ghost"
                title={t("tactical.acknowledge")}
                onPress={() => onAcknowledge(beacon.id)}
                disabled={beacon.status !== "active"}
              />
              <Button
                className="flex-1"
                variant="subtle"
                title={t("tactical.resolve")}
                onPress={() => onResolve(beacon.id)}
              />
            </View>
          </View>
        </Card>
      </View>
    </Modal>
  );
}

import { useTranslation } from "react-i18next";
import { View } from "react-native";

import { formatDuration } from "../lib/geo";
import type { PillarRow, PillarStatus } from "../types";
import { AppText } from "./AppText";
import { StatusBar } from "./Badge";

const TONE_TEXT: Record<PillarStatus, string> = {
  critical: "text-crimson",
  low: "text-amber",
  stable: "text-emerald",
};

export function PillarGrid({ rows }: { rows: PillarRow[] }) {
  const { t } = useTranslation();
  return (
    <View className="overflow-hidden rounded-card border border-line dark:border-graphite">
      {rows.map((row, index) => (
        <View
          key={row.pillar}
          className="flex-row items-center gap-3 bg-paper px-4 py-3 dark:bg-charcoal"
        >
          <StatusBar tone={row.status} />
          <View className="flex-1">
            <AppText variant="heading" className="text-[14px]">
              {t(`pillar.${row.pillar}`)}
            </AppText>
            <AppText variant="caption">
              {row.pillar === "volunteers"
                ? `${row.available_volunteers ?? 0} / ${row.required_volunteers ?? 0} ${t("camp.available")}`
                : `${row.quantity} ${row.unit} · ${
                    row.per_person_daily ? `${row.per_person_daily} ${row.unit}/${t("units.people")}/${t("units.days")}` : t("common.not_available")
                  }`}
            </AppText>
          </View>
          <View className="items-end">
            <AppText variant="mono" className={TONE_TEXT[row.status]}>
              {row.pillar === "volunteers" ? t(`status.${row.status}`) : formatDuration(row.hours_left)}
            </AppText>
            <AppText variant="caption">{t("camp.hours_to_zero")}</AppText>
          </View>
        </View>
      ))}
    </View>
  );
}

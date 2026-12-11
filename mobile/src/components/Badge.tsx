import { View } from "react-native";

import { cn } from "../lib/cn";
import type { OperationalStatus, PillarStatus, SosStatus } from "../types";
import { AppText } from "./AppText";

type Tone = PillarStatus | OperationalStatus | SosStatus | "paused" | "neutral";

const TONE: Record<Tone, { dot: string; chip: string; text: string }> = {
  critical: { dot: "bg-crimson", chip: "bg-crimson/10 border-crimson/30", text: "text-crimson" },
  low: { dot: "bg-amber", chip: "bg-amber/10 border-amber/30", text: "text-amber" },
  stable: { dot: "bg-emerald", chip: "bg-emerald/10 border-emerald/30", text: "text-emerald" },
  open: { dot: "bg-emerald", chip: "bg-emerald/10 border-emerald/30", text: "text-emerald" },
  closed: { dot: "bg-crimson", chip: "bg-crimson/10 border-crimson/30", text: "text-crimson" },
  paused: { dot: "bg-amber", chip: "bg-amber/10 border-amber/30", text: "text-amber" },
  unknown: { dot: "bg-muted", chip: "bg-ash border-line dark:bg-graphite dark:border-smoke", text: "text-muted dark:text-chalk/60" },
  active: { dot: "bg-crimson", chip: "bg-crimson/10 border-crimson/30", text: "text-crimson" },
  acknowledged: { dot: "bg-amber", chip: "bg-amber/10 border-amber/30", text: "text-amber" },
  resolved: { dot: "bg-emerald", chip: "bg-emerald/10 border-emerald/30", text: "text-emerald" },
  false_alarm: { dot: "bg-muted", chip: "bg-ash border-line dark:bg-graphite dark:border-smoke", text: "text-muted" },
  neutral: { dot: "bg-muted", chip: "bg-ash border-line dark:bg-graphite dark:border-smoke", text: "text-muted dark:text-chalk/60" },
};

export function Badge({ tone, label, className }: { tone: Tone; label: string; className?: string }) {
  const styles = TONE[tone];
  return (
    <View className={cn("flex-row items-center gap-1.5 rounded-pill border px-2 py-0.5", styles.chip, className)}>
      <View className={cn("h-1.5 w-1.5 rounded-full", styles.dot)} />
      <AppText variant="caption" className={cn("font-semibold", styles.text)}>
        {label}
      </AppText>
    </View>
  );
}

export function StatusBar({ tone }: { tone: Tone }) {
  return <View className={cn("h-1.5 w-1.5 rounded-full", TONE[tone].dot)} />;
}

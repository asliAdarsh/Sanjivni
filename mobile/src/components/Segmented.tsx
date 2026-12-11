import { Pressable, View } from "react-native";

import { cn } from "../lib/cn";
import { AppText } from "./AppText";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: Array<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <View
      className={cn(
        "flex-row flex-wrap gap-1 rounded-pill border border-line bg-ash p-1 dark:border-graphite dark:bg-obsidian",
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            className={cn(
              "flex-1 items-center rounded-pill px-3 py-1.5",
              active ? "bg-ink dark:bg-chalk" : "bg-transparent",
            )}
          >
            <AppText
              variant="caption"
              className={cn("font-semibold", active ? "text-paper dark:text-obsidian" : "text-muted dark:text-chalk/60")}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

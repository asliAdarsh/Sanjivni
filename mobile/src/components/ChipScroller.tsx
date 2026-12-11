import { Pressable, ScrollView } from "react-native";

import { cn } from "../lib/cn";
import { AppText } from "./AppText";

export interface ChipOption<T extends string> {
  value: T;
  label: string;
}

/** Single-line, horizontally scrollable filter bars. */
export function ChipScroller<T extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: Array<ChipOption<T>>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerClassName={cn("gap-1.5 py-0.5", className)}
      keyboardShouldPersistTaps="handled"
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
              "shrink-0 rounded-pill border px-3 py-1.5",
              active
                ? "border-ink bg-ink dark:border-chalk dark:bg-chalk"
                : "border-line bg-paper dark:border-graphite dark:bg-charcoal",
            )}
          >
            <AppText
              variant="caption"
              numberOfLines={1}
              className={cn("font-semibold", active ? "text-paper dark:text-obsidian" : "")}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

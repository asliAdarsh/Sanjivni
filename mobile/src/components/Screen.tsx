import type { ReactNode } from "react";
import { ScrollView, View, type ViewProps } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { cn } from "../lib/cn";
import { AppText } from "./AppText";

export function Screen({ className, children, ...rest }: ViewProps & { className?: string }) {
  return (
    <SafeAreaView edges={["left", "right"]} className="flex-1 bg-paper dark:bg-obsidian">
      <View className={cn("flex-1", className)} {...rest}>
        {children}
      </View>
    </SafeAreaView>
  );
}

export function ScreenScroll({
  children,
  className,
  contentClassName,
}: {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  return (
    <Screen>
      <ScrollView
        className={cn("flex-1", className)}
        contentContainerClassName={cn("gap-4 px-4 pb-28 pt-3", contentClassName)}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </Screen>
  );
}

export function SectionTitle({
  title,
  action,
}: {
  title: string;
  action?: ReactNode;
}) {
  return (
    <View className="mt-1 flex-row items-center justify-between">
      <AppText variant="label">{title}</AppText>
      {action}
    </View>
  );
}

import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";

import { cn } from "../lib/cn";
import { AppText } from "./AppText";

export type ButtonVariant = "primary" | "danger" | "ghost" | "subtle";

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
  compact?: boolean;
}

const CONTAINER: Record<ButtonVariant, string> = {
  primary: "bg-ink dark:bg-chalk border border-ink dark:border-chalk",
  danger: "bg-crimson border border-crimson",
  ghost: "bg-transparent border border-line dark:border-graphite",
  subtle: "bg-ash dark:bg-graphite border border-transparent",
};

const TEXT: Record<ButtonVariant, string> = {
  primary: "text-paper dark:text-obsidian",
  danger: "text-white",
  ghost: "text-ink dark:text-chalk",
  subtle: "text-ink dark:text-chalk",
};

export function Button({
  title,
  onPress,
  variant = "primary",
  disabled,
  loading,
  className,
  compact,
}: ButtonProps) {
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive }}
      disabled={inactive}
      onPress={onPress}
      className={cn(
        "flex-row items-center justify-center gap-2 rounded-pill",
        compact ? "px-3 py-1.5" : "px-4 py-3",
        CONTAINER[variant],
        inactive && "opacity-40",
        className,
      )}
    >
      {loading ? <ActivityIndicator size="small" color={variant === "primary" ? "#FFFFFF" : "#DC2626"} /> : null}
      <AppText
        variant="heading"
        className={cn("text-[14px] leading-5", TEXT[variant])}
        numberOfLines={1}
      >
        {title}
      </AppText>
    </Pressable>
  );
}

export function IconButton({
  children,
  onPress,
  label,
  className,
}: {
  children: ReactNode;
  onPress: () => void;
  label: string;
  className?: string;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={onPress}
      className={cn(
        "h-9 w-9 items-center justify-center rounded-full border border-line bg-paper dark:border-graphite dark:bg-charcoal",
        className,
      )}
    >
      {children}
    </Pressable>
  );
}

export function ButtonRow({ children }: { children: ReactNode }) {
  return <View className="flex-row flex-wrap gap-2">{children}</View>;
}

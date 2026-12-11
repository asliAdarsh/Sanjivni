import { Text, type TextProps } from "react-native";

import { cn } from "../lib/cn";

export type TextVariant = "display" | "title" | "heading" | "body" | "caption" | "label" | "mono";

const VARIANTS: Record<TextVariant, string> = {
  display: "text-[32px] leading-9 font-semibold tracking-tight text-ink dark:text-chalk",
  title: "text-[22px] leading-7 font-semibold tracking-tight text-ink dark:text-chalk",
  heading: "text-[16px] leading-6 font-semibold text-ink dark:text-chalk",
  body: "text-[14px] leading-5 text-ink dark:text-chalk",
  caption: "text-[12px] leading-4 text-muted dark:text-chalk/60",
  label: "text-[11px] leading-4 font-semibold uppercase tracking-[1.2px] text-muted dark:text-chalk/50",
  mono: "text-[13px] leading-5 font-mono text-ink dark:text-chalk",
};

interface AppTextProps extends TextProps {
  variant?: TextVariant;
  className?: string;
}

export function AppText({ variant = "body", className, ...rest }: AppTextProps) {
  return <Text className={cn(VARIANTS[variant], className)} {...rest} />;
}

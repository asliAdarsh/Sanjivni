import { View, type ViewProps } from "react-native";

import { cn } from "../lib/cn";

interface CardProps extends ViewProps {
  className?: string;
  padded?: boolean;
}

export function Card({ className, padded = true, ...rest }: CardProps) {
  return (
    <View
      className={cn(
        "rounded-card border border-line bg-paper dark:border-graphite dark:bg-charcoal",
        padded && "p-4",
        className,
      )}
      {...rest}
    />
  );
}

export function Divider({ className }: { className?: string }) {
  return <View className={cn("h-px w-full bg-line dark:bg-graphite", className)} />;
}

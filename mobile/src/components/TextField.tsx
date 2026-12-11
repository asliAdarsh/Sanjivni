import { TextInput, View, type TextInputProps } from "react-native";

import { cn } from "../lib/cn";
import { AppText } from "./AppText";

interface TextFieldProps extends TextInputProps {
  label?: string;
  hint?: string;
  error?: string | null;
  className?: string;
}

export function TextField({ label, hint, error, className, ...rest }: TextFieldProps) {
  return (
    <View className={cn("gap-1.5", className)}>
      {label ? <AppText variant="label">{label}</AppText> : null}
      <TextInput
        className={cn(
          "rounded-xl border border-line bg-paper px-3 py-2.5 text-[14px] text-ink dark:border-graphite dark:bg-obsidian dark:text-chalk",
          error && "border-crimson dark:border-crimson",
        )}
        placeholderTextColor="#71717A"
        autoCapitalize="none"
        autoCorrect={false}
        {...rest}
      />
      {error ? (
        <AppText variant="caption" className="text-crimson">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption">{hint}</AppText>
      ) : null}
    </View>
  );
}

export function FormRow({ children }: { children: React.ReactNode }) {
  return <View className="flex-row gap-2">{children}</View>;
}

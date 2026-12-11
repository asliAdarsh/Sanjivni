import { Switch, View } from "react-native";

import { AppText } from "./AppText";

export function ToggleRow({
  label,
  hint,
  value,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View className="flex-row items-start justify-between gap-4 py-2">
      <View className="flex-1 gap-0.5">
        <AppText variant="body" className="font-medium">
          {label}
        </AppText>
        {hint ? <AppText variant="caption">{hint}</AppText> : null}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ false: "#E4E4E7", true: "#DC2626" }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

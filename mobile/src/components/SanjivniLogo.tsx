import { Activity } from "lucide-react-native";
import { View } from "react-native";

import { AppText } from "./AppText";

export function SanjivniLogo({ compact = false }: { compact?: boolean }) {
  return (
    <View
      accessibilityLabel="Sanjivni"
      className="flex-row items-center gap-2"
      style={{ height: 32 }}
    >
      <View
        className="items-center justify-center rounded-lg bg-crimson"
        style={{ width: compact ? 24 : 28, height: compact ? 24 : 28 }}
      >
        <Activity size={compact ? 14 : 17} color="#FFFFFF" strokeWidth={2.6} />
      </View>
      <AppText variant="heading" className="text-[16px] tracking-tight">
        Sanjivni
      </AppText>
    </View>
  );
}

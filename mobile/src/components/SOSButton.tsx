import { ActivityIndicator, Pressable, View } from "react-native";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react-native";

import { AppText } from "./AppText";

export function SOSButton({
  onPress,
  loading,
  disabled,
}: {
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <View className="items-center gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("sos.button")}
        onPress={onPress}
        disabled={disabled || loading}
        className="h-28 w-28 items-center justify-center rounded-full bg-crimson"
        style={{
          shadowColor: "#DC2626",
          shadowOpacity: 0.35,
          shadowRadius: 18,
          shadowOffset: { width: 0, height: 8 },
        }}
      >
        {loading ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <>
            <AlertTriangle size={22} color="#FFFFFF" />
            <AppText variant="heading" className="mt-1 text-[20px] text-white">
              SOS
            </AppText>
          </>
        )}
      </Pressable>
      <AppText variant="caption">{t("sos.offline_hint")}</AppText>
    </View>
  );
}

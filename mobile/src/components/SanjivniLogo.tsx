import { Image, View } from "react-native";

import { AppText } from "./AppText";

export function SanjivniLogo({
  size = 28,
  showText = true,
}: {
  size?: number;
  showText?: boolean;
}) {
  return (
    <View accessibilityLabel="Sanjivni" className="flex-row items-center gap-2">
      <View
        className="overflow-hidden bg-white"
        style={{ width: size, height: size, borderRadius: Math.max(6, size / 5) }}
      >
        <Image
          source={require("../../assets/logo.jpeg")}
          style={{ width: size, height: size }}
          resizeMode="contain"
        />
      </View>
      {showText ? (
        <AppText variant="heading" className="text-[16px] tracking-tight">
          Sanjivni
        </AppText>
      ) : null}
    </View>
  );
}

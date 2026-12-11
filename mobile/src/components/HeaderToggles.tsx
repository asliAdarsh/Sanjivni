import { Moon, Sun } from "lucide-react-native";
import { Pressable, useColorScheme, View } from "react-native";
import { useTranslation } from "react-i18next";

import { resolveTheme } from "../lib/theme";
import { useSettingsStore } from "../store/useSettingsStore";
import { AppText } from "./AppText";

export function ThemeToggle() {
  const system = useColorScheme();
  const theme = useSettingsStore((state) => state.theme);
  const setTheme = useSettingsStore((state) => state.setTheme);
  const effective = resolveTheme(theme, system);

  return (
    <Pressable
      accessibilityLabel={effective === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      onPress={() => setTheme(effective === "dark" ? "light" : "dark")}
      className="h-9 w-9 items-center justify-center rounded-full border border-line bg-paper dark:border-graphite dark:bg-charcoal"
    >
      {effective === "dark" ? <Sun size={16} color="#F4F4F5" /> : <Moon size={16} color="#18181B" />}
    </Pressable>
  );
}

export function LanguageToggle() {
  const { i18n } = useTranslation();
  const setLanguage = useSettingsStore((state) => state.setLanguage);
  const isHindi = i18n.language === "hi";
  return (
    <Pressable
      accessibilityLabel={isHindi ? "Switch to English" : "हिंदी में बदलें"}
      onPress={() => setLanguage(isHindi ? "en" : "hi")}
      className="h-9 items-center justify-center rounded-full border border-line bg-paper px-3 dark:border-graphite dark:bg-charcoal"
    >
      <AppText variant="caption" className="font-semibold">
        {isHindi ? "EN" : "हिं"}
      </AppText>
    </Pressable>
  );
}

export function HeaderToggles() {
  return (
    <View className="flex-row items-center gap-2 pr-4">
      <LanguageToggle />
      <ThemeToggle />
    </View>
  );
}

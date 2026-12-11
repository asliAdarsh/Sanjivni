import "react-native-gesture-handler";

import {
  DarkTheme,
  DefaultTheme,
  Stack,
  ThemeProvider,
  useRouter,
  useSegments,
} from "expo-router";
import { StatusBar } from "expo-status-bar";
import { colorScheme, useColorScheme } from "nativewind";
import { useEffect } from "react";
import { ActivityIndicator, View } from "react-native";

import "../src/global.css";
import "../src/lib/backgroundTasks";
import { AppText } from "../src/components/AppText";
import { useAuthStore } from "../src/store/useAuthStore";
import { useNetworkStore } from "../src/store/useNetworkStore";
import { useSettingsStore } from "../src/store/useSettingsStore";

export default function RootLayout() {
  const hydrate = useAuthStore((state) => state.hydrate);
  const initializing = useAuthStore((state) => state.initializing);
  const session = useAuthStore((state) => state.session);
  const theme = useSettingsStore((state) => state.theme);
  const { colorScheme: activeScheme } = useColorScheme();
  const segments = useSegments();
  const router = useRouter();
  const dark = activeScheme === "dark";

  useEffect(() => {
    colorScheme.set(theme);
  }, [theme]);

  useEffect(() => {
    void hydrate();
    void useNetworkStore.getState().start();
  }, [hydrate]);

  useEffect(() => {
    if (initializing) return;
    const inAuthGroup = segments[0] === "(auth)";
    if (!session && !inAuthGroup) router.replace("/(auth)/login");
    else if (session && inAuthGroup) router.replace("/(tabs)/explore");
  }, [session, initializing, segments, router]);

  const navigationTheme = {
    ...(dark ? DarkTheme : DefaultTheme),
    colors: {
      ...(dark ? DarkTheme : DefaultTheme).colors,
      primary: "#DC2626",
      background: dark ? "#09090B" : "#FFFFFF",
      card: dark ? "#09090B" : "#FFFFFF",
      text: dark ? "#F4F4F5" : "#18181B",
      border: dark ? "#27272A" : "#E4E4E7",
      notification: "#DC2626",
    },
  };

  if (initializing) {
    return (
      <View className="flex-1 items-center justify-center gap-3 bg-paper dark:bg-obsidian">
        <ActivityIndicator color="#DC2626" />
        <AppText variant="caption">Sanjivni</AppText>
      </View>
    );
  }

  return (
    <ThemeProvider value={navigationTheme}>
      <StatusBar style={dark ? "light" : "dark"} />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(auth)" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="index" />
      </Stack>
    </ThemeProvider>
  );
}

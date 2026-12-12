import { Tabs } from "expo-router";
import { useTranslation } from "react-i18next";
import { HeartPulse, Map as MapIcon, Radio, Tent, UserRound } from "lucide-react-native";
import { useColorScheme } from "nativewind";
import { useEffect } from "react";

import { GlobalSOSAlert } from "../../src/components/GlobalSOSAlert";
import { SanjivniLogo } from "../../src/components/SanjivniLogo";
import { useDeadmanWatcher } from "../../src/hooks/useDeadmanWatcher";
import { useAutoRegionSync } from "../../src/hooks/useAutoSync";
import { useOfflineSync } from "../../src/hooks/useOfflineSync";
import { usePushNotifications } from "../../src/hooks/usePushNotifications";
import { useRealtimeSOS } from "../../src/hooks/useRealtimeSOS";
import { useAuthStore, isStaffRole } from "../../src/store/useAuthStore";
import { useExploreStore } from "../../src/store/useExploreStore";
import { useEffectiveLocation, useLocationStore } from "../../src/store/useLocationStore";

export default function TabsLayout() {
  const { t } = useTranslation();
  const profile = useAuthStore((state) => state.profile);
  const staff = isStaffRole(profile?.role);
  const location = useEffectiveLocation();
  const startLocation = useLocationStore((state) => state.start);
  const hydrateExplore = useExploreStore((state) => state.hydrate);
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === "dark";

  useDeadmanWatcher();
  useOfflineSync();
  usePushNotifications();
  useAutoRegionSync(location);
  useRealtimeSOS(location, staff);

  useEffect(() => {
    void startLocation();
    hydrateExplore();
  }, [startLocation, hydrateExplore]);

  return (
    <>
      <Tabs
        screenOptions={{
          headerTitle: () => <SanjivniLogo />,
          headerTitleAlign: "center",
          headerStyle: { backgroundColor: dark ? "#09090B" : "#FFFFFF" },
          headerTitleStyle: { fontWeight: "600", fontSize: 16 },
          headerShadowVisible: false,
          tabBarActiveTintColor: "#DC2626",
          tabBarInactiveTintColor: dark ? "#71717A" : "#A1A1AA",
          tabBarStyle: {
            backgroundColor: dark ? "#09090B" : "#FFFFFF",
            borderTopColor: dark ? "#27272A" : "#E4E4E7",
            height: 64,
            paddingTop: 6,
            paddingBottom: 8,
          },
          tabBarLabelStyle: { fontSize: 11, fontWeight: "600" },
          tabBarHideOnKeyboard: true,
        }}
      >
        <Tabs.Screen
          name="explore"
          options={{
            title: t("nav.explore"),
            headerRight: () => null,
            tabBarIcon: ({ color }) => <MapIcon size={20} color={color} />,
          }}
        />
        <Tabs.Screen
          name="survival"
          options={{
            title: t("nav.survival"),
            tabBarIcon: ({ color }) => <HeartPulse size={20} color={color} />,
          }}
        />
        <Tabs.Screen
          name="camp"
          options={{
            title: t("nav.camp"),
            href: staff ? undefined : null,
            tabBarIcon: ({ color }) => <Tent size={20} color={color} />,
          }}
        />
        <Tabs.Screen
          name="tactical"
          options={{
            title: t("nav.tactical"),
            href: staff ? undefined : null,
            tabBarIcon: ({ color }) => <Radio size={20} color={color} />,
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: t("nav.profile"),
            headerRight: () => null,
            tabBarIcon: ({ color }) => <UserRound size={20} color={color} />,
          }}
        />
      </Tabs>
      {staff ? <GlobalSOSAlert /> : null}
    </>
  );
}

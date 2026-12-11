import { LogOut, QrCode, ShieldCheck } from "lucide-react-native";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Modal, Pressable, ScrollView, View } from "react-native";
import QRCode from "react-native-qrcode-svg";

import { AppText } from "../components/AppText";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ScreenScroll, SectionTitle } from "../components/Screen";
import { Segmented } from "../components/Segmented";
import { TextField } from "../components/TextField";
import { ToggleRow } from "../components/ToggleRow";
import { DEMO_LOCATIONS } from "../lib/theme";
import { isStaffRole, useAuthStore } from "../store/useAuthStore";
import { VolunteerScanModal } from "../components/VolunteerScanModal";
import { useSettingsStore } from "../store/useSettingsStore";
import type { Skill, ThemeMode } from "../types";

const SKILLS: Skill[] = [
  "first_aid",
  "driving",
  "cooking",
  "local_guide",
  "translation",
  "medical",
  "logistics",
];

export default function ProfileScreen() {
  const { t, i18n } = useTranslation();
  const profile = useAuthStore((state) => state.profile);
  const updateProfile = useAuthStore((state) => state.updateProfile);
  const signOut = useAuthStore((state) => state.signOut);
  const busy = useAuthStore((state) => state.busy);
  const theme = useSettingsStore((state) => state.theme);
  const setTheme = useSettingsStore((state) => state.setTheme);
  const language = useSettingsStore((state) => state.language);
  const setLanguage = useSettingsStore((state) => state.setLanguage);
  const demoMode = useSettingsStore((state) => state.demoMode);
  const demoLat = useSettingsStore((state) => state.demoLat);
  const demoLng = useSettingsStore((state) => state.demoLng);
  const setDemoLocation = useSettingsStore((state) => state.setDemoLocation);
  const toggleDemoMode = useSettingsStore((state) => state.toggleDemoMode);

  const [fullName, setFullName] = useState(profile?.full_name ?? "");
  const [phone, setPhone] = useState(profile?.phone ?? "");
  const [emergencyContact, setEmergencyContact] = useState(profile?.emergency_contact ?? "");
  const [volunteer, setVolunteer] = useState(profile?.volunteer_available ?? false);
  const [skills, setSkills] = useState<Skill[]>(profile?.skills ?? []);
  const [qrOpen, setQrOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);

  if (!profile) {
    return (
      <ScreenScroll>
        <Card>
          <AppText variant="body">{t("auth.session_expired")}</AppText>
        </Card>
      </ScreenScroll>
    );
  }

  const toggleSkill = (skill: Skill) => {
    setSkills((current) =>
      current.includes(skill) ? current.filter((item) => item !== skill) : [...current, skill],
    );
  };

  const save = async () => {
    const ok = await updateProfile({
      full_name: fullName.trim(),
      phone: phone.trim() || null,
      emergency_contact: emergencyContact.trim() || null,
      volunteer_available: volunteer,
      skills,
      preferred_language: language,
      theme_preference: theme,
      demo_mode: demoMode,
      demo_lat: demoLat,
      demo_lng: demoLng,
    });
    if (ok) {
      await setLanguage(language);
      Alert.alert(t("profile.title"), t("profile.saved"));
    }
  };

  const badgeValue = JSON.stringify({
    v: 1,
    type: "sanjivni-volunteer",
    profile_id: profile.id,
    name: profile.full_name,
    skills,
  });

  return (
    <ScreenScroll>
      <View className="flex-row items-start justify-between">
        <View className="gap-1">
          <AppText variant="display">{t("profile.title")}</AppText>
          <AppText variant="caption">{t(`roles.${profile.role}`)}</AppText>
        </View>
        <Badge tone="stable" label={profile.role === "civilian" ? t("roles.civilian") : t(`roles.${profile.role}`)} />
      </View>

      <SectionTitle title={t("profile.account")} />
      <Card className="gap-3">
        <TextField label={t("auth.full_name")} value={fullName} onChangeText={setFullName} autoCapitalize="words" />
        <TextField label={t("auth.phone")} value={phone} onChangeText={setPhone} keyboardType="phone-pad" hint={t("profile.phone_hint")} />
        <TextField
          label={t("auth.emergency_contact")}
          value={emergencyContact}
          onChangeText={setEmergencyContact}
          keyboardType="phone-pad"
          hint={t("profile.emergency_contact_hint")}
        />
        {profile.assigned_pcode ? (
          <View className="flex-row items-center justify-between">
            <AppText variant="caption">{t("profile.pcode")}</AppText>
            <AppText variant="mono">{profile.assigned_pcode}</AppText>
          </View>
        ) : null}
      </Card>

      <SectionTitle title={t("profile.preferences")} />
      <Card className="gap-4">
        <View className="gap-1.5">
          <AppText variant="label">{t("profile.language")}</AppText>
          <Segmented
            value={language}
            onChange={setLanguage}
            options={[
              { value: "en", label: "English" },
              { value: "hi", label: "हिंदी" },
            ]}
          />
        </View>
        <View className="gap-1.5">
          <AppText variant="label">{t("profile.theme")}</AppText>
          <Segmented<ThemeMode>
            value={theme}
            onChange={setTheme}
            options={[
              { value: "light", label: t("profile.light") },
              { value: "dark", label: t("profile.dark") },
              { value: "system", label: t("profile.system") },
            ]}
          />
        </View>
      </Card>

      <SectionTitle title={t("profile.volunteer")} />
      <Card className="gap-3">
        <ToggleRow
          label={t("profile.available")}
          hint={t("profile.badge")}
          value={volunteer}
          onChange={setVolunteer}
        />
        <View className="gap-1.5">
          <AppText variant="label">{t("profile.skills")}</AppText>
          <View className="flex-row flex-wrap gap-1.5">
            {SKILLS.map((skill) => {
              const active = skills.includes(skill);
              return (
                <Pressable
                  key={skill}
                  onPress={() => toggleSkill(skill)}
                  className={`rounded-pill border px-3 py-1 ${
                    active
                      ? "border-emerald bg-emerald/10"
                      : "border-line bg-paper dark:border-graphite dark:bg-obsidian"
                  }`}
                >
                  <AppText variant="caption" className={active ? "font-semibold text-emerald" : ""}>
                    {t(`skills.${skill}`)}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </View>
        <Button variant="ghost" title={t("profile.qr")} onPress={() => setQrOpen(true)} />
        {isStaffRole(profile.role) ? (
          <Button
            variant="subtle"
            title={t("profile.scan_volunteer")}
            onPress={() => setScanOpen(true)}
          />
        ) : null}
      </Card>

      <SectionTitle title={t("profile.location")} />
      <Card className="gap-3">
        <ToggleRow
          label={t("profile.demo_mode")}
          hint={t("profile.demo_hint")}
          value={demoMode}
          onChange={() => toggleDemoMode()}
        />
        {demoMode ? (
          <View className="gap-3">
            <AppText variant="label">{t("profile.demo_location")}</AppText>
            {Object.entries(DEMO_LOCATIONS).map(([key, preset]) => {
              const active = demoLat === preset.lat && demoLng === preset.lng;
              return (
                <Pressable
                  key={key}
                  onPress={() => setDemoLocation(preset.lat, preset.lng)}
                  className={`rounded-xl border px-3 py-2 ${
                    active
                      ? "border-crimson bg-crimson/5"
                      : "border-line dark:border-graphite"
                  }`}
                >
                  <AppText variant="heading" className="text-[14px]">
                    {t(preset.labelKey)}
                  </AppText>
                  <AppText variant="caption">
                    {preset.lat.toFixed(4)}, {preset.lng.toFixed(4)}
                  </AppText>
                </Pressable>
              );
            })}
            <Badge tone="low" label={t("demo.banner")} className="self-start" />
          </View>
        ) : null}
      </Card>

      <Button title={t("profile.save_profile")} onPress={() => void save()} loading={busy} />

      <Card className="gap-2">
        <View className="flex-row items-center gap-2">
          <ShieldCheck size={16} color="#059669" />
          <AppText variant="caption">
            {t("profile.version")} 1.0.0 · {profile.id.slice(0, 8)}
          </AppText>
        </View>
        <Button
          variant="ghost"
          title={t("auth.sign_out")}
          onPress={() =>
            Alert.alert(t("auth.sign_out"), t("auth.sign_out"), [
              { text: t("common.cancel"), style: "cancel" },
              { text: t("auth.sign_out"), style: "destructive", onPress: () => void signOut() },
            ])
          }
        />
        <View className="flex-row items-center gap-1">
          <LogOut size={12} color="#71717A" />
          <AppText variant="caption">{t("auth.session_expired")}</AppText>
        </View>
      </Card>

      <Modal visible={qrOpen} transparent animationType="fade" onRequestClose={() => setQrOpen(false)}>
        <View className="flex-1 items-center justify-center bg-obsidian/70 px-6">
          <Card className="w-full items-center gap-4">
            <View className="flex-row items-center gap-2">
              <QrCode size={18} color="#DC2626" />
              <AppText variant="title">{t("profile.qr")}</AppText>
            </View>
            <View className="rounded-2xl bg-white p-4">
              <QRCode value={badgeValue} size={200} backgroundColor="#FFFFFF" color="#09090B" />
            </View>
            <AppText variant="heading">{profile.full_name}</AppText>
            <AppText variant="caption" className="text-center">
              {t("profile.badge")}
            </AppText>
            <ScrollView horizontal contentContainerClassName="gap-1">
              {skills.map((skill) => (
                <Badge key={skill} tone="stable" label={t(`skills.${skill}`)} />
              ))}
            </ScrollView>
            <Button variant="ghost" title={t("common.close")} onPress={() => setQrOpen(false)} />
          </Card>
        </View>
      </Modal>

      <VolunteerScanModal visible={scanOpen} onClose={() => setScanOpen(false)} />
    </ScreenScroll>
  );
}

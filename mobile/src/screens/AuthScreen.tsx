import { useRouter } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { ShieldPlus } from "lucide-react-native";

import { AppText } from "../components/AppText";
import { Badge } from "../components/Badge";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { HeaderToggles } from "../components/HeaderToggles";
import { Segmented } from "../components/Segmented";
import { TextField } from "../components/TextField";
import { translateError } from "../lib/i18nError";
import { useAuthStore } from "../store/useAuthStore";
import type { UserRole } from "../types";

const ROLES: UserRole[] = ["civilian", "rescuer", "camp_admin", "planner"];
const HINT_KEY: Record<UserRole, string> = {
  civilian: "auth.civilian_hint",
  rescuer: "auth.rescuer_hint",
  camp_admin: "auth.camp_admin_hint",
  planner: "auth.planner_hint",
};

type Mode = "login" | "signup";

export default function AuthScreen({ mode }: { mode: Mode }) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const signIn = useAuthStore((state) => state.signIn);
  const signUp = useAuthStore((state) => state.signUp);
  const busy = useAuthStore((state) => state.busy);
  const storeError = useAuthStore((state) => state.error);
  const sessionExpired = useAuthStore((state) => state.sessionExpired);
  const clearError = useAuthStore((state) => state.clearError);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [emergencyContact, setEmergencyContact] = useState("");
  const [assignedPcode, setAssignedPcode] = useState("");
  const [role, setRole] = useState<UserRole>("civilian");
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    clearError();
  }, [mode, clearError]);

  const roleOptions = useMemo(
    () => ROLES.map((value) => ({ value, label: t(`roles.${value}`) })),
    [t, i18n.language],
  );

  const submit = async () => {
    setLocalError(null);
    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
    if (!emailOk) {
      setLocalError(t("auth.email_invalid"));
      return;
    }
    if (password.length < 8) {
      setLocalError(t("auth.password_min"));
      return;
    }
    if (mode === "signup" && fullName.trim().length < 2) {
      setLocalError(t("auth.name_required"));
      return;
    }

    if (mode === "login") {
      await signIn(email, password);
      return;
    }

    const result = await signUp({
      email,
      password,
      fullName,
      phone: phone.trim() || undefined,
      emergencyContact: emergencyContact.trim() || undefined,
      role,
      assignedPcode: assignedPcode.trim() || undefined,
    });
    if (result.ok && result.needsConfirmation) {
      Alert.alert(t("auth.sign_up"), t("auth.confirm_email"));
      router.replace("/(auth)/login");
    }
  };

  const error = translateError(t, localError ?? storeError);

  return (
    <View className="flex-1 bg-paper dark:bg-obsidian">
      <View className="flex-row justify-end pt-12 pr-4">
        <HeaderToggles />
      </View>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        className="flex-1"
      >
        <ScrollView
          contentContainerClassName="gap-5 px-5 pb-16 pt-4"
          keyboardShouldPersistTaps="handled"
        >
          <View className="gap-2">
            <View className="h-10 w-10 items-center justify-center rounded-xl bg-crimson">
              <ShieldPlus size={22} color="#FFFFFF" />
            </View>
            <AppText variant="display">{t("app.name")}</AppText>
            <AppText variant="body" className="text-muted dark:text-chalk/60">
              {t("app.tagline")}
            </AppText>
          </View>

          {sessionExpired ? (
            <View className="rounded-xl border border-amber/40 bg-amber/10 px-3 py-2">
              <AppText variant="heading" className="text-[13px] text-amber">
                {t("auth.sign_in_again")}
              </AppText>
              <AppText variant="caption" className="text-amber">
                {t("auth.session_expired_banner")}
              </AppText>
            </View>
          ) : null}

          <Segmented
            value={mode}
            onChange={(value) => router.replace(value === "login" ? "/(auth)/login" : "/(auth)/signup")}
            options={[
              { value: "login", label: t("auth.sign_in") },
              { value: "signup", label: t("auth.sign_up") },
            ]}
          />

          <Card className="gap-4">
            <View className="gap-1">
              <AppText variant="title">
                {mode === "login" ? t("auth.welcome_back") : t("auth.sign_up")}
              </AppText>
              <AppText variant="caption">
                {mode === "login" ? t("auth.sign_in_hint") : t("auth.create_hint")}
              </AppText>
            </View>

            {mode === "signup" ? (
              <TextField
                label={t("auth.full_name")}
                value={fullName}
                onChangeText={setFullName}
                autoCapitalize="words"
                placeholder="Aarav Sharma"
              />
            ) : null}

            <TextField
              label={t("auth.email")}
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              placeholder="you@example.com"
              textContentType="emailAddress"
            />
            <TextField
              label={t("auth.password")}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              placeholder="••••••••"
              textContentType="password"
            />

            {mode === "signup" ? (
              <>
                <View className="flex-row gap-2">
                  <TextField
                    className="flex-1"
                    label={t("auth.phone")}
                    value={phone}
                    onChangeText={setPhone}
                    keyboardType="phone-pad"
                    placeholder="+91…"
                  />
                  <TextField
                    className="flex-1"
                    label={t("auth.emergency_contact")}
                    value={emergencyContact}
                    onChangeText={setEmergencyContact}
                    keyboardType="phone-pad"
                    placeholder="+91…"
                  />
                </View>

                <View className="gap-2">
                  <AppText variant="label">{t("auth.role")}</AppText>
                  <View className="gap-2">
                    {roleOptions.map((option) => {
                      const active = option.value === role;
                      return (
                        <Pressable
                          key={option.value}
                          onPress={() => setRole(option.value)}
                          className={`rounded-xl border px-3 py-2.5 ${
                            active
                              ? "border-ink bg-ink dark:border-chalk dark:bg-chalk"
                              : "border-line bg-paper dark:border-graphite dark:bg-obsidian"
                          }`}
                        >
                          <AppText
                            variant="heading"
                            className={active ? "text-[14px] text-paper dark:text-obsidian" : "text-[14px]"}
                          >
                            {option.label}
                          </AppText>
                          <AppText
                            variant="caption"
                            className={active ? "text-paper/70 dark:text-obsidian/70" : ""}
                          >
                            {t(HINT_KEY[option.value])}
                          </AppText>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {role === "camp_admin" || role === "planner" ? (
                  <TextField
                    label={t("auth.assigned_pcode")}
                    value={assignedPcode}
                    onChangeText={setAssignedPcode}
                    hint={t("auth.assigned_pcode_hint")}
                    autoCapitalize="none"
                    placeholder="osm:R12345"
                  />
                ) : null}
              </>
            ) : null}

            {error ? (
              <Badge tone="critical" label={error} className="self-start" />
            ) : null}

            <Button
              title={mode === "login" ? t("auth.sign_in") : t("auth.sign_up")}
              onPress={() => void submit()}
              loading={busy}
            />

            <ButtonsSwitch mode={mode} />
          </Card>

          <AppText variant="caption" className="text-center">
            {t("app.subtitle")}
          </AppText>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

function ButtonsSwitch({ mode }: { mode: Mode }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.replace(mode === "login" ? "/(auth)/signup" : "/(auth)/login")}
      accessibilityRole="button"
    >
      <AppText variant="caption" className="text-center font-semibold text-crimson">
        {mode === "login" ? t("auth.no_account") : t("auth.have_account")}
      </AppText>
    </Pressable>
  );
}

import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, Modal, Pressable, ScrollView, View } from "react-native";
import { QrCode, ScanLine, X } from "lucide-react-native";

import { requireSupabase } from "../lib/supabase";
import { useAuthStore } from "../store/useAuthStore";
import type { Skill } from "../types";
import { AppText } from "./AppText";
import { Badge } from "./Badge";
import { Button } from "./Button";
import { Card } from "./Card";

interface VolunteerInfo {
  id: string;
  full_name: string;
  phone: string | null;
  skills: Skill[];
  volunteer_available: boolean;
  last_seen_at: string | null;
}

export function VolunteerScanModal({
  visible,
  onClose,
  campId,
  onCheckedIn,
}: {
  visible: boolean;
  onClose: () => void;
  campId?: string | null;
  onCheckedIn?: () => void;
}) {
  const { t } = useTranslation();
  const profile = useAuthStore((state) => state.profile);
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [volunteer, setVolunteer] = useState<VolunteerInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reset = useCallback(() => {
    setScanned(false);
    setVolunteer(null);
    setError(null);
    setBusy(false);
  }, []);

  useEffect(() => {
    if (visible) reset();
  }, [visible, reset]);

  const verify = async (data: string) => {
    if (scanned || busy) return;
    setScanned(true);
    setError(null);
    try {
      const parsed = JSON.parse(data) as {
        type?: string;
        profile_id?: string;
      };
      if (parsed.type !== "sanjivni-volunteer" || typeof parsed.profile_id !== "string") {
        setError(t("errors.qr_invalid"));
        return;
      }
      const client = requireSupabase();
      const { data: rows, error: queryError } = await client
        .from("profiles")
        .select("id,full_name,phone,skills,volunteer_available,last_seen_at")
        .eq("id", parsed.profile_id)
        .maybeSingle();
      if (queryError) throw queryError;
      if (!rows) {
        setError(t("errors.qr_invalid"));
        return;
      }
      setVolunteer(rows as unknown as VolunteerInfo);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      setError(t("errors.qr_invalid"));
    }
  };

  const checkIn = async () => {
    if (!volunteer || !campId || !profile) return;
    setBusy(true);
    try {
      const client = requireSupabase();
      const { error: shiftError } = await client.from("volunteer_shifts").insert({
        camp_id: campId,
        volunteer_id: volunteer.id,
        verified_by: profile.id,
        method: "qr",
      });
      if (shiftError) throw shiftError;
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onCheckedIn?.();
      onClose();
    } catch {
      Alert.alert(t("camp.volunteer_checkin"), t("errors.generic"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 justify-end bg-obsidian/70">
        <View className="max-h-[88%] rounded-t-3xl bg-paper p-5 dark:bg-charcoal">
          <ScrollView contentContainerClassName="gap-3" showsVerticalScrollIndicator={false}>
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center gap-2">
                {volunteer ? <QrCode size={18} color="#059669" /> : <ScanLine size={18} color="#DC2626" />}
                <AppText variant="title">{t("profile.scan_volunteer")}</AppText>
              </View>
              <Pressable onPress={onClose} accessibilityLabel={t("common.close")}>
                <X size={18} color="#71717A" />
              </Pressable>
            </View>

            {!volunteer ? (
              <>
                <View className="h-64 overflow-hidden rounded-xl border border-line dark:border-graphite">
                  {permission?.granted ? (
                    <CameraView
                      style={{ flex: 1 }}
                      facing="back"
                      barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                      onBarcodeScanned={scanned ? undefined : (event) => void verify(event.data)}
                    />
                  ) : (
                    <View className="flex-1 items-center justify-center gap-2 p-4">
                      <AppText variant="caption" className="text-center">
                        {t("errors.permission_camera")}
                      </AppText>
                      <Button
                        compact
                        title={t("common.confirm")}
                        onPress={() => void requestPermission()}
                      />
                    </View>
                  )}
                </View>
                <AppText variant="caption">{t("profile.scan_volunteer_hint")}</AppText>
                {error ? <Badge tone="critical" label={error} className="self-start" /> : null}
                {scanned ? (
                  <Button variant="ghost" title={t("profile.scan_again")} onPress={reset} />
                ) : null}
              </>
            ) : (
              <Card className="gap-3">
                <View className="flex-row items-start justify-between gap-2">
                  <View className="flex-1 gap-1">
                    <AppText variant="heading">{volunteer.full_name}</AppText>
                    <AppText variant="caption">{volunteer.phone ?? t("common.unknown")}</AppText>
                  </View>
                  <Badge
                    tone={volunteer.volunteer_available ? "stable" : "low"}
                    label={
                      volunteer.volunteer_available
                        ? t("profile.verified_volunteer")
                        : t("profile.not_available")
                    }
                  />
                </View>
                <View className="flex-row flex-wrap gap-1.5">
                  {volunteer.skills.map((skill) => (
                    <Badge key={skill} tone="stable" label={t(`skills.${skill}`)} />
                  ))}
                </View>
                <AppText variant="caption">
                  {t("common.last_seen")}:{" "}
                  {volunteer.last_seen_at
                    ? new Date(volunteer.last_seen_at).toLocaleString()
                    : t("common.unknown")}
                </AppText>
                {campId ? (
                  <Button
                    title={t("profile.check_in")}
                    loading={busy}
                    disabled={!volunteer.volunteer_available}
                    onPress={() => void checkIn()}
                  />
                ) : (
                  <Badge tone="stable" label={t("profile.volunteer_verified")} className="self-start" />
                )}
                <Button variant="ghost" title={t("profile.scan_again")} onPress={reset} />
              </Card>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

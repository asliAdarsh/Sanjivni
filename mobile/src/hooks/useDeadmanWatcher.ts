import * as Haptics from "expo-haptics";
import { Pedometer } from "expo-sensors";
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { useDeadmanStore, nearestShelter } from "../store/useDeadmanStore";
import { useEffectiveLocation } from "../store/useLocationStore";
import { useAuthStore } from "../store/useAuthStore";

/**
 * Foreground safety-timer watcher:
 * - Pedometer steps and app unlocks passively reset the server timer.
 * - Shelter zones pause escalation.
 * - T+0 local siren/vibration; T+15/T+30 are server-side (pg_cron / FastAPI).
 */
interface SoundLike {
  playAsync(): Promise<unknown>;
  stopAsync(): Promise<unknown>;
  unloadAsync(): Promise<unknown>;
}

interface AudioModule {
  setAudioModeAsync(mode: Record<string, unknown>): Promise<void>;
  Sound: {
    createAsync(source: number, options: Record<string, unknown>): Promise<{ sound: SoundLike }>;
  };
}

/** Lazy require keeps Expo Go alive even if the legacy expo-av module is absent. */
function loadAudio(): AudioModule {
  const module = require("expo-av") as { Audio: AudioModule };
  return module.Audio;
}

export function useDeadmanWatcher(): { level: 0 | 1 | 2 | 3 } {
  const profile = useAuthStore((state) => state.profile);
  const timer = useDeadmanStore((state) => state.timer);
  const checkIn = useDeadmanStore((state) => state.checkIn);
  const pause = useDeadmanStore((state) => state.pause);
  const alarmLevel = useDeadmanStore((state) => state.alarmLevel);
  const refresh = useDeadmanStore((state) => state.refresh);
  const location = useEffectiveLocation();
  const [level, setLevel] = useState<0 | 1 | 2 | 3>(0);
  const soundRef = useRef<SoundLike | null>(null);
  const lastUnlockCheckin = useRef(0);

  useEffect(() => {
    if (profile) void refresh();
  }, [profile?.id, refresh]);

  useEffect(() => {
    if (!timer?.armed) return;
    let subscription: { remove: () => void } | null = null;
    let cancelled = false;
    let baseline = 0;

    const start = async () => {
      try {
        if (!(await Pedometer.isAvailableAsync())) return;
        const permission = await Pedometer.requestPermissionsAsync();
        if (!permission.granted || cancelled) return;
        subscription = Pedometer.watchStepCount(({ steps }) => {
          if (steps - baseline >= 120) {
            baseline = steps;
            void checkIn("pedometer");
          }
        });
      } catch {
        // Step detection is best-effort; manual check-in remains available.
      }
    };
    void start();
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [timer?.armed, timer?.last_reset_at, checkIn]);

  useEffect(() => {
    if (!timer?.armed) return;
    const listener = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      const elapsed = Date.now() - new Date(timer.last_reset_at).getTime();
      if (elapsed > 120_000 && Date.now() - lastUnlockCheckin.current > 60_000) {
        lastUnlockCheckin.current = Date.now();
        void checkIn("unlock");
      }
    });
    return () => listener.remove();
  }, [timer?.armed, timer?.last_reset_at, checkIn]);

  useEffect(() => {
    if (!timer?.armed) {
      setLevel(0);
      return;
    }
    const tick = () => {
      setLevel(alarmLevel());
      const shelter = nearestShelter(location);
      if (shelter && !timer.paused_until) {
        void pause(`shelter:${shelter.id}`);
      }
    };
    tick();
    const interval = setInterval(tick, 30_000);
    return () => clearInterval(interval);
  }, [timer?.armed, timer?.paused_until, timer?.last_reset_at, timer?.interval_minutes, timer?.grace_minutes, location, alarmLevel, pause]);

  useEffect(() => {
    let hapticTimer: ReturnType<typeof setInterval> | undefined;

    const startAlarm = async () => {
      try {
        if (!soundRef.current) {
          const audio = loadAudio();
          await audio.setAudioModeAsync({ playsInSilentModeIOS: true, shouldDuckAndroid: false });
          const { sound } = await audio.Sound.createAsync(require("../../assets/siren.wav"), {
            isLooping: true,
            volume: 0.7,
          });
          soundRef.current = sound;
        }
        await soundRef.current.playAsync();
      } catch {
        // Haptics still fire if audio is unavailable.
      }
      hapticTimer = setInterval(() => {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      }, 2000);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    };

    const stopAlarm = async () => {
      clearInterval(hapticTimer);
      hapticTimer = undefined;
      try {
        await soundRef.current?.stopAsync();
      } catch {
        // ignore
      }
    };

    if (level > 0 && timer?.armed) void startAlarm();
    else void stopAlarm();

    return () => {
      clearInterval(hapticTimer);
    };
  }, [level, timer?.armed]);

  useEffect(
    () => () => {
      void soundRef.current?.unloadAsync();
      soundRef.current = null;
    },
    [],
  );

  return { level };
}

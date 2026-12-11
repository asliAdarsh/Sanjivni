import { Audio } from "expo-av";
import * as Haptics from "expo-haptics";
import { useEffect, useRef } from "react";

import { IncomingSOSModal } from "../components/IncomingSOSModal";
import { useTacticalStore } from "../store/useTacticalStore";

/** App-wide rescuer alert: siren + vibration + dispatch modal for new SOS. */
export function GlobalSOSAlert() {
  const incoming = useTacticalStore((state) => state.incoming);
  const soundEnabled = useTacticalStore((state) => state.soundEnabled);
  const dismiss = useTacticalStore((state) => state.dismissIncoming);
  const acknowledge = useTacticalStore((state) => state.acknowledge);
  const resolve = useTacticalStore((state) => state.resolve);
  const soundRef = useRef<Audio.Sound | null>(null);
  const hapticTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;

    const start = async () => {
      if (!incoming || !soundEnabled) return;
      try {
        await Audio.setAudioModeAsync({ playsInSilentModeIOS: true, shouldDuckAndroid: true });
        const { sound } = await Audio.Sound.createAsync(require("../../assets/siren.wav"), {
          isLooping: true,
          volume: 0.9,
        });
        if (cancelled) {
          await sound.unloadAsync();
          return;
        }
        soundRef.current = sound;
        await sound.playAsync();
      } catch {
        // Vibration still alerts the rescuer.
      }
      hapticTimer.current = setInterval(() => {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      }, 1500);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    };

    if (incoming && soundEnabled) void start();

    return () => {
      cancelled = true;
      clearInterval(hapticTimer.current);
      hapticTimer.current = undefined;
      const sound = soundRef.current;
      soundRef.current = null;
      if (sound) {
        void sound.stopAsync().then(() => sound.unloadAsync());
      }
    };
  }, [incoming?.id, soundEnabled]);

  if (!incoming) return null;
  return (
    <IncomingSOSModal
      beacon={incoming}
      onClose={dismiss}
      onAcknowledge={(id) => void acknowledge(id)}
      onResolve={(id) => void resolve(id)}
    />
  );
}

import { setAudioModeAsync, useAudioPlayer } from "expo-audio";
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
  const hapticTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const player = useAudioPlayer(require("../../assets/siren.wav"));

  useEffect(() => {
    let cancelled = false;

    const start = async () => {
      if (!incoming || !soundEnabled) return;
      try {
        await setAudioModeAsync({
          playsInSilentMode: true,
          interruptionMode: "duckOthers",
        });
        if (cancelled) return;
        player.loop = true;
        player.volume = 0.9;
        player.play();
        void player.seekTo(0).catch(() => undefined);
      } catch {
        // Vibration still alerts the rescuer if audio is unavailable.
      }
      hapticTimer.current = setInterval(() => {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      }, 1500);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    };

    if (incoming && soundEnabled) void start();
    else {
      clearInterval(hapticTimer.current);
      hapticTimer.current = undefined;
      player.pause();
    }

    return () => {
      cancelled = true;
      clearInterval(hapticTimer.current);
      hapticTimer.current = undefined;
      player.pause();
      void player.seekTo(0).catch(() => undefined);
    };
  }, [incoming?.id, soundEnabled, player]);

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

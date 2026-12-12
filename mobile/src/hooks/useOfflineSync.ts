import * as Network from "expo-network";
import { useEffect } from "react";
import { AppState } from "react-native";

import {
  broadcastSosPacket,
  startMeshRelay,
  stopMeshRelay,
  type SosMeshPacket,
} from "../lib/meshRelay";
import { flushReportQueue } from "../lib/reports";
import { hasInternetConnection, uploadMeshSos } from "../lib/sos";
import { readSosQueue } from "../lib/sosQueue";
import { useNetworkStore } from "../store/useNetworkStore";
import { useSyncStore } from "../store/useSyncStore";

async function readOnline(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    return Boolean(state.isConnected && state.isInternetReachable !== false);
  } catch {
    return false;
  }
}

async function broadcastPendingQueue(): Promise<void> {
  const queued = await readSosQueue();
  for (const entry of queued) {
    await broadcastSosPacket({
      sos_id: entry.id,
      lat: entry.lat,
      lng: entry.lng,
      type: entry.emergency_type,
      hop_count: Math.min(3, entry.hop_count),
    });
  }
}

async function flushAll(): Promise<void> {
  const online = await readOnline();
  useNetworkStore.setState({ online });
  if (!online) {
    await broadcastPendingQueue();
    return;
  }
  await useSyncStore.getState().flush();
  await flushReportQueue();
  await useSyncStore.getState().refreshQueue();
}

async function handleMeshPacket(packet: SosMeshPacket): Promise<void> {
  if (useNetworkStore.getState().online) {
    await uploadMeshSos(packet);
    return;
  }
  if (packet.hop_count < 3) {
    await broadcastSosPacket({ ...packet, hop_count: packet.hop_count + 1 });
  }
}

/**
 * One persistent connectivity owner for the app: expo-network changes and
 * foregrounding both flush the AsyncStorage SOS queue, while BLE mesh packets
 * are uploaded when a relay gets signal or re-broadcast when it does not.
 */
export function useOfflineSync(): void {
  useEffect(() => {
    let active = true;
    const subscription = Network.addNetworkStateListener((state) => {
      const online = Boolean(state.isConnected && state.isInternetReachable !== false);
      useNetworkStore.setState({ online });
      if (online) void flushAll();
      else void broadcastPendingQueue();
    });

    const appState = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void startMeshRelay((packet) => {
        void handleMeshPacket(packet);
      });
      void flushAll();
    });

    void useSyncStore.getState().refreshQueue();
    void startMeshRelay((packet) => {
      void handleMeshPacket(packet);
    });
    void hasInternetConnection().then((online) => {
      if (!active) return;
      useNetworkStore.setState({ online });
      if (online) void flushAll();
      else void broadcastPendingQueue();
    });

    return () => {
      active = false;
      subscription.remove();
      appState.remove();
      void stopMeshRelay();
    };
  }, []);
}

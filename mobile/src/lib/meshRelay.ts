import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  NativeModules,
  PermissionsAndroid,
  Platform,
} from "react-native";

import { isExpoGo } from "./environment";
import type { SosKind } from "../types";

/**
 * Android/iOS BLE advertisement relay.
 *
 * Expo Go has no BLE native module, so the service starts as a safe no-op
 * there. Development and production builds link react-native-ble-manager for
 * scanning and react-native-ble-advertise for the iBeacon-style broadcast.
 *
 * A 16-byte packet is carried in the iBeacon UUID field:
 *   0      magic 0x53
 *   1      version / type / hop
 *   2..5   latitude * 1e5, signed int32
 *   6..9   longitude * 1e5, signed int32
 *   10..15 stable 48-bit hash of the SOS id
 */
const COMPANY_ID = 0x02e5;
const MAGIC = 0x53;
const PACKET_VERSION = 1;
const MAX_HOPS = 3;
const ADVERTISE_MS = 60_000;
const SLOT_MS = 8_000;
const SEEN_KEY = "@sanjivni/mesh_seen";
const SEEN_TTL_MS = 24 * 60 * 60 * 1000;

const KINDS: SosKind[] = ["medical", "trapped", "lost", "supply", "other"];

export interface SosMeshPacket {
  sos_id: string;
  lat: number;
  lng: number;
  type: SosKind;
  hop_count: number;
}

interface AdvertiserTransport {
  setCompanyId(id: number): void;
  broadcast(uuid: string, major: number, minor: number): Promise<unknown>;
  stopBroadcast(): Promise<unknown>;
}

interface ScannerDiscovery {
  advertising?: {
    manufacturerData?: Record<string, { bytes?: number[] } | undefined>;
    manufacturerRawData?: { bytes?: number[] };
  };
}

interface ScannerTransport {
  start(options?: Record<string, unknown>): Promise<void>;
  scan(options?: Record<string, unknown>): Promise<void>;
  stopScan(): Promise<void>;
  onDiscoverPeripheral(
    listener: (peripheral: ScannerDiscovery) => void,
  ): { remove(): void };
}

interface BleTransport {
  advertiser: AdvertiserTransport;
  scanner: ScannerTransport;
}

let ble: BleTransport | null | undefined;
let started = false;
let packetHandler: ((packet: SosMeshPacket) => void) | null = null;
let subscription: { remove(): void } | null = null;
let broadcastQueue: SosMeshPacket[] = [];
let broadcastSlot: ReturnType<typeof setInterval> | null = null;
let broadcastStopTimer: ReturnType<typeof setTimeout> | null = null;
let seen: Set<string> | null = null;
let seenLoading: Promise<Set<string>> | null = null;
let permissionPromise: Promise<boolean> | null = null;

async function ensureBlePermission(): Promise<boolean> {
  if (isExpoGo) return false;
  if (Platform.OS !== "android") return true;
  if (!permissionPromise) {
    permissionPromise = (async () => {
      try {
        const permissions =
          Number(Platform.Version) >= 31
            ? [
                PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
                PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE,
                PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
                PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
              ]
            : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
        const result = await PermissionsAndroid.requestMultiple(permissions);
        return permissions.every(
          (permission) => result[permission] === PermissionsAndroid.RESULTS.GRANTED,
        );
      } catch {
        return false;
      }
    })();
  }
  return permissionPromise;
}

function hash32(value: string, seed: number): number {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function writeInt16(out: number[], value: number): void {
  const normalized = value & 0xffff;
  out.push((normalized >>> 8) & 0xff, normalized & 0xff);
}

function writeInt32(out: number[], value: number): void {
  const normalized = Math.round(value) | 0;
  out.push(
    (normalized >>> 24) & 0xff,
    (normalized >>> 16) & 0xff,
    (normalized >>> 8) & 0xff,
    normalized & 0xff,
  );
}

function readInt32(bytes: number[], offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) |
    0
  );
}

function hashId(sosId: string): [number, number] {
  return [hash32(sosId, 0x811c9dc5), hash32(sosId, 0x9e3779b9)];
}

export function encodeMeshPacket(packet: SosMeshPacket): number[] {
  const [first, second] = hashId(packet.sos_id);
  const kind = Math.max(0, KINDS.indexOf(packet.type));
  const hop = Math.max(0, Math.min(MAX_HOPS, packet.hop_count));
  const out = [MAGIC, (PACKET_VERSION << 6) | (hop << 4) | (kind & 0x0f)];
  writeInt32(out, Math.round(packet.lat * 1e5));
  writeInt32(out, Math.round(packet.lng * 1e5));
  writeInt32(out, first);
  writeInt16(out, second & 0xffff);
  return out;
}

function packetBytes(raw: unknown): number[] | null {
  if (Array.isArray(raw)) return raw.map((value) => Number(value) & 0xff);
  if (raw && typeof raw === "object" && "bytes" in raw) {
    const bytes = raw.bytes;
    if (Array.isArray(bytes)) return bytes.map((value) => Number(value) & 0xff);
  }
  return null;
}

export function decodeMeshPacket(raw: unknown): SosMeshPacket | null {
  const bytes = packetBytes(raw);
  if (!bytes || bytes.length < 16) return null;
  const offset = bytes.indexOf(MAGIC);
  if (offset < 0 || bytes.length < offset + 16) return null;
  const header = bytes[offset + 1];
  if (((header >> 6) & 0x03) !== PACKET_VERSION) return null;
  const hop = (header >> 4) & 0x03;
  const kindCode = header & 0x0f;
  const lat = readInt32(bytes, offset + 2) / 1e5;
  const lng = readInt32(bytes, offset + 6) / 1e5;
  const first = readInt32(bytes, offset + 10) >>> 0;
  const second = ((bytes[offset + 14] << 8) | bytes[offset + 15]) >>> 0;
  const sosId = `${first.toString(16).padStart(8, "0")}${second
    .toString(16)
    .padStart(4, "0")}`;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { sos_id: sosId, lat, lng, type: KINDS[kindCode] ?? "other", hop_count: hop };
}

function loadBle(): BleTransport | null {
  if (ble) return ble;
  if (ble === null) return null;
  if (isExpoGo || (Platform.OS !== "android" && Platform.OS !== "ios")) {
    ble = null;
    return ble;
  }
  if (!NativeModules.BleManager || !NativeModules.BleAdvertise) {
    ble = null;
    return ble;
  }
  try {
    const scanner = require("react-native-ble-manager") as ScannerTransport;
    const loaded: unknown = require("react-native-ble-advertise");
    if (!loaded || typeof loaded !== "object") {
      ble = null;
      return null;
    }
    const candidate =
      "default" in loaded && loaded.default && typeof loaded.default === "object"
        ? loaded.default
        : loaded;
    // Validate the native-backed exports before using them; Expo Go and a
    // missing native module both resolve to a no-op instead of crashing.
    const advertiser = candidate as AdvertiserTransport;
    if (
      typeof advertiser.broadcast !== "function" ||
      typeof advertiser.setCompanyId !== "function" ||
      typeof scanner.start !== "function" ||
      typeof scanner.scan !== "function"
    ) {
      ble = null;
      return null;
    }
    advertiser.setCompanyId(COMPANY_ID);
    ble = { advertiser, scanner };
  } catch {
    ble = null;
  }
  return ble ?? null;
}

function loadSeen(): Promise<Set<string>> {
  if (seen) return Promise.resolve(seen);
  if (!seenLoading) {
    seenLoading = (async () => {
      const set = new Set<string>();
      try {
        const raw = await AsyncStorage.getItem(SEEN_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            const cutoff = Date.now() - SEEN_TTL_MS;
            for (const entry of parsed) {
              if (
                entry &&
                typeof entry === "object" &&
                "id" in entry &&
                "ts" in entry &&
                typeof entry.id === "string" &&
                typeof entry.ts === "number" &&
                entry.ts > cutoff
              ) {
                set.add(entry.id);
              }
            }
          }
        }
      } catch {
        // A corrupt dedupe cache must not disable the relay.
      }
      seen = set;
      return set;
    })();
  }
  return seenLoading;
}

async function remember(sosId: string): Promise<boolean> {
  const ids = await loadSeen();
  if (ids.has(sosId)) return false;
  ids.add(sosId);
  try {
    const cutoff = Date.now() - SEEN_TTL_MS;
    const raw = await AsyncStorage.getItem(SEEN_KEY);
    const existing: Array<{ id: string; ts: number }> = [];
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (
            entry &&
            typeof entry === "object" &&
            "id" in entry &&
            "ts" in entry &&
            typeof entry.id === "string" &&
            typeof entry.ts === "number" &&
            entry.ts > cutoff
          ) {
            existing.push({ id: entry.id, ts: entry.ts });
          }
        }
      }
    }
    if (!existing.some((entry) => entry.id === sosId)) {
      existing.push({ id: sosId, ts: Date.now() });
    }
    await AsyncStorage.setItem(SEEN_KEY, JSON.stringify(existing.slice(-400)));
  } catch {
    // Dedupe remains in memory for this session.
  }
  return true;
}

function uuidFromBytes(bytes: number[]): string {
  const hex = bytes.map((value) => (value & 0xff).toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(
    16,
    20,
  )}-${hex.slice(20, 32)}`;
}

function parseDiscovery(peripheral: ScannerDiscovery): SosMeshPacket | null {
  const advertising = peripheral.advertising;
  if (!advertising) return null;
  const raw = packetBytes(advertising.manufacturerRawData?.bytes);
  if (raw) {
    const packet = decodeMeshPacket(raw);
    if (packet) return packet;
  }
  for (const data of Object.values(advertising.manufacturerData ?? {})) {
    const packet = decodeMeshPacket(data);
    if (packet) return packet;
  }
  return null;
}

function advertiseNext(): void {
  const transport = loadBle();
  const packet = broadcastQueue.shift();
  if (!transport || !packet) {
    clearInterval(broadcastSlot);
    broadcastSlot = null;
    return;
  }
  void transport.advertiser
    .broadcast(uuidFromBytes(encodeMeshPacket(packet)), 0, 0)
    .catch(() => undefined);
}

/**
 * Queue a compact packet for BLE advertising. A packet is advertised on a
 * slow slot until the queue drains, then advertising stops to preserve
 * battery. Native module absence is represented by false, not a crash.
 */
export async function broadcastSosPacket(packet: SosMeshPacket): Promise<boolean> {
  if (!(await ensureBlePermission())) return false;
  const transport = loadBle();
  if (!transport || packet.hop_count > MAX_HOPS) return false;
  void remember(packet.sos_id);
  const duplicate = broadcastQueue.some(
    (item) => item.sos_id === packet.sos_id && item.hop_count === packet.hop_count,
  );
  if (!duplicate) broadcastQueue.push(packet);
  if (!broadcastSlot) {
    advertiseNext();
    broadcastSlot = setInterval(advertiseNext, SLOT_MS);
  }
  clearTimeout(broadcastStopTimer);
  broadcastStopTimer = setTimeout(() => {
    broadcastQueue = [];
    clearInterval(broadcastSlot);
    broadcastSlot = null;
    void transport.advertiser.stopBroadcast().catch(() => undefined);
  }, ADVERTISE_MS);
  return true;
}

export async function startMeshRelay(
  onPacket: (packet: SosMeshPacket) => void,
): Promise<boolean> {
  packetHandler = onPacket;
  if (!(await ensureBlePermission())) return false;
  const transport = loadBle();
  if (!transport || started) return Boolean(transport);

  try {
    await transport.scanner.start({ showAlert: false });
    subscription = transport.scanner.onDiscoverPeripheral((peripheral) => {
      const packet = parseDiscovery(peripheral);
      if (!packet || packet.hop_count > MAX_HOPS) return;
      void remember(packet.sos_id).then((fresh) => {
        if (fresh) packetHandler?.(packet);
      });
    });
    await transport.scanner.scan({
      seconds: 0,
      allowDuplicates: false,
      scanMode: 2,
    });
    started = true;
    return true;
  } catch {
    subscription?.remove();
    subscription = null;
    started = false;
    return false;
  }
}

export async function stopMeshRelay(): Promise<void> {
  const transport = loadBle();
  packetHandler = null;
  broadcastQueue = [];
  clearInterval(broadcastSlot);
  clearTimeout(broadcastStopTimer);
  broadcastSlot = null;
  broadcastStopTimer = null;
  subscription?.remove();
  subscription = null;
  started = false;
  if (!transport) return;
  try {
    await transport.scanner.stopScan();
    await transport.advertiser.stopBroadcast();
  } catch {
    // Stopping must remain safe after Bluetooth was switched off.
  }
}

export function meshRelayAvailable(): boolean {
  return Boolean(loadBle());
}

import AsyncStorage from "@react-native-async-storage/async-storage";
import { requireOptionalNativeModule } from "expo";
import type { SQLiteDatabase } from "expo-sqlite";

import type { AdminUnit, Camp, Facility, GeoCollection, PillarBoardEntry } from "../types";

const DB_NAME = "sanjivni.db";
const FALLBACK_KEY = "sanjivni.fallback.v1";

interface SQLiteModule {
  openDatabaseSync(databaseName: string): SQLiteDatabase;
}

let sqliteModule: SQLiteModule | null = null;
let sqliteBroken = false;
let database: SQLiteDatabase | null = null;

function nativeSQLitePresent(): boolean {
  if (sqliteBroken) return false;
  try {
    return Boolean(requireOptionalNativeModule("ExpoSQLite"));
  } catch {
    return false;
  }
}

function getSqliteModule(): SQLiteModule | null {
  if (!nativeSQLitePresent()) return null;
  if (!sqliteModule) {
    try {
      sqliteModule = require("expo-sqlite") as SQLiteModule;
    } catch {
      sqliteBroken = true;
      return null;
    }
  }
  return sqliteModule;
}

/**
 * Returns null when the ExpoSQLite native module is missing (some Expo Go
 * installs). Callers then use the AsyncStorage-backed fallback below.
 */
function getDb(): SQLiteDatabase | null {
  if (!nativeSQLitePresent()) return null;
  const module = getSqliteModule();
  if (!module) return null;
  if (!database) {
    try {
      database = module.openDatabaseSync(DB_NAME);
      migrate(database);
    } catch {
      sqliteBroken = true;
      database = null;
    }
  }
  return database;
}

function migrate(db: SQLiteDatabase): void {
  db.execSync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS facilities (
      id TEXT PRIMARY KEY NOT NULL,
      osm_id TEXT,
      name_en TEXT NOT NULL,
      name_local TEXT,
      type TEXT NOT NULL,
      operational_status TEXT NOT NULL DEFAULT 'unknown',
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      phone TEXT,
      address TEXT,
      beds_total INTEGER,
      beds_available INTEGER,
      is_camp_mode INTEGER NOT NULL DEFAULT 0,
      adm1_pcode TEXT,
      adm2_pcode TEXT,
      adm3_pcode TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS facilities_adm_idx ON facilities (adm1_pcode, adm2_pcode, adm3_pcode);
    CREATE INDEX IF NOT EXISTS facilities_name_idx ON facilities (name_en);
    CREATE INDEX IF NOT EXISTS facilities_pos_idx ON facilities (lat, lng);

    CREATE TABLE IF NOT EXISTS camps (
      id TEXT PRIMARY KEY NOT NULL,
      facility_id TEXT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      status TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      capacity INTEGER,
      sheltered_count INTEGER NOT NULL DEFAULT 0,
      contact_phone TEXT,
      notes TEXT,
      adm1_pcode TEXT,
      adm2_pcode TEXT,
      adm3_pcode TEXT,
      board_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS camps_pos_idx ON camps (lat, lng);

    CREATE TABLE IF NOT EXISTS admin_units (
      pcode TEXT PRIMARY KEY NOT NULL,
      level INTEGER NOT NULL,
      name_en TEXT NOT NULL,
      name_local TEXT,
      parent_pcode TEXT,
      centroid_lat REAL,
      centroid_lng REAL
    );

    CREATE TABLE IF NOT EXISTS sos_queue (
      id TEXT PRIMARY KEY NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT
    );

    CREATE TABLE IF NOT EXISTS report_queue (
      id TEXT PRIMARY KEY NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT
    );

    CREATE TABLE IF NOT EXISTS cached_routes (
      id TEXT PRIMARY KEY NOT NULL,
      from_lat REAL NOT NULL,
      from_lng REAL NOT NULL,
      to_lat REAL NOT NULL,
      to_lng REAL NOT NULL,
      geojson TEXT NOT NULL,
      distance_m REAL NOT NULL,
      duration_s REAL NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
  `);
}

/* ------------------------------------------------------------------ */
/* AsyncStorage fallback (no native ExpoSQLite)                        */
/* ------------------------------------------------------------------ */

const fallback = {
  facilities: {} as Record<string, Facility>,
  camps: {} as Record<string, Camp>,
  admin_units: {} as Record<string, AdminUnit>,
  sos_queue: [] as QueuedSos[],
  report_queue: [] as QueuedReport[],
  cached_routes: {} as Record<string, CachedRoute>,
  app_meta: {} as Record<string, string>,
};

let fallbackLoaded = false;
let fallbackLoading: Promise<void> | null = null;
let persistChain: Promise<void> = Promise.resolve();

async function loadFallback(): Promise<void> {
  if (fallbackLoaded) return;
  try {
    const raw = await AsyncStorage.getItem(FALLBACK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<typeof fallback>;
      if (parsed.facilities && typeof parsed.facilities === "object") fallback.facilities = parsed.facilities;
      if (parsed.camps && typeof parsed.camps === "object") fallback.camps = parsed.camps;
      if (parsed.admin_units && typeof parsed.admin_units === "object") fallback.admin_units = parsed.admin_units;
      if (Array.isArray(parsed.sos_queue)) fallback.sos_queue = parsed.sos_queue;
      if (Array.isArray(parsed.report_queue)) fallback.report_queue = parsed.report_queue;
      if (parsed.cached_routes && typeof parsed.cached_routes === "object") {
        fallback.cached_routes = parsed.cached_routes;
      }
      if (parsed.app_meta && typeof parsed.app_meta === "object") fallback.app_meta = parsed.app_meta;
    }
  } catch {
    // Corrupt cache: start clean rather than crash the app.
  }
  fallbackLoaded = true;
}

function persistFallback(): void {
  const snapshot = JSON.stringify(fallback);
  persistChain = persistChain
    .then(() => AsyncStorage.setItem(FALLBACK_KEY, snapshot))
    .catch(() => undefined);
}

/**
 * Must be called once at app boot. Opens/migrates SQLite, or hydrates the
 * AsyncStorage fallback before screens read the cache synchronously.
 */
export async function ensureDatabaseReady(): Promise<void> {
  if (getDb()) return;
  if (!fallbackLoading) fallbackLoading = loadFallback();
  await fallbackLoading;
}

/* ------------------------------------------------------------------ */
/* Row mapping and region cache                                        */
/* ------------------------------------------------------------------ */

type Row = Record<string, string | number | null>;

function mapFacility(row: Row): Facility {
  return {
    id: String(row.id),
    osm_id: row.osm_id === null ? null : String(row.osm_id),
    name_en: String(row.name_en),
    name_local: row.name_local === null ? null : String(row.name_local),
    type: String(row.type) as Facility["type"],
    operational_status: String(row.operational_status) as Facility["operational_status"],
    lat: Number(row.lat),
    lng: Number(row.lng),
    phone: row.phone === null ? null : String(row.phone),
    address: row.address === null ? null : String(row.address),
    beds_total: row.beds_total === null ? null : Number(row.beds_total),
    beds_available: row.beds_available === null ? null : Number(row.beds_available),
    is_camp_mode: Number(row.is_camp_mode) === 1,
    adm1_pcode: row.adm1_pcode === null ? null : String(row.adm1_pcode),
    adm2_pcode: row.adm2_pcode === null ? null : String(row.adm2_pcode),
    adm3_pcode: row.adm3_pcode === null ? null : String(row.adm3_pcode),
  };
}

function mapCamp(row: Row): Camp {
  let board: Camp["board"] = {};
  try {
    board = JSON.parse(String(row.board_json ?? "{}")) as Partial<Record<string, PillarBoardEntry>>;
  } catch {
    board = {};
  }
  return {
    id: String(row.id),
    facility_id: row.facility_id === null ? null : String(row.facility_id),
    name: String(row.name),
    kind: String(row.kind) as Camp["kind"],
    status: String(row.status) as Camp["status"],
    lat: Number(row.lat),
    lng: Number(row.lng),
    capacity: row.capacity === null ? null : Number(row.capacity),
    sheltered_count: Number(row.sheltered_count),
    contact_phone: row.contact_phone === null ? null : String(row.contact_phone),
    notes: row.notes === null ? null : String(row.notes),
    adm1_pcode: row.adm1_pcode === null ? null : String(row.adm1_pcode),
    adm2_pcode: row.adm2_pcode === null ? null : String(row.adm2_pcode),
    adm3_pcode: row.adm3_pcode === null ? null : String(row.adm3_pcode),
    board,
  };
}

function cacheRegionFallback(collection: GeoCollection, adminUnits: AdminUnit[]): void {
  for (const feature of collection.features) {
    const props = feature.properties as unknown as Record<string, unknown>;
    if (props.layer === "camp" || "kind" in props) {
      const camp = props as unknown as Camp;
      fallback.camps[camp.id] = {
        ...camp,
        capacity: camp.capacity ?? null,
        sheltered_count: camp.sheltered_count ?? 0,
        contact_phone: camp.contact_phone ?? null,
        notes: camp.notes ?? null,
        adm1_pcode: camp.adm1_pcode ?? null,
        adm2_pcode: camp.adm2_pcode ?? null,
        adm3_pcode: camp.adm3_pcode ?? null,
        board: camp.board ?? {},
      };
    } else {
      const facility = props as unknown as Facility;
      if (facility.osm_id) {
        for (const [id, existing] of Object.entries(fallback.facilities)) {
          if (existing.osm_id === facility.osm_id && id !== facility.id) {
            delete fallback.facilities[id];
          }
        }
      }
      fallback.facilities[facility.id] = {
        ...facility,
        operational_status: facility.operational_status ?? "unknown",
        is_camp_mode: Boolean(facility.is_camp_mode),
        osm_id: facility.osm_id ?? null,
        name_local: facility.name_local ?? null,
        phone: facility.phone ?? null,
        address: facility.address ?? null,
        beds_total: facility.beds_total ?? null,
        beds_available: facility.beds_available ?? null,
        adm1_pcode: facility.adm1_pcode ?? null,
        adm2_pcode: facility.adm2_pcode ?? null,
        adm3_pcode: facility.adm3_pcode ?? null,
      };
    }
  }

  for (const unit of adminUnits) {
    fallback.admin_units[unit.pcode] = unit;
  }
  fallback.app_meta.last_region_sync = new Date().toISOString();
  persistFallback();
}

export function cacheRegion(collection: GeoCollection, adminUnits: AdminUnit[] = []): void {
  const db = getDb();
  if (!db) {
    cacheRegionFallback(collection, adminUnits);
    return;
  }

  const now = new Date().toISOString();
  db.withTransactionSync(() => {
    for (const feature of collection.features) {
      const props = feature.properties as unknown as Record<string, unknown>;
      if (props.layer === "camp" || "kind" in props) {
        const camp = props as unknown as Camp;
        db.runSync(
          `INSERT INTO camps (id, facility_id, name, kind, status, lat, lng, capacity,
             sheltered_count, contact_phone, notes, adm1_pcode, adm2_pcode, adm3_pcode, board_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name=excluded.name, kind=excluded.kind, status=excluded.status,
             lat=excluded.lat, lng=excluded.lng, capacity=excluded.capacity,
             sheltered_count=excluded.sheltered_count, contact_phone=excluded.contact_phone,
             notes=excluded.notes, board_json=excluded.board_json, updated_at=excluded.updated_at`,
          [
            camp.id,
            camp.facility_id ?? null,
            camp.name,
            camp.kind,
            camp.status,
            camp.lat,
            camp.lng,
            camp.capacity ?? null,
            camp.sheltered_count ?? 0,
            camp.contact_phone ?? null,
            camp.notes ?? null,
            camp.adm1_pcode ?? null,
            camp.adm2_pcode ?? null,
            camp.adm3_pcode ?? null,
            JSON.stringify(camp.board ?? {}),
            now,
          ],
        );
      } else {
        const facility = props as unknown as Facility;
        if (facility.osm_id) {
          db.runSync("DELETE FROM facilities WHERE osm_id = ? AND id <> ?", [
            facility.osm_id,
            facility.id,
          ]);
        }
        db.runSync(
          `INSERT INTO facilities (id, osm_id, name_en, name_local, type, operational_status, lat, lng,
             phone, address, beds_total, beds_available, is_camp_mode, adm1_pcode, adm2_pcode, adm3_pcode, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name_en=excluded.name_en, name_local=excluded.name_local, type=excluded.type,
             operational_status=excluded.operational_status, lat=excluded.lat, lng=excluded.lng,
             phone=excluded.phone, address=excluded.address, beds_total=excluded.beds_total,
             beds_available=excluded.beds_available, is_camp_mode=excluded.is_camp_mode,
             adm1_pcode=excluded.adm1_pcode, adm2_pcode=excluded.adm2_pcode,
             adm3_pcode=excluded.adm3_pcode, updated_at=excluded.updated_at`,
          [
            facility.id,
            facility.osm_id ?? null,
            facility.name_en,
            facility.name_local ?? null,
            facility.type,
            facility.operational_status ?? "unknown",
            facility.lat,
            facility.lng,
            facility.phone ?? null,
            facility.address ?? null,
            facility.beds_total ?? null,
            facility.beds_available ?? null,
            facility.is_camp_mode ? 1 : 0,
            facility.adm1_pcode ?? null,
            facility.adm2_pcode ?? null,
            facility.adm3_pcode ?? null,
            now,
          ],
        );
      }
    }

    for (const unit of adminUnits) {
      db.runSync(
        `INSERT INTO admin_units (pcode, level, name_en, name_local, parent_pcode, centroid_lat, centroid_lng)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(pcode) DO UPDATE SET
           level=excluded.level, name_en=excluded.name_en, name_local=excluded.name_local,
           parent_pcode=excluded.parent_pcode, centroid_lat=excluded.centroid_lat,
           centroid_lng=excluded.centroid_lng`,
        [
          unit.pcode,
          unit.level,
          unit.name_en,
          unit.name_local ?? null,
          unit.parent_pcode ?? null,
          unit.centroid_lat ?? null,
          unit.centroid_lng ?? null,
        ],
      );
    }

    db.runSync(
      `INSERT INTO app_meta (key, value) VALUES ('last_region_sync', ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      [now],
    );
  });
}

export function cacheCamps(camps: Camp[]): void {
  if (camps.length === 0) return;
  const collection: GeoCollection = {
    type: "FeatureCollection",
    features: camps.map((camp) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [camp.lng, camp.lat] },
      properties: { ...camp, layer: "camp" },
    })),
  };
  cacheRegion(collection, []);
}

export function getCachedFacilities(): Facility[] {
  const db = getDb();
  if (!db) {
    return Object.values(fallback.facilities).sort((a, b) => a.name_en.localeCompare(b.name_en));
  }
  const rows = db.getAllSync<Row>("SELECT * FROM facilities ORDER BY name_en ASC");
  return rows.map(mapFacility);
}

export function getCachedCamps(): Camp[] {
  const db = getDb();
  if (!db) {
    return Object.values(fallback.camps).sort((a, b) => a.name.localeCompare(b.name));
  }
  const rows = db.getAllSync<Row>("SELECT * FROM camps ORDER BY name ASC");
  return rows.map(mapCamp);
}

export function searchCachedFacilities(query: string): Facility[] {
  const needle = query.trim().toLowerCase();
  const db = getDb();
  if (!db) {
    return Object.values(fallback.facilities)
      .filter(
        (facility) =>
          facility.name_en.toLowerCase().includes(needle) ||
          (facility.name_local ?? "").toLowerCase().includes(needle),
      )
      .slice(0, 50);
  }
  const rows = db.getAllSync<Row>(
    `SELECT * FROM facilities
     WHERE name_en LIKE ? COLLATE NOCASE OR COALESCE(name_local, '') LIKE ?
     ORDER BY name_en ASC LIMIT 50`,
    [`%${query.trim()}%`, `%${query.trim()}%`],
  );
  return rows.map(mapFacility);
}

export function getAdminUnits(): AdminUnit[] {
  const db = getDb();
  if (!db) {
    return Object.values(fallback.admin_units).sort(
      (a, b) => a.level - b.level || a.name_en.localeCompare(b.name_en),
    );
  }
  const rows = db.getAllSync<Row>(
    "SELECT * FROM admin_units ORDER BY level ASC, name_en ASC",
  );
  return rows.map((row) => ({
    pcode: String(row.pcode),
    level: Number(row.level) as AdminUnit["level"],
    name_en: String(row.name_en),
    name_local: row.name_local === null ? null : String(row.name_local),
    parent_pcode: row.parent_pcode === null ? null : String(row.parent_pcode),
    centroid_lat: row.centroid_lat === null ? null : Number(row.centroid_lat),
    centroid_lng: row.centroid_lng === null ? null : Number(row.centroid_lng),
  }));
}

/* ------------------------------------------------------------------ */
/* Offline queues                                                      */
/* ------------------------------------------------------------------ */

export interface QueuedSos {
  id: string;
  payload: Record<string, unknown>;
  created_at: string;
  attempts: number;
  last_error: string | null;
}

export type QueuedReport = QueuedSos;

export function enqueueSos(id: string, payload: Record<string, unknown>): void {
  const db = getDb();
  const item: QueuedSos = {
    id,
    payload,
    created_at: new Date().toISOString(),
    attempts: 0,
    last_error: null,
  };
  if (!db) {
    fallback.sos_queue.push(item);
    persistFallback();
    return;
  }
  db.runSync("INSERT INTO sos_queue (id, payload, created_at) VALUES (?, ?, ?)", [
    id,
    JSON.stringify(payload),
    item.created_at,
  ]);
}

export function getQueuedSos(): QueuedSos[] {
  const db = getDb();
  if (!db) return [...fallback.sos_queue].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const rows = db.getAllSync<Row>("SELECT * FROM sos_queue ORDER BY created_at ASC");
  return rows.map((row) => ({
    id: String(row.id),
    payload: JSON.parse(String(row.payload)) as Record<string, unknown>,
    created_at: String(row.created_at),
    attempts: Number(row.attempts),
    last_error: row.last_error === null ? null : String(row.last_error),
  }));
}

export function removeQueuedSos(id: string): void {
  const db = getDb();
  if (!db) {
    fallback.sos_queue = fallback.sos_queue.filter((item) => item.id !== id);
    persistFallback();
    return;
  }
  db.runSync("DELETE FROM sos_queue WHERE id = ?", [id]);
}

export function failQueuedSos(id: string, error: string): void {
  const db = getDb();
  if (!db) {
    fallback.sos_queue = fallback.sos_queue.map((item) =>
      item.id === id
        ? { ...item, attempts: item.attempts + 1, last_error: error.slice(0, 400) }
        : item,
    );
    persistFallback();
    return;
  }
  db.runSync("UPDATE sos_queue SET attempts = attempts + 1, last_error = ? WHERE id = ?", [
    error.slice(0, 400),
    id,
  ]);
}

export function queueCount(): number {
  const db = getDb();
  if (!db) return fallback.sos_queue.length;
  const row = db.getFirstSync<{ count: number }>("SELECT COUNT(*) AS count FROM sos_queue");
  return Number(row?.count ?? 0);
}

export function enqueueReport(id: string, payload: Record<string, unknown>): void {
  const db = getDb();
  const item: QueuedReport = {
    id,
    payload,
    created_at: new Date().toISOString(),
    attempts: 0,
    last_error: null,
  };
  if (!db) {
    fallback.report_queue.push(item);
    persistFallback();
    return;
  }
  db.runSync("INSERT INTO report_queue (id, payload, created_at) VALUES (?, ?, ?)", [
    id,
    JSON.stringify(payload),
    item.created_at,
  ]);
}

export function getQueuedReports(): QueuedReport[] {
  const db = getDb();
  if (!db) return [...fallback.report_queue].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const rows = db.getAllSync<Row>("SELECT * FROM report_queue ORDER BY created_at ASC");
  return rows.map((row) => ({
    id: String(row.id),
    payload: JSON.parse(String(row.payload)) as Record<string, unknown>,
    created_at: String(row.created_at),
    attempts: Number(row.attempts),
    last_error: row.last_error === null ? null : String(row.last_error),
  }));
}

export function removeQueuedReport(id: string): void {
  const db = getDb();
  if (!db) {
    fallback.report_queue = fallback.report_queue.filter((item) => item.id !== id);
    persistFallback();
    return;
  }
  db.runSync("DELETE FROM report_queue WHERE id = ?", [id]);
}

export function failQueuedReport(id: string, error: string): void {
  const db = getDb();
  if (!db) {
    fallback.report_queue = fallback.report_queue.map((item) =>
      item.id === id
        ? { ...item, attempts: item.attempts + 1, last_error: error.slice(0, 400) }
        : item,
    );
    persistFallback();
    return;
  }
  db.runSync("UPDATE report_queue SET attempts = attempts + 1, last_error = ? WHERE id = ?", [
    error.slice(0, 400),
    id,
  ]);
}

/* ------------------------------------------------------------------ */
/* Cached OSRM routes                                                  */
/* ------------------------------------------------------------------ */

export interface CachedRoute {
  id: string;
  from_lat: number;
  from_lng: number;
  to_lat: number;
  to_lng: number;
  geojson: string;
  distance_m: number;
  duration_s: number;
  created_at: string;
}

export function saveCachedRoute(route: CachedRoute): void {
  const db = getDb();
  if (!db) {
    fallback.cached_routes[route.id] = route;
    persistFallback();
    return;
  }
  db.runSync(
    `INSERT OR REPLACE INTO cached_routes
       (id, from_lat, from_lng, to_lat, to_lng, geojson, distance_m, duration_s, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      route.id,
      route.from_lat,
      route.from_lng,
      route.to_lat,
      route.to_lng,
      route.geojson,
      route.distance_m,
      route.duration_s,
      route.created_at,
    ],
  );
}

export function getCachedRoute(id: string): CachedRoute | null {
  const db = getDb();
  if (!db) return fallback.cached_routes[id] ?? null;
  const row = db.getFirstSync<Row>("SELECT * FROM cached_routes WHERE id = ?", [id]);
  if (!row) return null;
  return {
    id: String(row.id),
    from_lat: Number(row.from_lat),
    from_lng: Number(row.from_lng),
    to_lat: Number(row.to_lat),
    to_lng: Number(row.to_lng),
    geojson: String(row.geojson),
    distance_m: Number(row.distance_m),
    duration_s: Number(row.duration_s),
    created_at: String(row.created_at),
  };
}

/* ------------------------------------------------------------------ */
/* Meta                                                                */
/* ------------------------------------------------------------------ */

export function getMeta(key: string): string | null {
  const db = getDb();
  if (!db) return fallback.app_meta[key] ?? null;
  const row = db.getFirstSync<{ value: string }>("SELECT value FROM app_meta WHERE key = ?", [key]);
  return row?.value ?? null;
}

export function setMeta(key: string, value: string): void {
  const db = getDb();
  if (!db) {
    fallback.app_meta[key] = value;
    persistFallback();
    return;
  }
  db.runSync(
    "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    [key, value],
  );
}

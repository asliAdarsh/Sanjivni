import * as SQLite from "expo-sqlite";

import type { AdminUnit, Camp, Facility, GeoCollection, PillarBoardEntry } from "../types";

const DB_NAME = "sanjivni.db";

let database: SQLite.SQLiteDatabase | null = null;

export function getDb(): SQLite.SQLiteDatabase {
  if (!database) {
    database = SQLite.openDatabaseSync(DB_NAME);
    migrate(database);
  }
  return database;
}

function migrate(db: SQLite.SQLiteDatabase): void {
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

    CREATE TABLE IF NOT EXISTS app_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    );
  `);
}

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

export function cacheRegion(collection: GeoCollection, adminUnits: AdminUnit[] = []): void {
  const db = getDb();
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

export function getCachedFacilities(): Facility[] {
  const rows = getDb().getAllSync<Row>("SELECT * FROM facilities ORDER BY name_en ASC");
  return rows.map(mapFacility);
}

export function getCachedCamps(): Camp[] {
  const rows = getDb().getAllSync<Row>("SELECT * FROM camps ORDER BY name ASC");
  return rows.map(mapCamp);
}

export function searchCachedFacilities(query: string): Facility[] {
  const q = `%${query.trim()}%`;
  const rows = getDb().getAllSync<Row>(
    `SELECT * FROM facilities
     WHERE name_en LIKE ? COLLATE NOCASE OR COALESCE(name_local, '') LIKE ?
     ORDER BY name_en ASC LIMIT 50`,
    [q, q],
  );
  return rows.map(mapFacility);
}

export function getAdminUnits(): AdminUnit[] {
  const rows = getDb().getAllSync<Row>(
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

export interface QueuedSos {
  id: string;
  payload: Record<string, unknown>;
  created_at: string;
  attempts: number;
  last_error: string | null;
}

export function enqueueSos(id: string, payload: Record<string, unknown>): void {
  getDb().runSync(
    "INSERT INTO sos_queue (id, payload, created_at) VALUES (?, ?, ?)",
    [id, JSON.stringify(payload), new Date().toISOString()],
  );
}

export function getQueuedSos(): QueuedSos[] {
  const rows = getDb().getAllSync<Row>("SELECT * FROM sos_queue ORDER BY created_at ASC");
  return rows.map((row) => ({
    id: String(row.id),
    payload: JSON.parse(String(row.payload)) as Record<string, unknown>,
    created_at: String(row.created_at),
    attempts: Number(row.attempts),
    last_error: row.last_error === null ? null : String(row.last_error),
  }));
}

export function removeQueuedSos(id: string): void {
  getDb().runSync("DELETE FROM sos_queue WHERE id = ?", [id]);
}

export function failQueuedSos(id: string, error: string): void {
  getDb().runSync(
    "UPDATE sos_queue SET attempts = attempts + 1, last_error = ? WHERE id = ?",
    [error.slice(0, 400), id],
  );
}

export function queueCount(): number {
  const row = getDb().getFirstSync<{ count: number }>("SELECT COUNT(*) AS count FROM sos_queue");
  return Number(row?.count ?? 0);
}

export function getMeta(key: string): string | null {
  const row = getDb().getFirstSync<{ value: string }>("SELECT value FROM app_meta WHERE key = ?", [key]);
  return row?.value ?? null;
}

export function setMeta(key: string, value: string): void {
  getDb().runSync(
    "INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    [key, value],
  );
}

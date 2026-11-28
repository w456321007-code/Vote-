import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'election-2026.db');
const db = new DatabaseSync(DB_PATH);

// Enable WAL mode for high-throughput non-blocking reads & atomic durability
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS cities_latest (
    city_code TEXT PRIMARY KEY,
    checksum TEXT NOT NULL,
    cec_updated_at TEXT,
    reported_stations INTEGER NOT NULL,
    total_stations INTEGER NOT NULL,
    snapshot_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS city_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    city_code TEXT NOT NULL,
    cec_updated_at TEXT,
    reported_stations INTEGER NOT NULL,
    total_stations INTEGER NOT NULL,
    total_votes INTEGER NOT NULL,
    candidates_json TEXT NOT NULL,
    checksum TEXT NOT NULL,
    recorded_at TEXT NOT NULL,
    UNIQUE(city_code, reported_stations, checksum)
  );
  CREATE INDEX IF NOT EXISTS idx_city_history_code_id ON city_history(city_code, id);

  CREATE TABLE IF NOT EXISTS districts_latest (
    city_code TEXT NOT NULL,
    district_code TEXT NOT NULL,
    district_name TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (city_code, district_code)
  );

  CREATE TABLE IF NOT EXISTS events_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    city_code TEXT,
    city_name TEXT,
    message TEXT NOT NULL,
    meta_json TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_events_log_id ON events_log(id DESC);

  CREATE TABLE IF NOT EXISTS kv_cache (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

const stmtUpsertKv = db.prepare(`
  INSERT INTO kv_cache (key, value_json, updated_at)
  VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET
    value_json = excluded.value_json,
    updated_at = excluded.updated_at
`);
const stmtLoadKv = db.prepare(`SELECT value_json FROM kv_cache WHERE key = ?`);

export function saveKv(key, value) {
  stmtUpsertKv.run(key, JSON.stringify(value), new Date().toISOString());
}

export function loadKv(key) {
  const row = stmtLoadKv.get(key);
  if (!row) return null;
  try {
    return JSON.parse(row.value_json);
  } catch {
    return null;
  }
}

const stmtUpsertCity = db.prepare(`
  INSERT INTO cities_latest (city_code, checksum, cec_updated_at, reported_stations, total_stations, snapshot_json, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(city_code) DO UPDATE SET
    checksum = excluded.checksum,
    cec_updated_at = excluded.cec_updated_at,
    reported_stations = excluded.reported_stations,
    total_stations = excluded.total_stations,
    snapshot_json = excluded.snapshot_json,
    updated_at = excluded.updated_at
`);

const stmtInsertHistory = db.prepare(`
  INSERT OR IGNORE INTO city_history
    (city_code, cec_updated_at, reported_stations, total_stations, total_votes, candidates_json, checksum, recorded_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`);

const stmtUpsertDistrict = db.prepare(`
  INSERT INTO districts_latest (city_code, district_code, district_name, snapshot_json, updated_at)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT(city_code, district_code) DO UPDATE SET
    district_name = excluded.district_name,
    snapshot_json = excluded.snapshot_json,
    updated_at = excluded.updated_at
`);

const stmtInsertEvent = db.prepare(`
  INSERT INTO events_log (event_type, city_code, city_name, message, meta_json, created_at)
  VALUES (?, ?, ?, ?, ?, ?)
`);

const stmtLoadAllCities = db.prepare(`SELECT city_code, snapshot_json FROM cities_latest`);
const stmtLoadHistory = db.prepare(`
  SELECT cec_updated_at, reported_stations, total_stations, total_votes, candidates_json, recorded_at
  FROM city_history
  WHERE city_code = ?
  ORDER BY id ASC
  LIMIT 240
`);
const stmtLoadDistricts = db.prepare(`
  SELECT district_code, snapshot_json FROM districts_latest WHERE city_code = ? ORDER BY district_code ASC
`);
const stmtLoadEvents = db.prepare(`
  SELECT id, event_type, city_code, city_name, message, meta_json, created_at
  FROM events_log
  ORDER BY id DESC
  LIMIT ?
`);

export function loadAllCitiesLatest() {
  const rows = stmtLoadAllCities.all();
  const map = new Map();
  for (const r of rows) {
    try {
      map.set(r.city_code, JSON.parse(r.snapshot_json));
    } catch {
      // ignore corrupted row
    }
  }
  return map;
}

export function saveCitySnapshot(snapshot) {
  const now = new Date().toISOString();
  stmtUpsertCity.run(
    snapshot.code,
    snapshot.checksum,
    snapshot.cecUpdatedAt || '',
    snapshot.reportedStations,
    snapshot.totalStations,
    JSON.stringify(snapshot),
    now
  );

  // Store compact history point for trend chart
  const compactCandidates = snapshot.candidates.slice(0, 4).map((c) => ({
    no: c.no,
    name: c.name,
    party: c.party,
    votes: c.votes,
    votePct: c.votePct,
  }));

  stmtInsertHistory.run(
    snapshot.code,
    snapshot.cecUpdatedAt || '',
    snapshot.reportedStations,
    snapshot.totalStations,
    snapshot.totalCandidateVotes,
    JSON.stringify(compactCandidates),
    snapshot.checksum,
    now
  );
}

export function getCityHistory(cityCode) {
  const rows = stmtLoadHistory.all(cityCode);
  return rows.map((r) => ({
    cecUpdatedAt: r.cec_updated_at,
    reportedStations: r.reported_stations,
    totalStations: r.total_stations,
    totalVotes: r.total_votes,
    candidates: JSON.parse(r.candidates_json),
    recordedAt: r.recorded_at,
  }));
}

export function saveDistrictSnapshot(cityCode, district) {
  stmtUpsertDistrict.run(
    cityCode,
    district.code,
    district.name,
    JSON.stringify(district),
    new Date().toISOString()
  );
}

export function getDistrictsByCity(cityCode) {
  return stmtLoadDistricts.all(cityCode).map((r) => JSON.parse(r.snapshot_json));
}

export function addEvent(eventType, cityCode, cityName, message, meta = null) {
  const createdAt = new Date().toISOString();
  const result = stmtInsertEvent.run(
    eventType,
    cityCode || null,
    cityName || null,
    message,
    meta ? JSON.stringify(meta) : null,
    createdAt
  );
  return {
    id: Number(result.lastInsertRowid),
    eventType,
    cityCode,
    cityName,
    message,
    meta,
    createdAt,
  };
}

export function getRecentEvents(limit = 40) {
  return stmtLoadEvents.all(limit).map((r) => ({
    id: r.id,
    eventType: r.event_type,
    cityCode: r.city_code,
    cityName: r.city_name,
    message: r.message,
    meta: r.meta_json ? JSON.parse(r.meta_json) : null,
    createdAt: r.created_at,
  }));
}

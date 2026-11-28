import EventEmitter from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCandidateTable, parseOutlineTable } from './cecParser.js';
import { validateAndEnrichCity } from './validator.js';
import {
  addEvent,
  getDistrictsByCity,
  loadAllCitiesLatest,
  saveCitySnapshot,
  saveDistrictSnapshot,
} from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CEC_BASE = 'https://vote.cec.gov.tw/2026-local/zh-TW';
const CITY_POLL_INTERVAL_MS = Number(process.env.CITY_POLL_MS || 5000);
const DISTRICT_POLL_INTERVAL_MS = Number(process.env.DISTRICT_POLL_MS || 8000);
const FETCH_TIMEOUT_MS = 6500;
const MAX_CONCURRENCY = 16;

const metaPath = path.join(__dirname, 'data', 'cities-meta.json');
export const CITIES_META = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
const CITY_BY_CODE = new Map(CITIES_META.cities.map((c) => [c.code, c]));

/**
 * Lightweight concurrency pool with zero external dependencies
 */
async function mapPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function run() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => run());
  await Promise.all(workers);
  return results;
}

export class CecPoller extends EventEmitter {
  constructor() {
    super();
    this.cities = loadAllCitiesLatest(); // code -> latest verified city snapshot
    this.scDistrictCache = new Map(); // cityCode -> { [districtName]: scRow }
    this.districtsCache = new Map(); // cityCode -> array of district snapshots
    this.etags = new Map(); // url -> { etag, lastModified }
    this.watchedCities = new Map(); // cityCode -> watcherCount

    // Hydrate cached districts from SQLite
    for (const c of CITIES_META.cities) {
      const saved = getDistrictsByCity(c.code);
      if (saved.length > 0) this.districtsCache.set(c.code, saved);
    }

    this.telemetry = {
      sourceUrl: 'https://vote.cec.gov.tw/2026-local/',
      pollIntervalMs: CITY_POLL_INTERVAL_MS,
      districtPollIntervalMs: DISTRICT_POLL_INTERVAL_MS,
      cycleCount: 0,
      lastCycleMs: 0,
      lastCycleAt: null,
      http200: 0,
      http304: 0,
      httpErrors: 0,
      rollbacksBlocked: 0,
      status: 'STARTING', // STARTING | LIVE | DEGRADED
      lastError: null,
    };

    this._cityTimer = null;
    this._districtTimer = null;
    this._pollingCities = false;
    this._pollingDistricts = new Set();
  }

  /**
   * Conditional HTTP GET using ETag / Last-Modified for minimum latency & bandwidth
   */
  async fetchConditional(url, force = false) {
    const cached = this.etags.get(url);
    const headers = {
      'User-Agent': 'Taiwan2026LiveTally/1.0 (Official CEC Poller)',
      Accept: 'text/html,application/xhtml+xml',
    };
    if (!force && cached?.etag) headers['If-None-Match'] = cached.etag;
    if (!force && cached?.lastModified) headers['If-Modified-Since'] = cached.lastModified;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (res.status === 304) {
        this.telemetry.http304++;
        return { status: 304, html: null };
      }
      if (!res.ok) {
        this.telemetry.httpErrors++;
        return { status: res.status, error: `HTTP ${res.status}` };
      }
      const html = await res.text();
      this.telemetry.http200++;
      const etag = res.headers.get('etag');
      const lastModified = res.headers.get('last-modified');
      if (etag || lastModified) {
        this.etags.set(url, { etag, lastModified });
      }
      return { status: 200, html };
    } catch (err) {
      this.telemetry.httpErrors++;
      return { status: 0, error: err?.name === 'AbortError' ? 'TIMEOUT' : err?.message || 'FETCH_ERROR' };
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Poll all 22 cities' TC + SC files concurrently
   */
  async pollAllCities({ force = false } = {}) {
    if (this._pollingCities && !force) return { updated: [], skipped: true };
    this._pollingCities = true;
    const t0 = performance.now();

    const updatedCities = [];
    const newEvents = [];
    let successCount = 0;

    try {
      await mapPool(CITIES_META.cities, MAX_CONCURRENCY, async (meta) => {
        const tcUrl = `${CEC_BASE}/TC/${meta.code}000000000000.html`;
        const scUrl = `${CEC_BASE}/SC/${meta.code}000000000000.html`;

        const [tcRes, scRes] = await Promise.all([
          this.fetchConditional(tcUrl, force),
          this.fetchConditional(scUrl, force),
        ]);

        if (tcRes.status === 200 || tcRes.status === 304) successCount++;

        // Parse SC if updated
        let scParsed = null;
        if (scRes.status === 200 && scRes.html) {
          scParsed = parseOutlineTable(scRes.html);
          if (scParsed.byDistrict && Object.keys(scParsed.byDistrict).length > 0) {
            this.scDistrictCache.set(meta.code, scParsed.byDistrict);
          }
        }

        const prev = this.cities.get(meta.code) || null;

        // Fast path: neither TC nor SC changed and we already have a verified snapshot
        if (tcRes.status === 304 && scRes.status === 304 && prev) {
          return;
        }

        // Only SC changed (e.g. SC caught up to TC a second later) -> re-verify outline against existing TC
        if (tcRes.status === 304 && scParsed && prev) {
          const syntheticTc = {
            reportedStations: prev.reportedStations,
            totalStations: prev.totalStations,
            progressPct: prev.progressPct,
            cecUpdatedAt: prev.cecUpdatedAt,
            totalCandidateVotes: prev.totalCandidateVotes,
            candidates: prev.candidates,
          };
          const check = validateAndEnrichCity({ meta, tc: syntheticTc, sc: scParsed, prev });
          if (check.ok) {
            // Preserve zero deltas since candidate votes didn't move
            check.snapshot.deltaStations = 0;
            check.snapshot.deltaTotalVotes = 0;
            check.snapshot.candidates = check.snapshot.candidates.map((c) => ({ ...c, deltaVotes: 0 }));
            this.cities.set(meta.code, check.snapshot);
            saveCitySnapshot(check.snapshot);
            updatedCities.push(check.snapshot);
          }
          return;
        }

        if (tcRes.status !== 200 || !tcRes.html) {
          return;
        }

        const tcParsed = parseCandidateTable(tcRes.html);
        const validation = validateAndEnrichCity({
          meta,
          tc: tcParsed,
          sc: scParsed,
          prev,
        });

        if (!validation.ok) {
          if (validation.rejectedRollback) {
            this.telemetry.rollbacksBlocked++;
            const evt = addEvent(
              'ANTI_ROLLBACK',
              meta.code,
              meta.name,
              `${meta.name}：${validation.issues[0]}`,
              { issues: validation.issues }
            );
            newEvents.push(evt);
          }
          return;
        }

        const snap = validation.snapshot;
        this.cities.set(meta.code, snap);

        if (validation.changed) {
          saveCitySnapshot(snap);
          updatedCities.push(snap);

          if (validation.leadChanged && snap.candidates[0]) {
            const top = snap.candidates[0];
            const second = snap.candidates[1];
            const evt = addEvent(
              'LEAD_CHANGE',
              meta.code,
              meta.name,
              `【翻盤】${meta.name}領先易主！${top.name}（${top.party}）反超領先 ${second ? `${(top.votes - second.votes).toLocaleString()} 票` : ''}`,
              { leader: top.name, margin: snap.leadMarginVotes }
            );
            newEvents.push(evt);
          } else if (validation.justCompleted && snap.candidates[0]) {
            const top = snap.candidates[0];
            const evt = addEvent(
              'COMPLETED',
              meta.code,
              meta.name,
              `【開票完成】${meta.name} 100% 開出（${snap.totalStations}/${snap.totalStations} 所），${top.name}（${top.party}）以 ${top.votes.toLocaleString()} 票（${top.votePct}%）領先`,
              { leader: top.name, votes: top.votes }
            );
            newEvents.push(evt);
          } else if (prev && (snap.deltaStations > 0 || snap.deltaTotalVotes > 0)) {
            const top = snap.candidates[0];
            const second = snap.candidates[1];
            const msg = second
              ? `${meta.name} +${snap.deltaStations} 所（${snap.progressPct}%）｜${top.name} ${top.votes.toLocaleString()}（+${top.deltaVotes.toLocaleString()}）vs ${second.name} ${second.votes.toLocaleString()}（+${second.deltaVotes.toLocaleString()}）`
              : `${meta.name} +${snap.deltaStations} 所（${snap.progressPct}%）｜總票數 +${snap.deltaTotalVotes.toLocaleString()}`;
            const evt = addEvent('DELTA', meta.code, meta.name, msg, {
              deltaStations: snap.deltaStations,
              deltaVotes: snap.deltaTotalVotes,
            });
            newEvents.push(evt);
          }
        }
      });

      const elapsed = Math.round(performance.now() - t0);
      this.telemetry.cycleCount++;
      this.telemetry.lastCycleMs = elapsed;
      this.telemetry.lastCycleAt = new Date().toISOString();
      this.telemetry.status = successCount >= 18 ? 'LIVE' : successCount > 0 ? 'DEGRADED' : 'DEGRADED';
      this.telemetry.lastError = successCount === 0 ? '無法連線至中選會計票伺服器，顯示本機已快取驗證資料' : null;

      if (updatedCities.length > 0) {
        this.emit('city_updates', {
          cities: updatedCities,
          summary: this.computeNationalSummary(),
          events: newEvents,
          telemetry: this.telemetry,
        });
      } else {
        this.emit('telemetry', { telemetry: this.telemetry });
      }

      return { updated: updatedCities, elapsed };
    } finally {
      this._pollingCities = false;
    }
  }

  /**
   * Poll all districts (行政區) for a specific city on-demand or while watched
   */
  async pollCityDistricts(cityCode, { force = false } = {}) {
    const meta = CITY_BY_CODE.get(cityCode);
    if (!meta) return [];
    if (this._pollingDistricts.has(cityCode) && !force) {
      return this.districtsCache.get(cityCode) || [];
    }

    this._pollingDistricts.add(cityCode);
    try {
      const existingList = this.districtsCache.get(cityCode) || [];
      const existingByCode = new Map(existingList.map((d) => [d.code, d]));
      const scDistrictMap = this.scDistrictCache.get(cityCode) || {};
      let anyChanged = false;

      const results = await mapPool(meta.districts, MAX_CONCURRENCY, async (dMeta) => {
        const url = `${CEC_BASE}/TC/${cityCode}00${dMeta.code}0000000.html`;
        const res = await this.fetchConditional(url, force);
        const prev = existingByCode.get(dMeta.code) || null;
        const scRow = scDistrictMap[dMeta.name] || null;

        if (res.status === 304 && prev) {
          // Attach latest SC outline if available
          if (scRow) {
            return { ...prev, outline: scRow };
          }
          return prev;
        }

        if (res.status !== 200 || !res.html) {
          return prev;
        }

        const parsed = parseCandidateTable(res.html);
        // Anti-rollback for district too
        if (prev && parsed.reportedStations < prev.reportedStations) {
          return prev;
        }

        const prevCandMap = new Map((prev?.candidates || []).map((c) => [c.no, c]));
        const candidates = parsed.candidates.map((c, idx) => {
          const old = prevCandMap.get(c.no);
          return {
            ...c,
            rank: idx + 1,
            deltaVotes: old ? Math.max(0, c.votes - old.votes) : 0,
          };
        });

        const leader = candidates[0] || null;
        const runnerUp = candidates[1] || null;
        const leadMarginVotes = leader && runnerUp ? leader.votes - runnerUp.votes : leader?.votes || 0;
        const leadMarginPct =
          leader && runnerUp ? Number((leader.votePct - runnerUp.votePct).toFixed(2)) : leader?.votePct || 0;

        const districtSnap = {
          cityCode,
          code: dMeta.code,
          name: dMeta.name,
          en: dMeta.en,
          reportedStations: parsed.reportedStations,
          totalStations: parsed.totalStations,
          progressPct: parsed.progressPct,
          totalCandidateVotes: parsed.totalCandidateVotes,
          leadMarginVotes,
          leadMarginPct,
          candidates,
          outline: scRow,
          cecUpdatedAt: parsed.cecUpdatedAt,
          fetchedAt: new Date().toISOString(),
        };

        if (
          !prev ||
          prev.reportedStations !== districtSnap.reportedStations ||
          prev.totalCandidateVotes !== districtSnap.totalCandidateVotes
        ) {
          anyChanged = true;
          saveDistrictSnapshot(cityCode, districtSnap);
        }
        return districtSnap;
      });

      const cleanList = results.filter(Boolean);
      this.districtsCache.set(cityCode, cleanList);

      if (anyChanged || force) {
        this.emit('district_updates', {
          cityCode,
          districts: cleanList,
          updatedAt: new Date().toISOString(),
        });
      }
      return cleanList;
    } finally {
      this._pollingDistricts.delete(cityCode);
    }
  }

  watchCity(cityCode) {
    if (!CITY_BY_CODE.has(cityCode)) return;
    const prev = this.watchedCities.get(cityCode) || 0;
    this.watchedCities.set(cityCode, prev + 1);
    // Trigger immediate background refresh for snappy UX
    this.pollCityDistricts(cityCode).catch(() => {});
  }

  unwatchCity(cityCode) {
    if (!cityCode) return;
    const prev = this.watchedCities.get(cityCode) || 0;
    if (prev <= 1) this.watchedCities.delete(cityCode);
    else this.watchedCities.set(cityCode, prev - 1);
  }

  getOrderedCities() {
    return CITIES_META.cities.map((meta) => this.cities.get(meta.code)).filter(Boolean);
  }

  computeNationalSummary() {
    const list = this.getOrderedCities();
    let reportedStations = 0;
    let totalStations = 0;
    let totalVotes = 0;
    let completedCities = 0;
    let verifiedCities = 0;
    let latestCecUpdatedAt = '';

    const partySeats = {};

    for (const c of list) {
      reportedStations += c.reportedStations || 0;
      totalStations += c.totalStations || 0;
      totalVotes += c.totalCandidateVotes || 0;
      if (c.isComplete) completedCities++;
      if (c.verification?.status === 'VERIFIED') verifiedCities++;
      if (c.cecUpdatedAt && c.cecUpdatedAt > latestCecUpdatedAt) {
        latestCecUpdatedAt = c.cecUpdatedAt;
      }
      const leader = c.candidates?.[0];
      if (leader && leader.votes > 0) {
        const key = leader.party;
        if (!partySeats[key]) {
          partySeats[key] = { party: key, leading: 0, completed: 0, sixLeading: 0, cities: [] };
        }
        partySeats[key].leading++;
        if (c.isComplete || c.isOfficialElected) partySeats[key].completed++;
        if (c.isSix) partySeats[key].sixLeading++;
        partySeats[key].cities.push(c.name);
      }
    }

    const partySummary = Object.values(partySeats).sort((a, b) => b.leading - a.leading);

    return {
      totalCities: CITIES_META.cities.length,
      loadedCities: list.length,
      completedCities,
      verifiedCities,
      reportedStations,
      totalStations,
      progressPct:
        totalStations > 0 ? Number(((reportedStations / totalStations) * 100).toFixed(2)) : 0,
      totalVotes,
      latestCecUpdatedAt,
      partySummary,
    };
  }

  start() {
    // Initial immediate poll
    this.pollAllCities({ force: true }).catch(() => {});

    this._cityTimer = setInterval(() => {
      this.pollAllCities().catch(() => {});
    }, CITY_POLL_INTERVAL_MS);

    this._districtTimer = setInterval(() => {
      for (const [cityCode, count] of this.watchedCities.entries()) {
        if (count > 0) {
          this.pollCityDistricts(cityCode).catch(() => {});
        }
      }
    }, DISTRICT_POLL_INTERVAL_MS);
  }

  stop() {
    if (this._cityTimer) clearInterval(this._cityTimer);
    if (this._districtTimer) clearInterval(this._districtTimer);
  }
}

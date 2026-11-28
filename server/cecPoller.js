import EventEmitter from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCandidateTable, parseOutlineTable, parseReferendumTable } from './cecParser.js';
import { validateAndEnrichCity } from './validator.js';
import {
  addEvent,
  getDistrictsByCity,
  loadAllCitiesLatest,
  loadKv,
  saveCitySnapshot,
  saveDistrictSnapshot,
  saveKv,
} from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CEC_BASE = 'https://vote.cec.gov.tw/2026-local/zh-TW';
const CEC_REF_BASE = 'https://vote.cec.gov.tw/2026-ref';
const CITY_POLL_INTERVAL_MS = Number(process.env.CITY_POLL_MS || 6000);
const COMPLETED_CITY_RECHECK_MS = 60000; // Adaptive slowdown once 100% & verified
const DISTRICT_POLL_INTERVAL_MS = Number(process.env.DISTRICT_POLL_MS || 8000);
const REF_POLL_INTERVAL_MS = Number(process.env.REF_POLL_MS || 12000);
const FETCH_TIMEOUT_MS = 6500;
const MAX_CONCURRENCY = 8;

const REFERENDUM_META = {
  caseNo: 22,
  title: '第 22 案 全國性公民投票',
  shortTitle: '使用核電振興經濟、廢除非核家園能源政策',
  question: '你是否支持政府使用「核電」振興經濟，以廢除「非核家園」的能源政策？',
  officialEligibleVoters: 20003835,
  passThresholdVotes: 5000959, // 20,003,835 / 4 = 5,000,958.75 -> 5,000,959
  sourceUrl: 'https://vote.cec.gov.tw/2026-ref/zh-TW/indexM.html',
};

const metaPath = path.join(__dirname, 'data', 'cities-meta.json');
export const CITIES_META = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
const CITY_BY_CODE = new Map(CITIES_META.cities.map((c) => [c.code, c]));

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
    this.cities = loadAllCitiesLatest();
    this.scDistrictCache = new Map();
    this.districtsCache = new Map();
    this.etags = new Map();
    this.lastCityPollAt = new Map();
    this.watchedCities = new Map();
    this.referendum = loadKv('referendum_22') || {
      ...REFERENDUM_META,
      status: 'WAITING',
      reportedStations: 0,
      totalStations: 18248,
      progressPct: 0,
      agree: 0,
      disagree: 0,
      agreePct: 0,
      disagreePct: 0,
      agreePctOfEligible: 0,
      thresholdProgressPct: 0,
      passedThreshold: false,
      validVotes: 0,
      invalidVotes: 0,
      totalBallots: 0,
      turnoutPct: 0,
      byCity: [],
      cecUpdatedAt: '',
      fetchedAt: null,
      endpointUsed: null,
    };
    this._refEndpointUrl = null;

    for (const c of CITIES_META.cities) {
      const saved = getDistrictsByCity(c.code);
      if (saved.length > 0) this.districtsCache.set(c.code, saved);
    }

    this.telemetry = {
      sourceUrl: 'https://vote.cec.gov.tw/2026-local/',
      pollIntervalMs: CITY_POLL_INTERVAL_MS,
      districtPollIntervalMs: DISTRICT_POLL_INTERVAL_MS,
      adaptiveCompletedIntervalMs: COMPLETED_CITY_RECHECK_MS,
      cycleCount: 0,
      lastCycleMs: 0,
      lastCycleAt: null,
      http200: 0,
      http304: 0,
      httpErrors: 0,
      rollbacksBlocked: 0,
      adaptiveSkippedCount: 0,
      consecutiveFailCycles: 0,
      status: 'STARTING',
      lastError: null,
    };

    this._cityTimer = null;
    this._districtTimer = null;
    this._refTimer = null;
    this._pollingCities = false;
    this._pollingDistricts = new Set();
    this._pollingRef = false;
  }

  async fetchConditional(url, force = false) {
    const cached = this.etags.get(url);
    const headers = {
      'User-Agent': 'Taiwan2026LiveTally/2.0 (Official CEC Adaptive Poller)',
      Accept: 'text/html,application/xhtml+xml,application/json',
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
      return {
        status: 0,
        error: err?.name === 'AbortError' ? 'TIMEOUT' : err?.message || 'FETCH_ERROR',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Adaptive city poller: skips 100%-completed & verified cities for 60s
   * to maximize speed & minimize load on unfinished battleground cities.
   */
  async pollAllCities({ force = false } = {}) {
    if (this._pollingCities && !force) return { updated: [], skipped: true };
    this._pollingCities = true;
    const t0 = performance.now();
    const nowMs = Date.now();

    const updatedCities = [];
    const newEvents = [];
    let successCount = 0;
    let polledTargets = 0;

    try {
      const targets = CITIES_META.cities.filter((meta) => {
        if (force) return true;
        const prev = this.cities.get(meta.code);
        const lastAt = this.lastCityPollAt.get(meta.code) || 0;
        if (
          prev &&
          prev.isComplete &&
          prev.verification?.status === 'VERIFIED' &&
          nowMs - lastAt < COMPLETED_CITY_RECHECK_MS
        ) {
          this.telemetry.adaptiveSkippedCount++;
          return false;
        }
        return true;
      });

      polledTargets = targets.length;

      await mapPool(targets, MAX_CONCURRENCY, async (meta) => {
        this.lastCityPollAt.set(meta.code, Date.now());
        const tcUrl = `${CEC_BASE}/TC/${meta.code}000000000000.html`;
        const scUrl = `${CEC_BASE}/SC/${meta.code}000000000000.html`;

        const [tcRes, scRes] = await Promise.all([
          this.fetchConditional(tcUrl, force),
          this.fetchConditional(scUrl, force),
        ]);

        if (tcRes.status === 200 || tcRes.status === 304) successCount++;

        let scParsed = null;
        if (scRes.status === 200 && scRes.html) {
          scParsed = parseOutlineTable(scRes.html);
          if (scParsed.byDistrict && Object.keys(scParsed.byDistrict).length > 0) {
            this.scDistrictCache.set(meta.code, scParsed.byDistrict);
          }
        }

        const prev = this.cities.get(meta.code) || null;

        if (tcRes.status === 304 && scRes.status === 304 && prev) {
          return;
        }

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

      if (polledTargets === 0 || successCount >= Math.max(1, Math.floor(polledTargets * 0.7))) {
        this.telemetry.consecutiveFailCycles = 0;
        this.telemetry.status = 'LIVE';
        this.telemetry.lastError = null;
      } else {
        this.telemetry.consecutiveFailCycles++;
        this.telemetry.status = 'DEGRADED';
        this.telemetry.lastError = '中選會伺服器尖峰繁忙，系統已保留最新驗證快照並自動重試';
      }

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
   * Auto-discover official CEC 2026 Referendum Case 22 URL by inspecting indexM.html
   * and walking the exact VoteApp tree serial definitions (prefix, c, y, content, full).
   */
  async resolveReferendumUrl() {
    if (this._refEndpointUrl) return this._refEndpointUrl;

    const candidateUrls = new Set();

    // 1. Discover exact tree-compiled filename from indexM.html
    let treeUrl = `${CEC_REF_BASE}/assets/def/tree-compiled.2026-ref.min.json`;
    try {
      const idxRes = await this.fetchConditional(`${CEC_REF_BASE}/zh-TW/indexM.html`, true);
      if (idxRes.status === 200 && idxRes.html) {
        const m = idxRes.html.match(/\.\.\/(assets\/def\/[^"']+\.json)/);
        if (m) treeUrl = `${CEC_REF_BASE}/${m[1]}`;
      }
    } catch {
      // keep default treeUrl
    }

    // 2. Parse tree JSON and collect all serial definitions (prefix, y, r, content, full)
    const prefixes = new Set(['00', 'F1', 'F2', 'FF', 'RF', 'R1', '22', 'T1', 'TC']);
    const yVals = new Set(['00', '01', '22']);
    let treeHead = null;

    try {
      const res = await this.fetchConditional(treeUrl, true);
      if (res.status === 200 && res.html) {
        const raw = res.html;
        treeHead = raw.slice(0, 600);
        for (const m of raw.matchAll(/"prefix"\s*:\s*"([A-Za-z0-9_-]+)"/g)) {
          prefixes.add(m[1]);
        }
        for (const m of raw.matchAll(/"(?:y|r|case|caseNo)"\s*:\s*"([A-Za-z0-9_-]+)"/g)) {
          yVals.add(m[1]);
        }
        for (const m of raw.matchAll(/"full"\s*:\s*"([^"]+\.html)"/g)) {
          const full = m[1].replace(/^\/+/, '');
          candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${full}`);
        }
        for (const m of raw.matchAll(/"content"\s*:\s*"([A-Za-z0-9_-]+)"/g)) {
          const content = m[1];
          candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${content}.html`);
          for (const p of prefixes) {
            candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${p}/${content}.html`);
          }
        }
      }
    } catch {
      // fall through to probes
    }

    // 3. Generate standard VoteApp computeLink combinations:
    //    prefix / c(5) + y(2) + d(3) + v(3) + b(4) .html  AND  prefix / 00000000000000000.html
    for (const p of prefixes) {
      for (const y of yVals) {
        candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${p}/00000${y}0000000000.html`);
        candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${p}/${y}000000000000000.html`);
        candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${p}/F${y}00000000000000.html`);
      }
      candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${p}/00000000000000000.html`);
      candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${p}/000000000000000000.html`);
      candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${p}/0000000000000000.html`);
      candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${p}/000000000000000.html`);
      candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${p}/000000000000.html`);
      candidateUrls.add(`${CEC_REF_BASE}/zh-TW/${p}/00000.html`);
    }

    const list = Array.from(candidateUrls);
    let foundUrl = null;

    await mapPool(list, MAX_CONCURRENCY, async (url) => {
      if (foundUrl) return;
      const probe = await this.fetchConditional(url, true);
      if (probe.status === 200 && probe.html && probe.html.includes('同意')) {
        const parsed = parseReferendumTable(probe.html);
        if (parsed.national) {
          foundUrl = url;
        }
      }
    });

    if (foundUrl) {
      this._refEndpointUrl = foundUrl;
      this.referendum.debugInfo = undefined;
    } else {
      this.referendum.debugInfo = { treeUrl, prefixes: [...prefixes], yVals: [...yVals], treeHead };
    }
    return foundUrl;
  }

  async pollReferendum({ force = false } = {}) {
    if (this._pollingRef && !force) return this.referendum;
    this._pollingRef = true;
    try {
      const url = await this.resolveReferendumUrl();
      if (!url) return this.referendum;

      const res = await this.fetchConditional(url, force);
      if (res.status !== 200 || !res.html) return this.referendum;

      const parsed = parseReferendumTable(res.html);
      const nat = parsed.national;
      if (!nat) return this.referendum;

      // Anti-rollback guard
      if (
        this.referendum.reportedStations > 0 &&
        parsed.reportedStations < this.referendum.reportedStations
      ) {
        return this.referendum;
      }

      // If national page only had 1 summary row, also fetch per-city pages when URL matches prefix/00000... pattern
      let byCity = parsed.byCity || [];
      const cityPatternMatch = url.match(/^(https:\/\/vote\.cec\.gov\.tw\/2026-ref\/zh-TW\/[^/]+\/)00000([A-Za-z0-9]{2}0{10}\.html)$/);
      if (byCity.length === 0 && cityPatternMatch) {
        const [, prefixBase, suffixRest] = cityPatternMatch;
        const cityRows = await mapPool(CITIES_META.cities, MAX_CONCURRENCY, async (meta) => {
          const cUrl = `${prefixBase}${meta.code}${suffixRest}`;
          const cRes = await this.fetchConditional(cUrl, force);
          if (cRes.status !== 200 || !cRes.html) return null;
          const cp = parseReferendumTable(cRes.html);
          if (!cp.national) return null;
          return { ...cp.national, areaName: meta.name };
        });
        const validCityRows = cityRows.filter(Boolean);
        if (validCityRows.length > 0) {
          byCity = validCityRows;
        }
      }

      const eligible = REFERENDUM_META.officialEligibleVoters;
      const threshold = REFERENDUM_META.passThresholdVotes;
      const agreePctOfEligible = Number(((nat.agree / eligible) * 100).toFixed(2));
      const thresholdProgressPct = Number(Math.min(100, (nat.agree / threshold) * 100).toFixed(2));
      const passedThreshold = nat.agree >= threshold && nat.agree > nat.disagree;

      const nextRef = {
        ...REFERENDUM_META,
        status: parsed.reportedStations > 0 || nat.agree + nat.disagree > 0 ? 'LIVE' : 'WAITING',
        reportedStations: parsed.reportedStations,
        totalStations: parsed.totalStations || 18248,
        progressPct: parsed.progressPct,
        agree: nat.agree,
        disagree: nat.disagree,
        agreePct: nat.agreePct,
        disagreePct: nat.disagreePct,
        agreePctOfEligible,
        thresholdProgressPct,
        passedThreshold,
        validVotes: nat.validVotes,
        invalidVotes: nat.invalidVotes,
        totalBallots: nat.totalBallots,
        turnoutPct: nat.turnoutPct,
        byCity: byCity.length > 0 ? byCity : this.referendum.byCity || [],
        cecUpdatedAt: parsed.cecUpdatedAt,
        fetchedAt: new Date().toISOString(),
        endpointUsed: url,
      };

      const changed =
        this.referendum.agree !== nextRef.agree ||
        this.referendum.disagree !== nextRef.disagree ||
        this.referendum.reportedStations !== nextRef.reportedStations ||
        this.referendum.endpointUsed !== nextRef.endpointUsed;

      this.referendum = nextRef;
      if (changed) {
        saveKv('referendum_22', nextRef);
        this.emit('referendum_update', { referendum: nextRef });
      }
      return nextRef;
    } finally {
      this._pollingRef = false;
    }
  }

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
          return scRow ? { ...prev, outline: scRow } : prev;
        }
        if (res.status !== 200 || !res.html) {
          return prev;
        }

        const parsed = parseCandidateTable(res.html);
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
    let electedCount = 0;
    let projectedCount = 0;
    let verifiedCities = 0;
    let latestCecUpdatedAt = '';

    const partySeats = {};

    for (const c of list) {
      reportedStations += c.reportedStations || 0;
      totalStations += c.totalStations || 0;
      totalVotes += c.totalCandidateVotes || 0;
      if (c.isComplete) completedCities++;
      const callSt = c.electionCall?.status;
      if (callSt === 'ELECTED') electedCount++;
      else if (callSt === 'PROJECTED') projectedCount++;
      if (c.verification?.status === 'VERIFIED') verifiedCities++;
      if (c.cecUpdatedAt && c.cecUpdatedAt > latestCecUpdatedAt) {
        latestCecUpdatedAt = c.cecUpdatedAt;
      }
      const leader = c.candidates?.[0];
      if (leader && leader.votes > 0) {
        const key = leader.party;
        if (!partySeats[key]) {
          partySeats[key] = {
            party: key,
            leading: 0,
            completed: 0,
            elected: 0,
            projected: 0,
            sixLeading: 0,
            cities: [],
          };
        }
        partySeats[key].leading++;
        if (c.isComplete || c.isOfficialElected) partySeats[key].completed++;
        if (callSt === 'ELECTED') partySeats[key].elected++;
        else if (callSt === 'PROJECTED') partySeats[key].projected++;
        if (c.isSix) partySeats[key].sixLeading++;
        partySeats[key].cities.push(c.name);
      }
    }

    const partySummary = Object.values(partySeats).sort(
      (a, b) => b.elected + b.projected - (a.elected + a.projected) || b.leading - a.leading
    );

    return {
      totalCities: CITIES_META.cities.length,
      loadedCities: list.length,
      completedCities,
      electedCount,
      projectedCount,
      calledTotal: electedCount + projectedCount,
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

  _scheduleNextCityPoll() {
    // Exponential backoff if CEC CDN briefly fails consecutively
    const backoff =
      this.telemetry.consecutiveFailCycles > 0
        ? Math.min(30000, CITY_POLL_INTERVAL_MS * Math.pow(2, this.telemetry.consecutiveFailCycles))
        : CITY_POLL_INTERVAL_MS;

    this._cityTimer = setTimeout(async () => {
      await this.pollAllCities().catch(() => {});
      this._scheduleNextCityPoll();
    }, backoff);
  }

  start() {
    this.pollAllCities({ force: true })
      .catch(() => {})
      .finally(() => this._scheduleNextCityPoll());

    this.pollReferendum({ force: true }).catch(() => {});
    this._refTimer = setInterval(() => {
      this.pollReferendum().catch(() => {});
    }, REF_POLL_INTERVAL_MS);

    this._districtTimer = setInterval(() => {
      for (const [cityCode, count] of this.watchedCities.entries()) {
        if (count > 0) {
          this.pollCityDistricts(cityCode).catch(() => {});
        }
      }
    }, DISTRICT_POLL_INTERVAL_MS);
  }

  stop() {
    if (this._cityTimer) clearTimeout(this._cityTimer);
    if (this._districtTimer) clearInterval(this._districtTimer);
    if (this._refTimer) clearInterval(this._refTimer);
  }
}

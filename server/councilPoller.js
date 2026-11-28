import { parseCandidateTable } from './cecParser.js';
import { CITIES_META } from './cecPoller.js';
import { loadKv, saveKv } from './db.js';

const CEC_LOCAL_BASE = 'https://vote.cec.gov.tw/2026-local';
const FETCH_TIMEOUT_MS = 6500;
const MAX_CONCURRENCY = 8;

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

/**
 * Extracts per-city councilor constituency codes (`y`: "01", "02", ...) from CEC's
 * official tree-compiled.2026-local.min.json (`qbd0` = 直轄市議員 / 縣市議員).
 */
function extractConstituenciesFromTree(tree) {
  const byCity = {};
  const areaRoot = tree?._AREAROOT?.next || [];

  for (const cityNodeId of areaRoot) {
    const cityNode = tree[cityNodeId];
    const cityCode = cityNode?.serial?.c;
    if (!cityCode) continue;

    // Look for overrides scoped to qbd0 (councilor) or nodes with 'Y' tag
    let yNodeIds = [];
    if (Array.isArray(cityNode.overrides)) {
      for (const ov of cityNode.overrides) {
        const anc = ov?.conditions?.ancestors;
        const matchesCouncil =
          (Array.isArray(anc) && anc.includes('qbd0')) ||
          (anc && Array.isArray(anc.tags) && anc.tags.includes('T1'));
        if (matchesCouncil && Array.isArray(ov?.mutations?.next)) {
          yNodeIds = ov.mutations.next;
          break;
        }
      }
    }

    const list = [];
    for (const yid of yNodeIds) {
      const yNode = tree[yid];
      if (!yNode) continue;
      if (Array.isArray(yNode)) {
        // Compact array fallback if encoded similarly to districts
        const yCode = String(yNode[1] || '').padStart(2, '0');
        const zh = yNode[2] || `第${yCode}選舉區`;
        if (yCode && yCode !== '00') list.push({ y: yCode, name: zh });
      } else {
        const yCode = String(yNode?.serial?.y || '').padStart(2, '0');
        const zh = yNode.zh || `第${yCode}選舉區`;
        if (yCode && yCode !== '00') list.push({ y: yCode, name: zh });
      }
    }

    if (list.length > 0) {
      byCity[cityCode] = list;
    }
  }

  return byCity;
}

export class CouncilPoller {
  constructor() {
    this.etags = new Map();
    this.constituencyMap = loadKv('council_constituency_map') || {};
    this.cityCache = new Map();
    this.inFlight = new Map();
    this._treeLoaded = Object.keys(this.constituencyMap).length >= 22;
  }

  async fetchConditional(url, force = false) {
    const cached = this.etags.get(url);
    const headers = {
      'User-Agent': 'Taiwan2026LiveTally/2.0 (Official CEC Council Poller)',
      Accept: 'text/html,application/json',
    };
    if (!force && cached?.etag) headers['If-None-Match'] = cached.etag;
    if (!force && cached?.lastModified) headers['If-Modified-Since'] = cached.lastModified;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      if (res.status === 304) return { status: 304, html: null };
      if (!res.ok) return { status: res.status, html: null };
      const html = await res.text();
      const etag = res.headers.get('etag');
      const lastModified = res.headers.get('last-modified');
      if (etag || lastModified) this.etags.set(url, { etag, lastModified });
      return { status: 200, html };
    } catch {
      return { status: 0, html: null };
    } finally {
      clearTimeout(timeout);
    }
  }

  async ensureTreeLoaded() {
    if (this._treeLoaded) return;
    const res = await this.fetchConditional(
      `${CEC_LOCAL_BASE}/assets/def/tree-compiled.2026-local.min.json`,
      true
    );
    if (res.status === 200 && res.html) {
      try {
        const tree = JSON.parse(res.html);
        const extracted = extractConstituenciesFromTree(tree);
        if (Object.keys(extracted).length > 0) {
          this.constituencyMap = { ...this.constituencyMap, ...extracted };
          saveKv('council_constituency_map', this.constituencyMap);
          this._treeLoaded = Object.keys(this.constituencyMap).length >= 20;
        }
      } catch {
        // fall through to probing
      }
    }
  }

  /**
   * Fallback discovery: probes T1/{cityCode}{01..20}0000000000.html directly if tree lacked a city
   */
  async discoverConstituenciesByProbe(cityCode) {
    const probes = Array.from({ length: 20 }, (_, i) => String(i + 1).padStart(2, '0'));
    const found = [];

    const results = await mapPool(probes, MAX_CONCURRENCY, async (y) => {
      const url = `${CEC_LOCAL_BASE}/zh-TW/T1/${cityCode}${y}0000000000.html`;
      const res = await this.fetchConditional(url, true);
      if (res.status === 200 && res.html && res.html.includes('候選人得票數')) {
        const parsed = parseCandidateTable(res.html);
        // Extract clean constituency label from title e.g. "臺北市 議員選舉 第01選舉區 候選人得票數"
        const match = parsed.title.match(/(第\d+選舉區[^候]*|平地原住民[^候]*|山地原住民[^候]*)/);
        const name = match ? match[1].trim() : `第${y}選舉區`;
        return { y, name, preParsed: parsed };
      }
      return null;
    });

    for (const item of results) {
      if (item) found.push(item);
    }

    if (found.length > 0) {
      this.constituencyMap[cityCode] = found.map(({ y, name }) => ({ y, name }));
      saveKv('council_constituency_map', this.constituencyMap);
    }
    return found;
  }

  buildConstituencySnapshot(cityCode, y, defaultName, parsed, prevItem) {
    // Anti-rollback guard
    if (prevItem && parsed.reportedStations < prevItem.reportedStations) {
      return prevItem;
    }

    const seats = Math.max(1, parsed.seats || 1);
    const isComplete = parsed.totalStations > 0 && parsed.reportedStations >= parsed.totalStations;
    const prevCandMap = new Map((prevItem?.candidates || []).map((c) => [c.no, c]));

    const candidates = parsed.candidates.map((c, idx) => {
      const rank = idx + 1;
      const old = prevCandMap.get(c.no);
      const inSeats = rank <= seats && c.votes > 0;
      const confirmedElected = Boolean(c.elected || (isComplete && rank <= seats && c.votes > 0));
      return {
        ...c,
        rank,
        deltaVotes: old ? Math.max(0, c.votes - old.votes) : 0,
        inSeats,
        confirmedElected,
      };
    });

    const lastIn = candidates[seats - 1] || null;
    const firstOut = candidates[seats] || null;
    const cutoffVotes = lastIn?.votes || 0;
    const runnerUpVotes = firstOut?.votes || 0;
    const cutoffMargin = lastIn && firstOut ? Math.max(0, cutoffVotes - runnerUpVotes) : null;

    // Extract cleaner title if CEC title contains full district description
    const titleMatch = parsed.title.match(/(第\d+選舉區[^\s]*|平地原住民[^\s]*|山地原住民[^\s]*)/);
    const name = defaultName || (titleMatch ? titleMatch[1] : `第${y}選舉區`);

    return {
      cityCode,
      y,
      name,
      fullTitle: parsed.title || name,
      seats,
      reportedStations: parsed.reportedStations,
      totalStations: parsed.totalStations,
      progressPct: parsed.progressPct,
      isComplete,
      totalCandidateVotes: parsed.totalCandidateVotes,
      cutoffVotes,
      runnerUpVotes,
      cutoffMargin,
      candidates,
      cecUpdatedAt: parsed.cecUpdatedAt,
      fetchedAt: new Date().toISOString(),
    };
  }

  /**
   * Fetch all councilor constituencies for a given city (with ETag caching & SQLite persistence)
   */
  async getCityCouncil(cityCode, { force = false } = {}) {
    const cityMeta = CITY_BY_CODE.get(cityCode);
    if (!cityMeta) return null;

    if (this.inFlight.has(cityCode) && !force) {
      return this.inFlight.get(cityCode);
    }

    const task = (async () => {
      const prevCity = this.cityCache.get(cityCode) || loadKv(`council_city_${cityCode}`) || null;
      const prevByY = new Map((prevCity?.constituencies || []).map((x) => [x.y, x]));

      await this.ensureTreeLoaded();

      let defs = this.constituencyMap[cityCode] || [];
      let probedMap = new Map();

      if (defs.length === 0) {
        const probed = await this.discoverConstituenciesByProbe(cityCode);
        defs = probed.map(({ y, name }) => ({ y, name }));
        for (const p of probed) probedMap.set(p.y, p.preParsed);
      }

      if (defs.length === 0) {
        return (
          prevCity || {
            cityCode,
            cityName: cityMeta.name,
            kind: cityMeta.isSix ? '直轄市議員' : '縣市議員',
            totalSeats: 0,
            totalCandidates: 0,
            reportedStations: 0,
            totalStations: 0,
            progressPct: 0,
            partySeats: [],
            constituencies: [],
            cecUpdatedAt: '',
            fetchedAt: new Date().toISOString(),
            status: 'WAITING',
          }
        );
      }

      const constituencies = await mapPool(defs, MAX_CONCURRENCY, async (def) => {
        const prevItem = prevByY.get(def.y) || null;
        if (probedMap.has(def.y)) {
          return this.buildConstituencySnapshot(
            cityCode,
            def.y,
            def.name,
            probedMap.get(def.y),
            prevItem
          );
        }

        const url = `${CEC_LOCAL_BASE}/zh-TW/T1/${cityCode}${def.y}0000000000.html`;
        const res = await this.fetchConditional(url, force);
        if (res.status === 304 && prevItem) return prevItem;
        if (res.status !== 200 || !res.html) return prevItem;

        const parsed = parseCandidateTable(res.html);
        return this.buildConstituencySnapshot(cityCode, def.y, def.name, parsed, prevItem);
      });

      const validList = constituencies.filter(Boolean).sort((a, b) => a.y.localeCompare(b.y));

      // Aggregate city-wide council seat totals & party breakdown
      let totalSeats = 0;
      let totalCandidates = 0;
      let reportedStations = 0;
      let totalStations = 0;
      let latestCecUpdatedAt = '';
      const partyMap = {};

      for (const item of validList) {
        totalSeats += item.seats;
        totalCandidates += item.candidates.length;
        reportedStations += item.reportedStations;
        totalStations += item.totalStations;
        if (item.cecUpdatedAt && item.cecUpdatedAt > latestCecUpdatedAt) {
          latestCecUpdatedAt = item.cecUpdatedAt;
        }
        for (const c of item.candidates) {
          if (c.inSeats) {
            if (!partyMap[c.party]) {
              partyMap[c.party] = { party: c.party, seats: 0, confirmed: 0 };
            }
            partyMap[c.party].seats++;
            if (c.confirmedElected) partyMap[c.party].confirmed++;
          }
        }
      }

      const partySeats = Object.values(partyMap).sort((a, b) => b.seats - a.seats);

      const snapshot = {
        cityCode,
        cityName: cityMeta.name,
        kind: cityMeta.isSix ? '直轄市議員' : '縣市議員',
        constituencyCount: validList.length,
        totalSeats,
        totalCandidates,
        reportedStations,
        totalStations,
        progressPct:
          totalStations > 0 ? Number(((reportedStations / totalStations) * 100).toFixed(2)) : 0,
        partySeats,
        constituencies: validList,
        cecUpdatedAt: latestCecUpdatedAt,
        fetchedAt: new Date().toISOString(),
        status: validList.length > 0 ? 'LIVE' : 'WAITING',
      };

      this.cityCache.set(cityCode, snapshot);
      if (validList.length > 0) {
        saveKv(`council_city_${cityCode}`, snapshot);
      }
      return snapshot;
    })();

    this.inFlight.set(cityCode, task);
    try {
      return await task;
    } finally {
      this.inFlight.delete(cityCode);
    }
  }
}

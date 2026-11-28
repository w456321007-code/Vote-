import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import compression from 'compression';
import { WebSocketServer } from 'ws';
import { CecPoller, CITIES_META } from './cecPoller.js';
import { CouncilPoller } from './councilPoller.js';
import { getCityHistory, getDistrictsByCity, getRecentEvents } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3001);
const MAP_PATH = path.join(__dirname, 'data', 'taiwan-map.json');
const MAP_JSON = fs.readFileSync(MAP_PATH, 'utf-8');

const app = express();
app.use(compression());
app.use(express.json());

// CORS for local Vite dev server
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const poller = new CecPoller();
const councilPoller = new CouncilPoller();

// ---------- REST API ----------

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    uptimeSec: Math.round(process.uptime()),
    telemetry: poller.telemetry,
    clients: wss.clients.size,
  });
});

app.get('/api/map', (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(MAP_JSON);
});

app.get('/api/snapshot', (req, res) => {
  res.json({
    election: CITIES_META.election,
    date: CITIES_META.date,
    source: CITIES_META.source,
    summary: poller.computeNationalSummary(),
    cities: poller.getOrderedCities(),
    referendum: poller.referendum,
    events: getRecentEvents(30),
    telemetry: poller.telemetry,
    serverTime: new Date().toISOString(),
  });
});

app.get('/api/referendum', async (req, res) => {
  res.json({
    referendum: poller.referendum,
    serverTime: new Date().toISOString(),
  });
});

app.get('/api/council/:cityCode', async (req, res) => {
  const { cityCode } = req.params;
  const force = req.query.force === '1' || req.query.force === 'true';
  const data = await councilPoller.getCityCouncil(cityCode, { force });
  if (!data) {
    return res.status(404).json({ error: 'City not found' });
  }
  res.json(data);
});

app.get('/api/city/:code/detail', async (req, res) => {
  const { code } = req.params;
  const city = poller.cities.get(code);
  if (!city) {
    return res.status(404).json({ error: 'City not found or not yet loaded' });
  }

  let districts = poller.districtsCache.get(code) || getDistrictsByCity(code);
  if (districts.length === 0) {
    districts = await poller.pollCityDistricts(code, { force: true });
  } else {
    poller.pollCityDistricts(code).catch(() => {});
  }

  res.json({
    city,
    history: getCityHistory(code),
    districts,
    serverTime: new Date().toISOString(),
  });
});

app.get('/api/audit', (req, res) => {
  const cities = poller.getOrderedCities().map((c) => ({
    code: c.code,
    name: c.name,
    cecUpdatedAt: c.cecUpdatedAt,
    reportedStations: c.reportedStations,
    totalStations: c.totalStations,
    totalCandidateVotes: c.totalCandidateVotes,
    scValidVotes: c.outline?.validVotes ?? null,
    scInvalidVotes: c.outline?.invalidVotes ?? null,
    scTotalBallots: c.outline?.totalBallots ?? null,
    scTurnoutPct: c.outline?.turnoutPct ?? null,
    checksum: c.checksum,
    verification: c.verification,
  }));

  res.json({
    telemetry: poller.telemetry,
    summary: poller.computeNationalSummary(),
    cities,
    events: getRecentEvents(60),
    serverTime: new Date().toISOString(),
  });
});

app.post('/api/sync', async (req, res) => {
  const cityCode = req.query.city || req.body?.cityCode || null;
  const [result] = await Promise.all([
    poller.pollAllCities({ force: true }),
    poller.pollReferendum({ force: true }),
  ]);
  if (cityCode) {
    await poller.pollCityDistricts(String(cityCode), { force: true });
  }
  res.json({
    ok: true,
    updatedCount: result.updated?.length || 0,
    elapsedMs: result.elapsed || 0,
    telemetry: poller.telemetry,
  });
});

app.get('/api/export/:format', (req, res) => {
  const format = (req.params.format || 'json').toLowerCase();
  const cities = poller.getOrderedCities();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  if (format === 'csv') {
    const header = [
      '縣市代碼',
      '縣市名稱',
      '中選會更新時間',
      '已開投開票所',
      '總投開票所',
      '開票進度%',
      '候選人號次',
      '候選人姓名',
      '推薦政黨',
      '得票數',
      '得票率%',
      '校驗狀態',
      '資料指紋SHA256',
    ];
    const rows = [header.join(',')];
    for (const c of cities) {
      for (const cand of c.candidates) {
        rows.push(
          [
            c.code,
            `"${c.name}"`,
            `"${c.cecUpdatedAt || ''}"`,
            c.reportedStations,
            c.totalStations,
            c.progressPct,
            cand.no,
            `"${cand.name}"`,
            `"${cand.partyFull}"`,
            cand.votes,
            cand.votePct,
            c.verification?.status || '',
            c.checksum,
          ].join(',')
        );
      }
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="taiwan-2026-tally-${stamp}.csv"`);
    return res.send('\uFEFF' + rows.join('\n'));
  }

  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="taiwan-2026-tally-${stamp}.json"`);
  res.send(
    JSON.stringify(
      {
        election: CITIES_META.election,
        exportedAt: new Date().toISOString(),
        source: CITIES_META.source,
        summary: poller.computeNationalSummary(),
        cities,
        referendum: poller.referendum,
      },
      null,
      2
    )
  );
});

const distDir = path.resolve(__dirname, '..', 'client', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(payload, filterFn = null) {
  const msg = JSON.stringify(payload);
  for (const ws of wss.clients) {
    if (ws.readyState !== 1) continue;
    if (filterFn && !filterFn(ws)) continue;
    ws.send(msg);
  }
}

wss.on('connection', (ws) => {
  ws.watchedCity = null;

  ws.send(
    JSON.stringify({
      type: 'init',
      election: CITIES_META.election,
      date: CITIES_META.date,
      source: CITIES_META.source,
      summary: poller.computeNationalSummary(),
      cities: poller.getOrderedCities(),
      referendum: poller.referendum,
      events: getRecentEvents(30),
      telemetry: poller.telemetry,
      serverTime: new Date().toISOString(),
    })
  );

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', t: msg.t, serverTime: Date.now() }));
      } else if (msg.type === 'watch_city') {
        const nextCity = msg.cityCode || null;
        if (ws.watchedCity && ws.watchedCity !== nextCity) {
          poller.unwatchCity(ws.watchedCity);
        }
        ws.watchedCity = nextCity;
        if (nextCity) {
          poller.watchCity(nextCity);
        }
      }
    } catch {
      // ignore malformed client messages
    }
  });

  ws.on('close', () => {
    if (ws.watchedCity) {
      poller.unwatchCity(ws.watchedCity);
      ws.watchedCity = null;
    }
  });
});

poller.on('city_updates', ({ cities, summary, events, telemetry }) => {
  broadcast({
    type: 'city_updates',
    cities,
    summary,
    events,
    telemetry,
    serverTime: new Date().toISOString(),
  });
});

poller.on('referendum_update', ({ referendum }) => {
  broadcast({
    type: 'referendum_update',
    referendum,
    serverTime: new Date().toISOString(),
  });
});

poller.on('district_updates', ({ cityCode, districts, updatedAt }) => {
  broadcast(
    {
      type: 'district_updates',
      cityCode,
      districts,
      updatedAt,
    },
    (ws) => ws.watchedCity === cityCode
  );
});

poller.on('telemetry', ({ telemetry }) => {
  broadcast({
    type: 'telemetry',
    telemetry,
    serverTime: new Date().toISOString(),
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[VoteServer] Running on http://localhost:${PORT} (WS: /ws)`);
  poller.start();
});

process.on('SIGINT', () => {
  poller.stop();
  server.close(() => process.exit(0));
});

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useElectionSocket } from './hooks/useElectionSocket';
import { REGIONS, fmtTimeOnly } from './utils/format';
import { playBroadcastChime } from './utils/sound';
import TopBar from './components/TopBar';
import PartySummaryBar from './components/PartySummaryBar';
import TaiwanMap from './components/TaiwanMap';
import CityCard from './components/CityCard';
import CityDetail from './components/CityDetail';
import WinnersPanel from './components/WinnersPanel';
import CouncilPanel from './components/CouncilPanel';
import ReferendumPanel from './components/ReferendumPanel';
import AuditPanel from './components/AuditPanel';

function readUrlState() {
  const params = new URLSearchParams(window.location.search);
  const city = params.get('city') || null;
  const councilCity = params.get('councilCity') || '63000';
  const tabParam = params.get('tab');
  const validTabs = ['overview', 'winners', 'council', 'battleground', 'map', 'referendum', 'audit'];
  const tab = validTabs.includes(tabParam) ? tabParam : 'overview';
  return { city, councilCity, tab };
}

function readStoredPins() {
  try {
    const raw = localStorage.getItem('vote2026_pinned');
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function readStoredTheme() {
  try {
    const saved = localStorage.getItem('vote2026_theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return 'light';
}

export default function App() {
  const initialUrl = useMemo(() => readUrlState(), []);
  const [activeTab, setActiveTab] = useState(initialUrl.tab);
  const [selectedCityCode, setSelectedCityCode] = useState(initialUrl.city);
  const [councilCityCode, setCouncilCityCode] = useState(initialUrl.councilCity);
  const [regionFilter, setRegionFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('default');
  const [syncing, setSyncing] = useState(false);

  const [pinnedCodes, setPinnedCodes] = useState(readStoredPins);
  const [theme, setTheme] = useState(readStoredTheme);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [breakingToast, setBreakingToast] = useState(null);

  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const toastTimerRef = useRef(null);

  // Sync dark/light theme attribute on document root
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('vote2026_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  // Persist pinned favorite cities
  useEffect(() => {
    try {
      localStorage.setItem('vote2026_pinned', JSON.stringify(pinnedCodes));
    } catch {
      // ignore
    }
  }, [pinnedCodes]);

  // Browser back/forward navigation support
  useEffect(() => {
    function onPop() {
      const next = readUrlState();
      setSelectedCityCode(next.city);
      setCouncilCityCode(next.councilCity);
      setActiveTab(next.tab);
    }
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const pushUrl = useCallback((cityCode, tab, cCity = null) => {
    const params = new URLSearchParams();
    if (cityCode) {
      params.set('city', cityCode);
    } else if (tab && tab !== 'overview') {
      params.set('tab', tab);
      if (tab === 'council' && cCity) {
        params.set('councilCity', cCity);
      }
    }
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    if (window.location.pathname + window.location.search !== nextUrl) {
      window.history.pushState({}, '', nextUrl);
    }
  }, []);

  const handleBreakingEvent = useCallback((evt) => {
    setBreakingToast(evt);
    if (soundRef.current) {
      playBroadcastChime(evt.eventType === 'LEAD_CHANGE' ? 'lead_change' : 'completed');
    }
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setBreakingToast(null), 9000);
  }, []);

  const {
    connected,
    latencyMs,
    electionTitle,
    summary,
    cities,
    citiesMap,
    referendum,
    events,
    telemetry,
    recentUpdatedCodes,
    districtsByCity,
    setDistrictsByCity,
    lastPushAt,
    forceSync,
  } = useElectionSocket(selectedCityCode, handleBreakingEvent);

  const handleSelectCity = useCallback(
    (code) => {
      setSelectedCityCode(code);
      pushUrl(code, activeTab);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [activeTab, pushUrl]
  );

  const handleBackOverview = useCallback(() => {
    setSelectedCityCode(null);
    pushUrl(null, activeTab);
  }, [activeTab, pushUrl]);

  const handleSelectTab = useCallback(
    (tab) => {
      setSelectedCityCode(null);
      setActiveTab(tab);
      pushUrl(null, tab);
    },
    [pushUrl]
  );

  const handleTogglePin = useCallback((code) => {
    setPinnedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [code, ...prev]
    );
  }, []);

  const handleToggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      if (next) playBroadcastChime('test');
      return next;
    });
  }, []);

  const handleDistrictsLoaded = useCallback(
    (code, list) => {
      setDistrictsByCity((prev) => ({ ...prev, [code]: list }));
    },
    [setDistrictsByCity]
  );

  const handleForceSync = useCallback(async () => {
    setSyncing(true);
    try {
      await forceSync(selectedCityCode);
    } finally {
      setSyncing(false);
    }
  }, [forceSync, selectedCityCode]);

  const pinnedSet = useMemo(() => new Set(pinnedCodes), [pinnedCodes]);

  const pinnedCities = useMemo(
    () => pinnedCodes.map((code) => citiesMap.get(code)).filter(Boolean),
    [pinnedCodes, citiesMap]
  );

  const closeRaceCities = useMemo(
    () =>
      cities
        .filter((c) => c.totalCandidateVotes > 0 && c.leadMarginPct < 8)
        .sort((a, b) => a.leadMarginPct - b.leadMarginPct),
    [cities]
  );

  const winnersCount = useMemo(
    () =>
      cities.filter((c) => {
        const st = c.electionCall?.status;
        return st === 'ELECTED' || st === 'PROJECTED' || c.isComplete;
      }).length,
    [cities]
  );

  const displayedCities = useMemo(() => {
    let list = activeTab === 'battleground' ? closeRaceCities : cities;

    if (activeTab === 'overview' && regionFilter !== 'all') {
      list =
        regionFilter === 'six'
          ? list.filter((c) => c.isSix)
          : list.filter((c) => c.region === regionFilter);
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.candidates.some(
            (cand) =>
              cand.name.toLowerCase().includes(q) || cand.party.toLowerCase().includes(q)
          )
      );
    }

    if (sortBy === 'closest') {
      return [...list].sort((a, b) => {
        const av = a.totalCandidateVotes > 0 ? a.leadMarginPct : 999;
        const bv = b.totalCandidateVotes > 0 ? b.leadMarginPct : 999;
        return av - bv;
      });
    }
    if (sortBy === 'progress_desc') {
      return [...list].sort((a, b) => b.progressPct - a.progressPct);
    }
    if (sortBy === 'votes_desc') {
      return [...list].sort((a, b) => b.totalCandidateVotes - a.totalCandidateVotes);
    }
    return list;
  }, [activeTab, closeRaceCities, cities, regionFilter, searchQuery, sortBy]);

  const selectedCity = selectedCityCode ? citiesMap.get(selectedCityCode) || null : null;

  return (
    <div>
      <TopBar
        connected={connected}
        latencyMs={latencyMs}
        electionTitle={electionTitle}
        summary={summary}
        telemetry={telemetry}
        events={events}
        activeTab={selectedCity ? '' : activeTab}
        onSelectTab={handleSelectTab}
        onResetHome={() => {
          setSelectedCityCode(null);
          setActiveTab('overview');
          pushUrl(null, 'overview');
        }}
        onForceSync={handleForceSync}
        syncing={syncing}
        closeRaceCount={closeRaceCities.length}
        winnersCount={winnersCount}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
      />

      {breakingToast && (
        <div
          className={`alert-toast ${breakingToast.eventType === 'LEAD_CHANGE' ? 'lead-change' : ''}`}
          role="status"
          aria-live="assertive"
        >
          <div>
            <div style={{ fontSize: 11.5, fontWeight: 700, opacity: 0.85, marginBottom: 3 }}>
              {breakingToast.eventType === 'LEAD_CHANGE' ? '即時翻盤快訊' : '開票完成通知'}
            </div>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>{breakingToast.message}</div>
          </div>
          <button
            type="button"
            className="alert-toast-close"
            aria-label="關閉快訊"
            onClick={() => setBreakingToast(null)}
          >
            ×
          </button>
        </div>
      )}

      <main className="page-container">
        {selectedCity ? (
          <CityDetail
            city={selectedCity}
            allCities={cities}
            districts={districtsByCity[selectedCity.code] || []}
            pinned={pinnedSet.has(selectedCity.code)}
            onTogglePin={handleTogglePin}
            onDistrictsLoaded={handleDistrictsLoaded}
            onBack={handleBackOverview}
            onSelectCity={handleSelectCity}
          />
        ) : activeTab === 'winners' ? (
          <WinnersPanel cities={cities} summary={summary} onSelectCity={handleSelectCity} />
        ) : activeTab === 'council' ? (
          <CouncilPanel
            allCities={cities}
            initialCityCode={councilCityCode}
            onCityCodeChange={(code) => {
              setCouncilCityCode(code);
              pushUrl(null, 'council', code);
            }}
          />
        ) : activeTab === 'referendum' ? (
          <ReferendumPanel referendum={referendum} />
        ) : activeTab === 'audit' ? (
          <AuditPanel
            telemetry={telemetry}
            cities={cities}
            events={events}
            onSelectCity={handleSelectCity}
            onForceSync={handleForceSync}
            syncing={syncing}
          />
        ) : activeTab === 'map' ? (
          <>
            <PartySummaryBar summary={summary} />
            <TaiwanMap
              citiesMap={citiesMap}
              selectedCityCode={selectedCityCode}
              onSelectCity={handleSelectCity}
            />
          </>
        ) : (
          <>
            {activeTab === 'overview' && (
              <section className="ghibli-hero-banner" aria-label="吉卜力台灣開票之夜主視覺">
                <div className="ghibli-hero-overlay">
                  <div className="ghibli-hero-copy">
                    <span className="ghibli-hero-kicker">115 年九合一地方公職人員選舉 · 即時開票手札</span>
                    <h2 className="ghibli-hero-headline">夕陽雲海下的台灣即時開票戰情室</h2>
                  </div>
                  <div className="ghibli-hero-badges mono">
                    <span>已開 {summary?.reportedStations?.toLocaleString('zh-TW') ?? '—'} 所</span>
                    <span>進度 {summary ? `${summary.progressPct.toFixed(1)}%` : '—'}</span>
                    <span>中選會 {summary?.latestCecUpdatedAt || '同步中'}</span>
                  </div>
                </div>
              </section>
            )}

            <PartySummaryBar summary={summary} />

            {activeTab === 'overview' && pinnedCities.length > 0 && (
              <section className="pinned-section" aria-label="已釘選關注縣市">
                <div className="pinned-header">
                  <h2 className="section-heading">★ 我關注的縣市（{pinnedCities.length}）</h2>
                  <button
                    type="button"
                    className="filter-pill"
                    onClick={() => setPinnedCodes([])}
                  >
                    清除釘選
                  </button>
                </div>
                <div className="cities-grid">
                  {pinnedCities.map((city) => (
                    <CityCard
                      key={`pin-${city.code}`}
                      city={city}
                      flashing={recentUpdatedCodes.has(city.code)}
                      pinned
                      onTogglePin={handleTogglePin}
                      onSelect={handleSelectCity}
                    />
                  ))}
                </div>
              </section>
            )}

            <div className="overview-grid">
              <div className="desktop-map-col">
                <TaiwanMap
                  citiesMap={citiesMap}
                  selectedCityCode={selectedCityCode}
                  onSelectCity={handleSelectCity}
                />
              </div>

              <div>
                <div className="controls-bar">
                  {activeTab === 'overview' ? (
                    <div className="filter-pills" role="group" aria-label="地區篩選">
                      {REGIONS.map((r) => (
                        <button
                          key={r.key}
                          type="button"
                          id={`region-${r.key}`}
                          className={`filter-pill ${regionFilter === r.key ? 'active' : ''}`}
                          onClick={() => setRegionFilter(r.key)}
                        >
                          {r.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div>
                      <strong style={{ fontSize: 14 }}>激戰焦點縣市（領先差距 &lt; 8%）</strong>
                      <span style={{ fontSize: 12, color: 'var(--text-muted)', marginLeft: 8 }}>
                        依得票率差距由小至大即時排序
                      </span>
                    </div>
                  )}

                  <div className="controls-right">
                    <input
                      type="search"
                      id="city-search-input"
                      className="search-input"
                      placeholder="搜尋縣市、候選人或政黨…"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    {activeTab === 'overview' && (
                      <select
                        id="city-sort-select"
                        className="sort-select"
                        value={sortBy}
                        onChange={(e) => setSortBy(e.target.value)}
                      >
                        <option value="default">預設順序（六都優先）</option>
                        <option value="closest">激戰優先（差距最小）</option>
                        <option value="progress_desc">開票進度由高至低</option>
                        <option value="votes_desc">總有效票數由高至低</option>
                      </select>
                    )}
                  </div>
                </div>

                {cities.length === 0 ? (
                  <div className="panel-card empty-state">
                    正在向中央選舉委員會伺服器同步全台 22 縣市最新官方開票資料…
                  </div>
                ) : displayedCities.length === 0 ? (
                  <div className="panel-card empty-state">
                    查無符合條件的縣市或候選人，請調整篩選條件。
                  </div>
                ) : (
                  <div className="cities-grid">
                    {displayedCities.map((city) => (
                      <CityCard
                        key={city.code}
                        city={city}
                        flashing={recentUpdatedCodes.has(city.code)}
                        pinned={pinnedSet.has(city.code)}
                        onTogglePin={handleTogglePin}
                        onSelect={handleSelectCity}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </main>

      <footer className="site-footer">
        <div>
          資料來源：
          <a href="https://vote.cec.gov.tw/2026-local/zh-TW/indexM.html" target="_blank" rel="noreferrer">
            中央選舉委員會 115年地方公職人員選舉與全國公投計票資訊網站
          </a>
          （開票結果以中央選舉委員會正式公告為準）
        </div>
        <div className="mono">
          最後推播：{fmtTimeOnly(lastPushAt)} · SQLite WAL · 自適應 ETag + WebSocket 即時連線
        </div>
      </footer>
    </div>
  );
}

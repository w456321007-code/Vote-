import React, { useCallback, useMemo, useState } from 'react';
import { useElectionSocket } from './hooks/useElectionSocket';
import { REGIONS, fmtTimeOnly } from './utils/format';
import TopBar from './components/TopBar';
import PartySummaryBar from './components/PartySummaryBar';
import TaiwanMap from './components/TaiwanMap';
import CityCard from './components/CityCard';
import CityDetail from './components/CityDetail';
import AuditPanel from './components/AuditPanel';

export default function App() {
  const [activeTab, setActiveTab] = useState('overview'); // overview | battleground | audit
  const [selectedCityCode, setSelectedCityCode] = useState(null);
  const [regionFilter, setRegionFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('default'); // default | closest | progress_desc | votes_desc
  const [syncing, setSyncing] = useState(false);

  const {
    connected,
    latencyMs,
    electionTitle,
    summary,
    cities,
    citiesMap,
    events,
    telemetry,
    recentUpdatedCodes,
    districtsByCity,
    setDistrictsByCity,
    lastPushAt,
    forceSync,
  } = useElectionSocket(selectedCityCode);

  const handleSelectCity = useCallback((code) => {
    setSelectedCityCode(code);
    window.scrollTo({ top: 0, behavior: 'smooth' });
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

  const handleSelectTab = useCallback((tab) => {
    setSelectedCityCode(null);
    setActiveTab(tab);
  }, []);

  const closeRaceCities = useMemo(
    () =>
      cities
        .filter((c) => c.totalCandidateVotes > 0 && c.leadMarginPct < 8)
        .sort((a, b) => a.leadMarginPct - b.leadMarginPct),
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
        }}
        onForceSync={handleForceSync}
        syncing={syncing}
        closeRaceCount={closeRaceCities.length}
      />

      <main className="page-container">
        {selectedCity ? (
          <CityDetail
            city={selectedCity}
            allCities={cities}
            districts={districtsByCity[selectedCity.code] || []}
            onDistrictsLoaded={handleDistrictsLoaded}
            onBack={() => setSelectedCityCode(null)}
            onSelectCity={handleSelectCity}
          />
        ) : activeTab === 'audit' ? (
          <AuditPanel
            telemetry={telemetry}
            cities={cities}
            events={events}
            onSelectCity={handleSelectCity}
            onForceSync={handleForceSync}
            syncing={syncing}
          />
        ) : (
          <>
            <PartySummaryBar summary={summary} />

            <div className="overview-grid">
              <TaiwanMap
                citiesMap={citiesMap}
                selectedCityCode={selectedCityCode}
                onSelectCity={handleSelectCity}
              />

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
                      <span style={{ fontSize: 12, color: '#64748b', marginLeft: 8 }}>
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
            中央選舉委員會 115年地方公職人員選舉計票資訊查詢網站
          </a>
          （開票結果以中央選舉委員會正式公告為準）
        </div>
        <div className="mono">
          最後推播：{fmtTimeOnly(lastPushAt)} · SQLite WAL 本機持久化 · WebSocket 即時連線
        </div>
      </footer>
    </div>
  );
}

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { fmtNum, fmtPct, getPartyStyle } from '../utils/format';

export default function CouncilPanel({ allCities, initialCityCode = '63000', onCityCodeChange }) {
  const [cityCode, setCityCode] = useState(initialCityCode || '63000');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedY, setSelectedY] = useState('all'); // 'all' | '01' | ...
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyEdgeOrTop, setOnlyEdgeOrTop] = useState(false);

  const loadCouncil = useCallback(
    async (code, force = false) => {
      if (force) setRefreshing(true);
      else setLoading((prev) => (data?.cityCode === code ? prev : true));

      try {
        const res = await fetch(`/api/council/${code}${force ? '?force=1' : ''}`);
        if (res.ok) {
          const json = await res.json();
          setData(json);
        }
      } catch {
        // keep cached data
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [data?.cityCode]
  );

  useEffect(() => {
    setSelectedY('all');
    loadCouncil(cityCode, false);
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        loadCouncil(cityCode, false);
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [cityCode, loadCouncil]);

  function handleSwitchCity(nextCode) {
    setCityCode(nextCode);
    if (onCityCodeChange) onCityCodeChange(nextCode);
  }

  const constituencies = data?.constituencies || [];

  const displayedConstituencies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return constituencies
      .filter((item) => selectedY === 'all' || item.y === selectedY)
      .map((item) => {
        if (!q) return item;
        const matched = item.candidates.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.party.toLowerCase().includes(q) ||
            item.name.toLowerCase().includes(q)
        );
        return matched.length > 0 ? { ...item, candidates: matched, isFiltered: true } : null;
      })
      .filter(Boolean);
  }, [constituencies, selectedY, searchQuery]);

  const sixCities = allCities.filter((c) => c.isSix);
  const otherCities = allCities.filter((c) => !c.isSix);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* City Selector & Overview */}
      <section className="detail-hero">
        <div className="detail-hero-head">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 className="detail-city-title">
                {data?.cityName || '載入中'} {data?.kind || '議員'}即時選情
              </h2>
              <span className="verify-pill VERIFIED">中選會 T1 官方直連</span>
            </div>
            <p style={{ margin: '5px 0 0', fontSize: 12.5, color: 'var(--text-muted)' }}>
              複數選區即時開票，自動標示各選區「<strong>應選席次當選門檻線</strong>」與吊車尾／落選頭票差（每 15 秒自動同步）。
            </p>
          </div>
          <div className="city-switcher">
            <select
              id="council-city-select"
              className="sort-select"
              aria-label="選擇縣市議會"
              value={cityCode}
              onChange={(e) => handleSwitchCity(e.target.value)}
            >
              <optgroup label="六都直轄市議會">
                {sixCities.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}議會
                  </option>
                ))}
              </optgroup>
              <optgroup label="其他 16 縣市議會">
                {otherCities.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}議會
                  </option>
                ))}
              </optgroup>
            </select>
            <button
              type="button"
              id="council-refresh-btn"
              className="back-btn"
              disabled={refreshing}
              onClick={() => loadCouncil(cityCode, true)}
            >
              {refreshing ? '更新中…' : '立即更新'}
            </button>
          </div>
        </div>

        {/* Quick Six-City Pills */}
        <div className="filter-pills" style={{ marginBottom: 14 }}>
          {sixCities.map((c) => (
            <button
              key={c.code}
              type="button"
              className={`filter-pill ${cityCode === c.code ? 'active' : ''}`}
              onClick={() => handleSwitchCity(c.code)}
            >
              {c.name}
            </button>
          ))}
        </div>

        {/* City Council Seat Summary Bar */}
        {data && data.totalSeats > 0 && (
          <>
            <div className="party-strip-top">
              <h3 className="section-heading">
                {data.cityName}議會 應選 {data.totalSeats} 席 · 目前進榜政黨席次分布
              </h3>
              <span className="section-meta mono">
                {data.constituencyCount} 個選區 · {data.totalCandidates} 位候選人 · 進度{' '}
                {fmtPct(data.progressPct, 1)} · 中選會 {data.cecUpdatedAt || '—'}
              </span>
            </div>

            <div className="party-bar-visual">
              {(data.partySeats || []).map((p) => {
                const st = getPartyStyle(p.party);
                return (
                  <div
                    key={p.party}
                    className="party-bar-seg"
                    style={{ width: `${(p.seats / data.totalSeats) * 100}%`, background: st.color }}
                    title={`${p.party}：目前進榜 ${p.seats} 席（確認當選 ${p.confirmed} 席）`}
                  />
                );
              })}
            </div>

            <div className="party-cards-row">
              {(data.partySeats || []).map((p) => {
                const st = getPartyStyle(p.party);
                return (
                  <div key={p.party} className="party-stat-item">
                    <div className="party-stat-left">
                      <span className="party-swatch" style={{ backgroundColor: st.color }} />
                      <div>
                        <div className="party-stat-name">{p.party}</div>
                        <div className="party-stat-sub">確認當選 {p.confirmed} 席</div>
                      </div>
                    </div>
                    <div className="party-stat-count mono" style={{ color: st.color }}>
                      {p.seats}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Constituency Filter & Search Bar */}
      <div className="controls-bar">
        <div className="filter-pills">
          <button
            type="button"
            className={`filter-pill ${selectedY === 'all' ? 'active' : ''}`}
            onClick={() => setSelectedY('all')}
          >
            全部選區 ({constituencies.length})
          </button>
          {constituencies.map((item) => (
            <button
              key={item.y}
              type="button"
              className={`filter-pill ${selectedY === item.y ? 'active' : ''}`}
              onClick={() => setSelectedY(item.y)}
            >
              {item.name.replace(/選舉區/, '選區')}
            </button>
          ))}
        </div>

        <div className="controls-right">
          <input
            type="search"
            id="council-search-input"
            className="search-input"
            placeholder="搜尋議員姓名或政黨…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <button
            type="button"
            className={`filter-pill ${onlyEdgeOrTop ? 'active' : ''}`}
            onClick={() => setOnlyEdgeOrTop((v) => !v)}
            title="僅顯示當選名單內＋前兩名落選頭"
          >
            {onlyEdgeOrTop ? '顯示全部候選人' : '聚焦當選線'}
          </button>
        </div>
      </div>

      {/* Constituencies List */}
      {loading && constituencies.length === 0 ? (
        <section className="panel-card empty-state">
          正在向中選會併發載入該縣市各議員選區即時票數…
        </section>
      ) : displayedConstituencies.length === 0 ? (
        <section className="panel-card empty-state">
          {searchQuery
            ? `在該縣市查無符合「${searchQuery}」的議員候選人`
            : '正在等待中選會回傳該縣市議員選區開票資料，請稍候或按「立即更新」。'}
        </section>
      ) : (
        displayedConstituencies.map((item) => {
          const visibleCandidates =
            onlyEdgeOrTop && !item.isFiltered
              ? item.candidates.slice(0, item.seats + 2)
              : item.candidates;

          return (
            <section key={item.y} className="panel-card">
              <div className="panel-head">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h3 className="section-heading">{item.name}</h3>
                    <span className="tag-six">應選 {item.seats} 席</span>
                    {item.isComplete && <span className="tag-elected">◎ 開票完成</span>}
                    {item.cutoffMargin !== null && item.totalCandidateVotes > 0 && (
                      <span className="tag-likely mono">
                        吊車尾領先落選頭 +{fmtNum(item.cutoffMargin)} 票
                      </span>
                    )}
                  </div>
                  <span className="section-meta mono">
                    已開 {item.reportedStations}/{item.totalStations} 所 ({fmtPct(item.progressPct, 1)}) · 總有效票{' '}
                    {fmtNum(item.totalCandidateVotes)} · 中選會 {item.cecUpdatedAt || '—'}
                  </span>
                </div>
              </div>

              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>排名</th>
                      <th>號次</th>
                      <th>候選人</th>
                      <th>政黨</th>
                      <th>當選狀態</th>
                      <th className="num">得票數</th>
                      <th className="num">得票率</th>
                      <th className="num">距當選門檻</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleCandidates.map((c, idx) => {
                      const st = getPartyStyle(c.party);
                      const diffToCutoff =
                        item.cutoffVotes > 0 ? c.votes - item.cutoffVotes : 0;
                      const showCutoffDivider =
                        !item.isFiltered &&
                        idx > 0 &&
                        visibleCandidates[idx - 1].rank === item.seats &&
                        c.rank === item.seats + 1;

                      return (
                        <React.Fragment key={c.no}>
                          {showCutoffDivider && (
                            <tr className="cutoff-divider-row">
                              <td colSpan={8}>
                                <span>
                                  ── 以上為應選 {item.seats} 席當選名單（第 {item.seats} 名門檻{' '}
                                  {fmtNum(item.cutoffVotes)} 票 · 領先落選頭{' '}
                                  {fmtNum(item.cutoffMargin ?? 0)} 票）──
                                </span>
                              </td>
                            </tr>
                          )}
                          <tr className={c.inSeats ? 'council-in-seat-row' : ''}>
                            <td className="mono" style={{ fontWeight: 700 }}>
                              #{c.rank}
                            </td>
                            <td>
                              <span className="cand-no mono">{c.no}</span>
                            </td>
                            <td>
                              <strong>{c.name}</strong>
                            </td>
                            <td>
                              <span
                                className="party-badge"
                                style={{
                                  backgroundColor: st.bg,
                                  color: st.color,
                                  borderColor: st.border,
                                }}
                              >
                                {c.party}
                              </span>
                            </td>
                            <td>
                              {c.confirmedElected ? (
                                <span className="tag-elected">◎ 確認當選</span>
                              ) : c.inSeats ? (
                                <span className="tag-projected">安全名單內</span>
                              ) : c.rank === item.seats + 1 && c.votes > 0 ? (
                                <span className="tag-close-race">落選頭</span>
                              ) : (
                                <span className="tag-counting">追趕中</span>
                              )}
                            </td>
                            <td className="num mono">
                              <strong>{fmtNum(c.votes)}</strong>
                              {c.deltaVotes > 0 && (
                                <span className="cand-delta" style={{ marginLeft: 5 }}>
                                  +{fmtNum(c.deltaVotes)}
                                </span>
                              )}
                            </td>
                            <td className="num mono">{fmtPct(c.votePct, 2)}</td>
                            <td
                              className="num mono"
                              style={{
                                color: c.inSeats ? 'var(--status-verified)' : 'var(--status-warn)',
                                fontWeight: 600,
                              }}
                            >
                              {item.cutoffVotes === 0
                                ? '—'
                                : c.rank === item.seats
                                  ? '門檻線'
                                  : diffToCutoff >= 0
                                    ? `+${fmtNum(diffToCutoff)}`
                                    : fmtNum(diffToCutoff)}
                            </td>
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}

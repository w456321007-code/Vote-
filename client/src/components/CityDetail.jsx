import React, { useEffect, useState } from 'react';
import { fmtNum, fmtPct, getPartyStyle } from '../utils/format';
import { isStaticMode } from '../utils/apiBase';
import TrendChart from './TrendChart';
import DistrictTable from './DistrictTable';

export default function CityDetail({
  city,
  allCities,
  districts,
  pinned,
  onTogglePin,
  onDistrictsLoaded,
  onBack,
  onSelectCity,
}) {
  const [history, setHistory] = useState([]);
  const [loadingDistricts, setLoadingDistricts] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!city?.code) return;
    let alive = true;
    setLoadingDistricts(true);

    const url = isStaticMode()
      ? `./data/detail/${city.code}.json?t=${Date.now()}`
      : `/api/city/${city.code}/detail`;

    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!alive || !data) return;
        setHistory(data.history || []);
        if (Array.isArray(data.districts) && data.districts.length > 0) {
          onDistrictsLoaded(city.code, data.districts);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoadingDistricts(false);
      });

    return () => {
      alive = false;
    };
  }, [city?.code, city?.checksum, onDistrictsLoaded]);

  if (!city) return null;

  async function handleShare() {
    const shareUrl = `${window.location.origin}${window.location.pathname}?city=${city.code}`;
    const leader = city.candidates?.[0];
    const shareText = leader
      ? `${city.name}${city.kind}即時開票（${fmtPct(city.progressPct, 1)}）：${leader.name} ${fmtNum(leader.votes)} 票領先`
      : `${city.name}${city.kind}即時開票戰況`;

    if (navigator.share) {
      try {
        await navigator.share({ title: `${city.name}即時開票`, text: shareText, url: shareUrl });
        return;
      } catch {
        // user cancelled or unsupported -> fall back to clipboard
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('請複製此縣市專屬即時連結：', shareUrl);
    }
  }

  const leader = city.candidates[0];
  const verifyStatus = city.verification?.status || 'VERIFIED';
  const verifyLabel =
    verifyStatus === 'VERIFIED'
      ? '雙表數學勾稽通過 (TC = SC)'
      : verifyStatus === 'SYNCING'
        ? '中選會分檔同步中（TC/SC 差 1 分鐘）'
        : '請留意校驗警示';

  return (
    <div>
      <div className="detail-topbar">
        <button type="button" id="back-to-overview-btn" className="back-btn" onClick={onBack}>
          ← 返回總覽
        </button>

        <div className="city-switcher">
          <button
            type="button"
            id="detail-pin-btn"
            className="back-btn"
            onClick={() => onTogglePin(city.code)}
          >
            {pinned ? '★ 已釘選關注' : '☆ 釘選關注'}
          </button>
          <button type="button" id="share-city-btn" className="back-btn" onClick={handleShare}>
            {copied ? '已複製連結 ✓' : '分享此縣市連結'}
          </button>
          <select
            id="quick-city-select"
            className="sort-select"
            aria-label="快速切換縣市"
            value={city.code}
            onChange={(e) => onSelectCity(e.target.value)}
          >
            {allCities.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}（{fmtPct(c.progressPct, 0)}）
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Hero Summary */}
      <section className="detail-hero">
        {city.electionCall && leader && leader.votes > 0 && (
          <div className={`winner-callout ${city.electionCall.status}`}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span
                  className={
                    city.electionCall.status === 'ELECTED'
                      ? 'tag-elected'
                      : city.electionCall.status === 'PROJECTED'
                        ? 'tag-projected'
                        : city.electionCall.status === 'LIKELY'
                          ? 'tag-likely'
                          : 'tag-counting'
                  }
                >
                  {city.electionCall.status === 'ELECTED'
                    ? `◎ ${city.electionCall.label}`
                    : city.electionCall.status === 'PROJECTED'
                      ? `✓ ${city.electionCall.label}`
                      : city.electionCall.label}
                </span>
                <strong style={{ fontSize: 15 }}>
                  {city.electionCall.status === 'ELECTED' || city.electionCall.status === 'PROJECTED'
                    ? `${leader.no}號 ${leader.name}（${leader.party}）`
                    : `目前由 ${leader.no}號 ${leader.name}（${leader.party}）領先`}
                </strong>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                {city.electionCall.reason}（正式當選結果以中央選舉委員會公告為準）
              </div>
            </div>
            {city.electionCall.remainingStations > 0 && (
              <div className="mono" style={{ fontSize: 12, textAlign: 'right', color: 'var(--text-secondary)' }}>
                <div>未開所數：{fmtNum(city.electionCall.remainingStations)} 所</div>
                <div>估計剩餘有效票：約 {fmtNum(city.electionCall.estRemainingVotes)} 票</div>
              </div>
            )}
          </div>
        )}

        <div className="detail-hero-head">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <h2 className="detail-city-title">
                {city.name} {city.kind}選舉
              </h2>
              {city.isSix && <span className="tag-six">六都直轄市</span>}
              {city.isComplete && <span className="tag-done">100% 開票完成</span>}
              <span className={`verify-pill ${verifyStatus}`}>{verifyLabel}</span>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--text-muted)' }}>
              中選會更新時間：<strong className="mono">{city.cecUpdatedAt || '—'}</strong> · 資料指紋 SHA-256：
              <code className="mono">{city.checksum}</code>
            </p>
          </div>
          {leader && leader.votes > 0 && (
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                {city.electionCall?.status === 'ELECTED'
                  ? '確認當選人'
                  : city.electionCall?.status === 'PROJECTED'
                    ? '推估當選人'
                    : '目前領先'}
              </div>
              <div style={{ fontSize: 20, fontWeight: 800, color: getPartyStyle(leader.party).color }}>
                {leader.no}號 {leader.name}（{leader.party}）
              </div>
              <div className="mono" style={{ fontSize: 13, fontWeight: 600 }}>
                差距 +{fmtNum(city.leadMarginVotes)} 票（{fmtPct(city.leadMarginPct, 2)}）
              </div>
            </div>
          )}
        </div>

        <div className="detail-kpi-grid">
          <div className="kpi-box">
            <div className="kpi-label">已開出投開票所</div>
            <div className="kpi-value mono">
              {fmtNum(city.reportedStations)} / {fmtNum(city.totalStations)}
            </div>
            <div className="kpi-sub mono">進度 {fmtPct(city.progressPct, 2)}</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">候選人總得票 (TC)</div>
            <div className="kpi-value mono">{fmtNum(city.totalCandidateVotes)}</div>
            <div className="kpi-sub">
              {city.outline ? `SC 有效票：${fmtNum(city.outline.validVotes)}` : '等待選舉概況'}
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">已開出投票率 (SC)</div>
            <div className="kpi-value mono">
              {city.outline ? fmtPct(city.outline.turnoutPct, 2) : '—'}
            </div>
            <div className="kpi-sub">
              {city.outline ? `投票數 ${fmtNum(city.outline.totalBallots)}` : '—'}
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">無效票數 (SC)</div>
            <div className="kpi-value mono">
              {city.outline ? fmtNum(city.outline.invalidVotes) : '—'}
            </div>
            <div className="kpi-sub">
              {city.outline && city.outline.totalBallots > 0
                ? `佔總投票 ${fmtPct((city.outline.invalidVotes / city.outline.totalBallots) * 100, 2)}`
                : '—'}
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">已開出選舉人數</div>
            <div className="kpi-value mono">
              {city.outline ? fmtNum(city.outline.eligibleVoters) : '—'}
            </div>
            <div className="kpi-sub">已完成投票所累計</div>
          </div>
        </div>
      </section>

      {/* Candidates Table + Live Trend Chart */}
      <div className="detail-two-col">
        <section className="panel-card">
          <div className="panel-head">
            <h2 className="section-heading">全部候選人即時得票明細（共 {city.candidates.length} 人）</h2>
            <span className="section-meta">依得票數由高至低排序</span>
          </div>

          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>號次</th>
                  <th>候選人</th>
                  <th>推薦政黨</th>
                  <th className="num">得票數</th>
                  <th className="num">得票率</th>
                  <th className="num">與第一名差距</th>
                </tr>
              </thead>
              <tbody>
                {city.candidates.map((c, idx) => {
                  const st = getPartyStyle(c.party);
                  const gap = idx === 0 ? 0 : leader ? c.votes - leader.votes : 0;
                  return (
                    <tr key={c.no}>
                      <td className="mono">
                        <span className="cand-no">{c.no}</span>
                      </td>
                      <td>
                        <strong>{c.name}</strong>
                        {c.elected && (
                          <span className="tag-done" style={{ marginLeft: 6 }}>
                            當選
                          </span>
                        )}
                      </td>
                      <td>
                        <span
                          className="party-badge"
                          style={{ backgroundColor: st.bg, color: st.color, borderColor: st.border }}
                        >
                          {c.party}
                        </span>
                      </td>
                      <td className="num mono">
                        <strong>{fmtNum(c.votes)}</strong>
                        {c.deltaVotes > 0 && (
                          <span className="cand-delta" style={{ marginLeft: 6 }}>
                            +{fmtNum(c.deltaVotes)}
                          </span>
                        )}
                      </td>
                      <td className="num mono" style={{ fontWeight: 600 }}>
                        {fmtPct(c.votePct, 2)}
                      </td>
                      <td className="num mono" style={{ color: idx === 0 ? '#15803d' : '#64748b' }}>
                        {idx === 0 ? '領先' : fmtNum(gap)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="panel-card">
          <div className="panel-head">
            <h2 className="section-heading">即時開票趨勢曲線</h2>
            <span className="section-meta mono">SQLite WAL 歷史快照 ({history.length} 筆)</span>
          </div>
          <TrendChart history={history} currentCandidates={city.candidates} />
        </section>
      </div>

      {/* Live District Drill-Down Table */}
      <DistrictTable city={city} districts={districts} loading={loadingDistricts} />
    </div>
  );
}

import React from 'react';
import { fmtNum, fmtPct, getPartyStyle } from '../utils/format';

export default function CityCard({ city, flashing, pinned, onTogglePin, onSelect }) {
  const topCandidates = city.candidates.slice(0, 3);
  const call = city.electionCall || null;
  const isElected = call?.status === 'ELECTED' || city.isComplete || city.isOfficialElected;
  const isProjected = !isElected && call?.status === 'PROJECTED';
  const isClose = city.totalCandidateVotes > 0 && city.leadMarginPct < 5 && !isElected && !isProjected;
  const verifyStatus = city.verification?.status || 'VERIFIED';
  const verifyText =
    verifyStatus === 'VERIFIED' ? '已校驗' : verifyStatus === 'SYNCING' ? '同步校對' : '留意';

  return (
    <div
      role="button"
      tabIndex={0}
      id={`city-card-${city.code}`}
      className={`city-card ${flashing ? 'flashing' : ''} ${pinned ? 'pinned-card' : ''}`}
      onClick={() => onSelect(city.code)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(city.code);
        }
      }}
    >
      <div className="city-card-head">
        <div className="city-title-wrap">
          <button
            type="button"
            className={`pin-btn ${pinned ? 'pinned' : ''}`}
            title={pinned ? '取消釘選關注' : '釘選置頂關注'}
            aria-label={pinned ? `取消釘選${city.name}` : `釘選關注${city.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onTogglePin(city.code);
            }}
          >
            {pinned ? '★' : '☆'}
          </button>
          <h3 className="city-name">{city.name}</h3>
          {city.isSix && <span className="tag-six">六都</span>}
          {isElected && (
            <span className="tag-elected" title={call?.reason || '開票完成當選'}>
              ◎ 確認當選
            </span>
          )}
          {isProjected && (
            <span className="tag-projected" title={call?.reason || '數學推估當選'}>
              ✓ 推估當選
            </span>
          )}
          {isClose && <span className="tag-close-race">激戰</span>}
        </div>
        <span
          className={`verify-pill ${verifyStatus}`}
          title={`資料指紋 ${city.checksum}｜中選會 ${city.cecUpdatedAt || '—'}`}
        >
          {verifyText}
        </span>
      </div>

      <div className="cand-rows">
        {topCandidates.map((c, idx) => {
          const st = getPartyStyle(c.party);
          const isWinnerRow = idx === 0 && (isElected || isProjected);
          return (
            <div key={c.no} className="cand-row">
              <div className="cand-row-top">
                <div className="cand-ident">
                  <span className="cand-no mono">{c.no}</span>
                  <span className="cand-name">
                    {c.name}
                    {isWinnerRow ? (isElected ? ' ◎' : ' ✓') : ''}
                  </span>
                  <span
                    className="party-badge"
                    style={{ backgroundColor: st.bg, color: st.color, borderColor: st.border }}
                  >
                    {c.party}
                  </span>
                </div>
                <div className="cand-metrics">
                  {c.deltaVotes > 0 && (
                    <span className="cand-delta mono">+{fmtNum(c.deltaVotes)}</span>
                  )}
                  <span className="cand-votes mono">{fmtNum(c.votes)}</span>
                  <span className="cand-pct mono">{fmtPct(c.votePct, 2)}</span>
                </div>
              </div>
              <div className="vote-bar-track">
                <div
                  className="vote-bar-fill"
                  style={{
                    width: `${Math.min(100, c.votePct)}%`,
                    backgroundColor: idx === 0 ? st.color : `${st.color}cc`,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      <div className="city-card-foot">
        <div className="foot-row">
          <span>
            {city.totalCandidateVotes > 0 ? (
              <>
                領先差距{' '}
                <span className="margin-highlight mono">
                  +{fmtNum(city.leadMarginVotes)} ({fmtPct(city.leadMarginPct, 2)})
                </span>
              </>
            ) : (
              '等待首筆投開票所回傳'
            )}
          </span>
          <span className="mono">
            {fmtNum(city.reportedStations)}/{fmtNum(city.totalStations)} 所 ({fmtPct(city.progressPct, 1)})
          </span>
        </div>
        <div className="station-track">
          <div className="station-fill" style={{ width: `${Math.min(100, city.progressPct)}%` }} />
        </div>
      </div>
    </div>
  );
}

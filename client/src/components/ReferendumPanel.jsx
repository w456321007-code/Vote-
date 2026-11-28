import React from 'react';
import { fmtNum, fmtPct } from '../utils/format';

export default function ReferendumPanel({ referendum }) {
  if (!referendum) {
    return (
      <section className="panel-card empty-state">
        正在連線中選會第 22 案公投即時開票伺服器…
      </section>
    );
  }

  const agree = referendum.agree || 0;
  const disagree = referendum.disagree || 0;
  const threshold = referendum.passThresholdVotes || 5000959;
  const eligible = referendum.officialEligibleVoters || 20003835;
  const remainingToPass = Math.max(0, threshold - agree);
  const hasVotes = agree + disagree > 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section className="detail-hero">
        <div className="detail-hero-head">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 className="detail-city-title">{referendum.title}</h2>
              <span className={`verify-pill ${referendum.passedThreshold ? 'VERIFIED' : 'SYNCING'}`}>
                {referendum.passedThreshold
                  ? '已達法定通過門檻'
                  : hasVotes
                    ? '開票進行中'
                    : '依序開票中（先開地方選舉票，再開公投票）'}
              </span>
            </div>
            <p style={{ margin: '8px 0 0', fontSize: 15, fontWeight: 700, lineHeight: 1.5 }}>
              「{referendum.question}」
            </p>
            <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
              法定通過雙條件：① 有效同意票多於不同意票，且 ② 有效同意票達投票權人總數（
              <span className="mono">{fmtNum(eligible)}</span> 人）之 1/4（
              <strong className="mono">{fmtNum(threshold)}</strong> 票）
            </p>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>中選會更新時間</div>
            <div className="mono" style={{ fontSize: 15, fontWeight: 700 }}>
              {referendum.cecUpdatedAt || '等待首筆回傳'}
            </div>
            <a
              href={referendum.sourceUrl}
              target="_blank"
              rel="noreferrer"
              style={{ fontSize: 12, color: 'var(--accent-primary)' }}
            >
              中選會官方公投專頁 ↗
            </a>
          </div>
        </div>

        {/* Agree vs Disagree Split Bar */}
        <div className="ref-bar-container">
          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: 14 }}>
            <span style={{ color: '#16a34a', fontWeight: 800 }}>
              同意 <span className="mono">{fmtNum(agree)}</span> 票（
              <span className="mono">{fmtPct(referendum.agreePct, 2)}</span>）
            </span>
            <span style={{ color: '#dc2626', fontWeight: 800 }}>
              不同意 <span className="mono">{fmtNum(disagree)}</span> 票（
              <span className="mono">{fmtPct(referendum.disagreePct, 2)}</span>）
            </span>
          </div>
          <div className="ref-split-bar">
            <div
              style={{
                width: `${hasVotes ? referendum.agreePct : 50}%`,
                background: hasVotes ? '#16a34a' : 'var(--track-bg)',
                transition: 'width 400ms ease',
              }}
            />
            <div
              style={{
                width: `${hasVotes ? referendum.disagreePct : 50}%`,
                background: hasVotes ? '#dc2626' : 'var(--track-bg)',
                transition: 'width 400ms ease',
              }}
            />
          </div>
        </div>

        {/* Legal 25% Threshold Progress Bar */}
        <div style={{ marginTop: 18, marginBottom: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
            <span>
              <strong>法定通過門檻達成率</strong>（同意票佔全體投票權人{' '}
              <strong className="mono">{fmtPct(referendum.agreePctOfEligible, 2)}</strong> / 門檻 25.00%）
            </span>
            <span className="mono" style={{ fontWeight: 700 }}>
              {remainingToPass > 0 ? `距離門檻尚差 ${fmtNum(remainingToPass)} 票` : '已跨越 5,000,959 門檻 ✓'}
            </span>
          </div>
          <div className="ref-threshold-wrap">
            <div
              className="ref-threshold-fill"
              style={{ width: `${Math.min(100, referendum.thresholdProgressPct || 0)}%` }}
            />
            <div className="ref-threshold-marker" style={{ left: '100%' }} title="法定 25% 門檻線" />
          </div>
        </div>

        <div className="detail-kpi-grid">
          <div className="kpi-box">
            <div className="kpi-label">已送出投開票所</div>
            <div className="kpi-value mono">
              {fmtNum(referendum.reportedStations)} / {fmtNum(referendum.totalStations)}
            </div>
            <div className="kpi-sub mono">進度 {fmtPct(referendum.progressPct, 2)}</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">有效票數</div>
            <div className="kpi-value mono">{fmtNum(referendum.validVotes)}</div>
            <div className="kpi-sub">同意 + 不同意</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">無效票數</div>
            <div className="kpi-value mono">{fmtNum(referendum.invalidVotes)}</div>
            <div className="kpi-sub">
              總投票數 <span className="mono">{fmtNum(referendum.totalBallots)}</span>
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">公投投票率</div>
            <div className="kpi-value mono">{fmtPct(referendum.turnoutPct, 2)}</div>
            <div className="kpi-sub">已開投票所累計</div>
          </div>
        </div>
      </section>

      {Array.isArray(referendum.byCity) && referendum.byCity.length > 0 && (
        <section className="panel-card">
          <div className="panel-head">
            <h3 className="section-heading">各縣市公投第 22 案即時票數明細</h3>
            <span className="section-meta">中選會官方同步</span>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>縣市</th>
                  <th className="num">同意票</th>
                  <th className="num">同意率</th>
                  <th className="num">不同意票</th>
                  <th className="num">不同意率</th>
                  <th className="num">投票率</th>
                </tr>
              </thead>
              <tbody>
                {referendum.byCity.map((row) => (
                  <tr key={row.areaName}>
                    <td>
                      <strong>{row.areaName}</strong>
                    </td>
                    <td className="num mono" style={{ color: '#16a34a', fontWeight: 700 }}>
                      {fmtNum(row.agree)}
                    </td>
                    <td className="num mono">{fmtPct(row.agreePct, 2)}</td>
                    <td className="num mono" style={{ color: '#dc2626', fontWeight: 700 }}>
                      {fmtNum(row.disagree)}
                    </td>
                    <td className="num mono">{fmtPct(row.disagreePct, 2)}</td>
                    <td className="num mono">{fmtPct(row.turnoutPct, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

import React from 'react';
import { fmtNum, getPartyStyle } from '../utils/format';

export default function TrendChart({ history, currentCandidates }) {
  const top3 = (currentCandidates || []).slice(0, 3);

  if (!history || history.length < 2) {
    return (
      <div className="empty-state" style={{ padding: '26px 12px' }}>
        正在累積 SQLite WAL 歷史開票軌跡（目前 {history?.length || 0} 筆快照）…
        <br />
        <span style={{ fontSize: 12 }}>中選會每次更新開票所數時，將自動繪製即時得票成長曲線。</span>
      </div>
    );
  }

  const width = 560;
  const height = 220;
  const pad = { top: 18, right: 16, bottom: 32, left: 64 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const series = top3.map((cand) => {
    const pts = history.map((h, i) => {
      const found = (h.candidates || []).find((x) => x.no === cand.no);
      return {
        idx: i,
        stations: h.reportedStations,
        time: h.cecUpdatedAt || '',
        votes: found ? found.votes : 0,
      };
    });
    return {
      no: cand.no,
      name: cand.name,
      party: cand.party,
      color: getPartyStyle(cand.party).color,
      pts,
    };
  });

  const maxVotes = Math.max(
    10,
    ...series.flatMap((s) => s.pts.map((p) => p.votes))
  );
  const minVotes = Math.min(
    ...series.flatMap((s) => s.pts.map((p) => p.votes))
  );
  const yFloor = minVotes > maxVotes * 0.4 ? Math.floor(minVotes * 0.92) : 0;
  const ySpan = Math.max(1, maxVotes - yFloor);

  const xOf = (idx) =>
    pad.left + (history.length === 1 ? plotW : (idx / (history.length - 1)) * plotW);
  const yOf = (v) => pad.top + plotH - ((v - yFloor) / ySpan) * plotH;

  const yTicks = [0, 0.33, 0.66, 1].map((t) => Math.round(yFloor + ySpan * t));
  const firstPoint = history[0];
  const lastPoint = history[history.length - 1];

  return (
    <div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginBottom: 10, fontSize: 12.5 }}>
        {series.map((s) => (
          <span key={s.no} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span style={{ width: 12, height: 3, borderRadius: 2, background: s.color }} />
            <strong>{s.name}</strong>
            <span className="mono" style={{ color: '#64748b' }}>
              {fmtNum(s.pts[s.pts.length - 1]?.votes)}
            </span>
          </span>
        ))}
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', height: 'auto', display: 'block' }}>
        {yTicks.map((tick) => {
          const y = yOf(tick);
          return (
            <g key={tick}>
              <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="#e2e8f0" strokeWidth="1" />
              <text
                x={pad.left - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="10.5"
                fill="#64748b"
                className="mono"
              >
                {tick >= 10000 ? `${(tick / 10000).toFixed(1)}萬` : fmtNum(tick)}
              </text>
            </g>
          );
        })}

        {series.map((s) => {
          const pathD = s.pts
            .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(i).toFixed(1)},${yOf(p.votes).toFixed(1)}`)
            .join(' ');
          const last = s.pts[s.pts.length - 1];
          return (
            <g key={s.no}>
              <path d={pathD} fill="none" stroke={s.color} strokeWidth="2.5" strokeLinejoin="round" />
              {last && (
                <circle
                  cx={xOf(s.pts.length - 1)}
                  cy={yOf(last.votes)}
                  r="4"
                  fill={s.color}
                  stroke="#ffffff"
                  strokeWidth="1.5"
                />
              )}
            </g>
          );
        })}

        <text x={pad.left} y={height - 8} fontSize="10.5" fill="#64748b" className="mono">
          {firstPoint.cecUpdatedAt || '起點'} ({firstPoint.reportedStations}所)
        </text>
        <text x={width - pad.right} y={height - 8} textAnchor="end" fontSize="10.5" fill="#64748b" className="mono">
          {lastPoint.cecUpdatedAt || '最新'} ({lastPoint.reportedStations}所)
        </text>
      </svg>
    </div>
  );
}

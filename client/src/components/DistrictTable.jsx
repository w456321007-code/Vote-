import React, { useMemo, useState } from 'react';
import { fmtNum, fmtPct, getPartyStyle } from '../utils/format';

export default function DistrictTable({ city, districts, loading }) {
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState('code'); // code | progress | votes | margin | turnout
  const [sortDir, setSortDir] = useState('asc');

  const topTwoMeta = (city?.candidates || []).slice(0, 2);

  function toggleSort(key) {
    if (sortBy === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(key);
      setSortDir(key === 'code' ? 'asc' : 'desc');
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (districts || []).filter((d) => !q || d.name.toLowerCase().includes(q));
    return [...list].sort((a, b) => {
      let diff = 0;
      if (sortBy === 'code') diff = a.code.localeCompare(b.code);
      else if (sortBy === 'progress') diff = a.progressPct - b.progressPct;
      else if (sortBy === 'votes') diff = a.totalCandidateVotes - b.totalCandidateVotes;
      else if (sortBy === 'margin') diff = a.leadMarginPct - b.leadMarginPct;
      else if (sortBy === 'turnout')
        diff = (a.outline?.turnoutPct || 0) - (b.outline?.turnoutPct || 0);
      return sortDir === 'asc' ? diff : -diff;
    });
  }, [districts, query, sortBy, sortDir]);

  const sortIndicator = (key) => (sortBy === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : '');

  return (
    <section className="panel-card" aria-label="各行政區即時開票明細">
      <div className="panel-head">
        <div>
          <h2 className="section-heading">
            {city.name} 各行政區即時開票明細（共 {city.districtCount} 區）
          </h2>
          <span className="section-meta">
            直連中選會行政區分頁即時更新，支援依差距、投票率或開票進度排序
          </span>
        </div>
        <input
          type="search"
          id="district-search-input"
          className="search-input"
          placeholder="搜尋行政區（如：大安區）"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {loading && (!districts || districts.length === 0) ? (
        <div className="empty-state">正在向中選會併發載入 {city.districtCount} 個行政區即時票數…</div>
      ) : filtered.length === 0 ? (
        <div className="empty-state">查無符合「{query}」的行政區資料</div>
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th className="sortable" onClick={() => toggleSort('code')}>
                  行政區{sortIndicator('code')}
                </th>
                <th>領先候選人</th>
                <th>主要得票分布</th>
                {topTwoMeta.map((c) => (
                  <th key={c.no} className="num">
                    {c.name}（{c.party}）
                  </th>
                ))}
                <th className="num sortable" onClick={() => toggleSort('margin')}>
                  領先差距{sortIndicator('margin')}
                </th>
                <th className="num sortable" onClick={() => toggleSort('progress')}>
                  開票進度{sortIndicator('progress')}
                </th>
                <th className="num sortable" onClick={() => toggleSort('turnout')}>
                  投票率{sortIndicator('turnout')}
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((d) => {
                const leader = d.candidates?.[0];
                const leaderStyle = leader ? getPartyStyle(leader.party) : getPartyStyle('無黨籍');
                const candByNo = new Map((d.candidates || []).map((c) => [c.no, c]));
                return (
                  <tr key={d.code}>
                    <td>
                      <strong>{d.name}</strong>
                    </td>
                    <td>
                      {leader && leader.votes > 0 ? (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span
                            className="party-badge"
                            style={{
                              backgroundColor: leaderStyle.bg,
                              color: leaderStyle.color,
                              borderColor: leaderStyle.border,
                            }}
                          >
                            {leader.party}
                          </span>
                          <strong>{leader.name}</strong>
                        </span>
                      ) : (
                        <span style={{ color: '#94a3b8' }}>尚未開出</span>
                      )}
                    </td>
                    <td>
                      <div className="split-bar">
                        {(d.candidates || []).slice(0, 3).map((c) => (
                          <div
                            key={c.no}
                            style={{
                              width: `${Math.max(0, c.votePct)}%`,
                              backgroundColor: getPartyStyle(c.party).color,
                            }}
                            title={`${c.name}：${fmtNum(c.votes)} 票 (${fmtPct(c.votePct)})`}
                          />
                        ))}
                      </div>
                    </td>
                    {topTwoMeta.map((metaC) => {
                      const c = candByNo.get(metaC.no);
                      return (
                        <td key={metaC.no} className="num mono">
                          {c ? (
                            <>
                              <strong>{fmtNum(c.votes)}</strong>
                              <span style={{ color: '#64748b', fontSize: 11.5, marginLeft: 5 }}>
                                {fmtPct(c.votePct, 1)}
                              </span>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                      );
                    })}
                    <td className="num mono">
                      {d.totalCandidateVotes > 0 ? (
                        <span style={{ fontWeight: 600 }}>
                          +{fmtNum(d.leadMarginVotes)}{' '}
                          <span style={{ color: '#64748b', fontSize: 11.5 }}>
                            ({fmtPct(d.leadMarginPct, 1)})
                          </span>
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="num mono">
                      {d.reportedStations}/{d.totalStations}{' '}
                      <span style={{ color: '#64748b', fontSize: 11.5 }}>
                        ({fmtPct(d.progressPct, 0)})
                      </span>
                    </td>
                    <td className="num mono">
                      {d.outline ? fmtPct(d.outline.turnoutPct, 2) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

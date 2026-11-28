import React, { useMemo, useState } from 'react';
import { fmtNum, fmtPct, getPartyStyle } from '../utils/format';

export default function WinnersPanel({ cities, summary, onSelectCity }) {
  const [statusFilter, setStatusFilter] = useState('all'); // all | called | pending
  const [partyFilter, setPartyFilter] = useState('all');
  const [copiedReport, setCopiedReport] = useState(false);

  const grouped = useMemo(() => {
    const elected = [];
    const projected = [];
    const likely = [];
    const counting = [];
    for (const c of cities) {
      const st = c.electionCall?.status || (c.isComplete ? 'ELECTED' : 'COUNTING');
      if (st === 'ELECTED') elected.push(c);
      else if (st === 'PROJECTED') projected.push(c);
      else if (st === 'LIKELY') likely.push(c);
      else counting.push(c);
    }
    return { elected, projected, likely, counting };
  }, [cities]);

  const filtered = useMemo(() => {
    let list = [...cities];
    if (statusFilter === 'called') {
      list = list.filter((c) => {
        const st = c.electionCall?.status;
        return st === 'ELECTED' || st === 'PROJECTED' || c.isComplete;
      });
    } else if (statusFilter === 'pending') {
      list = list.filter((c) => {
        const st = c.electionCall?.status;
        return st !== 'ELECTED' && st !== 'PROJECTED' && !c.isComplete;
      });
    }
    if (partyFilter !== 'all') {
      list = list.filter((c) => c.candidates?.[0]?.party === partyFilter);
    }
    // Sort: ELECTED first, then PROJECTED, then LIKELY, then COUNTING; within each group keep six-city order
    const rank = { ELECTED: 0, PROJECTED: 1, LIKELY: 2, COUNTING: 3 };
    return list.sort((a, b) => {
      const ra = rank[a.electionCall?.status || 'COUNTING'] ?? 3;
      const rb = rank[b.electionCall?.status || 'COUNTING'] ?? 3;
      return ra - rb || a.order - b.order;
    });
  }, [cities, statusFilter, partyFilter]);

  async function handleCopyBulletin() {
    const lines = [
      `【2026 台灣 22 縣市長即時當選戰報】`,
      `中選會更新：${summary?.latestCecUpdatedAt || '—'}｜全台進度 ${fmtPct(summary?.progressPct, 2)}`,
      `確認當選 ${grouped.elected.length} 席｜推估當選 ${grouped.projected.length} 席｜開票中 ${grouped.likely.length + grouped.counting.length} 席`,
      '',
    ];
    for (const c of cities) {
      const top = c.candidates?.[0];
      if (!top) continue;
      const st = c.electionCall?.status || 'COUNTING';
      const badge =
        st === 'ELECTED'
          ? '【當選】'
          : st === 'PROJECTED'
            ? '【推估當選】'
            : st === 'LIKELY'
              ? '【穩健領先】'
              : '【開票中】';
      lines.push(
        `${c.name} ${badge}${top.name}（${top.party}）${fmtNum(top.votes)}票 ${fmtPct(top.votePct, 1)}（開出${fmtPct(c.progressPct, 0)}）`
      );
    }
    lines.push('', `即時開票看板：${window.location.origin}${window.location.pathname}`);
    const text = lines.join('\n');

    try {
      await navigator.clipboard.writeText(text);
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2400);
    } catch {
      window.prompt('請複製戰報內容：', text);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Winners Overview Banner */}
      <section className="detail-hero">
        <div className="detail-hero-head">
          <div>
            <h2 className="detail-city-title">2026 全台 22 縣市長當選資訊總覽</h2>
            <p style={{ margin: '5px 0 0', fontSize: 12.5, color: 'var(--text-muted)' }}>
              區分「<strong>開票完成／中選會當選</strong>」與「<strong>數學推估當選</strong>」（領先差距已大於剩餘投開票所 1.35 倍保守上限），正式結果均以中央選舉委員會公告為準。
            </p>
          </div>
          <button
            type="button"
            id="copy-winners-report-btn"
            className="btn-outline"
            onClick={handleCopyBulletin}
          >
            {copiedReport ? '已複製 22 縣市戰報 ✓' : '一鍵複製 LINE 當選戰報'}
          </button>
        </div>

        <div className="detail-kpi-grid">
          <div className="kpi-box">
            <div className="kpi-label">確定當選（100% / 官方標記）</div>
            <div className="kpi-value mono" style={{ color: 'var(--status-verified)' }}>
              {grouped.elected.length} <span style={{ fontSize: 13, fontWeight: 500 }}>/ 22 縣市</span>
            </div>
            <div className="kpi-sub">已開票完成或中選會註記當選</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">數學推估當選（無法逆轉）</div>
            <div className="kpi-value mono" style={{ color: '#d97706' }}>
              {grouped.projected.length} <span style={{ fontSize: 13, fontWeight: 500 }}>縣市</span>
            </div>
            <div className="kpi-sub">領先票數超過剩餘所數保守上限</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">領先穩固</div>
            <div className="kpi-value mono">{grouped.likely.length} 縣市</div>
            <div className="kpi-sub">開出 ≥70% 且對手翻盤難度極高</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">開票中／激戰未定</div>
            <div className="kpi-value mono">{grouped.counting.length} 縣市</div>
            <div className="kpi-sub">持續即時更新中</div>
          </div>
        </div>
      </section>

      {/* Filter Bar */}
      <div className="controls-bar">
        <div className="filter-pills">
          {[
            ['all', `全部 22 縣市`],
            ['called', `已確定／推估當選 (${grouped.elected.length + grouped.projected.length})`],
            ['pending', `尚未底定 (${grouped.likely.length + grouped.counting.length})`],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              className={`filter-pill ${statusFilter === k ? 'active' : ''}`}
              onClick={() => setStatusFilter(k)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="filter-pills">
          {['all', '國民黨', '民進黨', '民眾黨', '無黨籍'].map((p) => (
            <button
              key={p}
              type="button"
              className={`filter-pill ${partyFilter === p ? 'active' : ''}`}
              onClick={() => setPartyFilter(p)}
            >
              {p === 'all' ? '全部政黨' : p}
            </button>
          ))}
        </div>
      </div>

      {/* Winners Table */}
      <section className="panel-card">
        <div className="panel-head">
          <h3 className="section-heading">各縣市當選與領先狀態一覽（{filtered.length} 縣市）</h3>
          <span className="section-meta">點選任一縣市可檢視完整行政區票數</span>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>縣市</th>
                <th>當選判讀</th>
                <th>當選人／領先候選人</th>
                <th>政黨</th>
                <th className="num">得票數</th>
                <th className="num">得票率</th>
                <th className="num">領先差距</th>
                <th className="num">開票進度</th>
                <th>數學依據說明</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => {
                const top = c.candidates?.[0];
                const st = top ? getPartyStyle(top.party) : getPartyStyle('無黨籍');
                const call = c.electionCall || { status: 'COUNTING', label: '開票中', reason: '' };
                const badgeClass =
                  call.status === 'ELECTED'
                    ? 'tag-elected'
                    : call.status === 'PROJECTED'
                      ? 'tag-projected'
                      : call.status === 'LIKELY'
                        ? 'tag-likely'
                        : 'tag-counting';

                return (
                  <tr
                    key={c.code}
                    style={{ cursor: 'pointer' }}
                    onClick={() => onSelectCity(c.code)}
                  >
                    <td>
                      <strong>{c.name}</strong>
                      {c.isSix && (
                        <span className="tag-six" style={{ marginLeft: 6 }}>
                          六都
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={badgeClass}>
                        {call.status === 'ELECTED'
                          ? `◎ ${call.label}`
                          : call.status === 'PROJECTED'
                            ? `✓ ${call.label}`
                            : call.label}
                      </span>
                    </td>
                    <td>
                      {top ? (
                        <strong>
                          {top.no}號 {top.name}
                        </strong>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      {top && (
                        <span
                          className="party-badge"
                          style={{ backgroundColor: st.bg, color: st.color, borderColor: st.border }}
                        >
                          {top.party}
                        </span>
                      )}
                    </td>
                    <td className="num mono" style={{ fontWeight: 700 }}>
                      {top ? fmtNum(top.votes) : '—'}
                    </td>
                    <td className="num mono">{top ? fmtPct(top.votePct, 2) : '—'}</td>
                    <td className="num mono">
                      +{fmtNum(c.leadMarginVotes)} ({fmtPct(c.leadMarginPct, 2)})
                    </td>
                    <td className="num mono">
                      {c.reportedStations}/{c.totalStations} ({fmtPct(c.progressPct, 1)})
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--text-muted)', minWidth: 200 }}>
                      {call.reason}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

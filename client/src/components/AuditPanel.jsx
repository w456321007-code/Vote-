import React, { useEffect, useState } from 'react';
import { fmtNum, fmtPct, fmtTimeOnly } from '../utils/format';
import { isStaticMode } from '../utils/apiBase';

export default function AuditPanel({ telemetry, cities, events, onSelectCity, onForceSync, syncing }) {
  const staticMode = isStaticMode();
  const [auditEvents, setAuditEvents] = useState(events || []);

  useEffect(() => {
    if (staticMode) {
      setAuditEvents(events || []);
      return;
    }
    fetch('/api/audit')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.events) setAuditEvents(data.events);
      })
      .catch(() => {});
  }, [staticMode, events, telemetry?.cycleCount]);

  function downloadClientCsv() {
    const header = ['縣市代碼', '縣市名稱', '中選會時間', '已開投票所', '總投票所', '候選人號次', '候選人姓名', '政黨', '得票數', '得票率%', 'SHA256'];
    const rows = [header.join(',')];
    for (const c of cities) {
      for (const cand of c.candidates) {
        rows.push([c.code, `"${c.name}"`, `"${c.cecUpdatedAt || ''}"`, c.reportedStations, c.totalStations, cand.no, `"${cand.name}"`, `"${cand.partyFull || cand.party}"`, cand.votes, cand.votePct, c.checksum].join(','));
      }
    }
    const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'taiwan-2026-tally.csv';
    a.click();
  }

  const totalRequests = (telemetry?.http200 || 0) + (telemetry?.http304 || 0);
  const cacheHitPct = totalRequests > 0 ? ((telemetry?.http304 || 0) / totalRequests) * 100 : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Telemetry KPIs */}
      <section className="panel-card">
        <div className="panel-head">
          <div>
            <h2 className="section-heading">資料正確性與極速同步引擎監控</h2>
            <span className="section-meta">
              直連中選會官方計票伺服器（vote.cec.gov.tw），啟用 ETag 條件請求、反 CDN 回退保護與雙表數學勾稽
            </span>
          </div>
          <div className="audit-actions">
            <button type="button" className="btn-outline" onClick={onForceSync} disabled={syncing}>
              {syncing ? '強制重抓中…' : staticMode ? '重新整理快照' : '強制全量重抓 (Bypass ETag)'}
            </button>
            {staticMode ? (
              <button type="button" className="btn-outline" onClick={downloadClientCsv}>
                匯出官方 CSV
              </button>
            ) : (
              <>
                <a href="/api/export/csv" className="btn-outline" download>
                  匯出官方 CSV
                </a>
                <a href="/api/export/json" className="btn-outline" download>
                  匯出 JSON 快照
                </a>
              </>
            )}
          </div>
        </div>

        <div className="detail-kpi-grid">
          <div className="kpi-box">
            <div className="kpi-label">連線狀態 / 輪詢耗時</div>
            <div className="kpi-value mono">
              {telemetry?.status || 'STARTING'} · {telemetry?.lastCycleMs ?? '—'}ms
            </div>
            <div className="kpi-sub">每 {(telemetry?.pollIntervalMs || 5000) / 1000} 秒輪詢 44 份官方檔案</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">ETag 304 省流命中率</div>
            <div className="kpi-value mono">{fmtPct(cacheHitPct, 1)}</div>
            <div className="kpi-sub mono">
              200 更新: {fmtNum(telemetry?.http200)} · 304 未變更: {fmtNum(telemetry?.http304)}
            </div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">防 CDN 回退攔截次數</div>
            <div className="kpi-value mono">{fmtNum(telemetry?.rollbacksBlocked || 0)}</div>
            <div className="kpi-sub">自動拒絕舊節點票數/所數倒退</div>
          </div>
          <div className="kpi-box">
            <div className="kpi-label">上游 HTTP 錯誤數</div>
            <div className="kpi-value mono">{fmtNum(telemetry?.httpErrors || 0)}</div>
            <div className="kpi-sub">斷線時自動保留 SQLite WAL 驗證資料</div>
          </div>
        </div>
      </section>

      {/* 22-City Reconciliation Matrix */}
      <section className="panel-card">
        <div className="panel-head">
          <h2 className="section-heading">全台 22 縣市雙表數學勾稽矩陣（TC 候選人得票 vs SC 選舉概況）</h2>
          <span className="section-meta">點選縣市名稱可進入詳細行政區頁</span>
        </div>
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>縣市</th>
                <th>中選會時間</th>
                <th className="num">已開投票所</th>
                <th className="num">TC 候選人總票</th>
                <th className="num">SC 有效票</th>
                <th className="num">差額</th>
                <th className="num">投票率</th>
                <th>SHA-256 指紋</th>
                <th>校驗結果</th>
              </tr>
            </thead>
            <tbody>
              {cities.map((c) => {
                const scValid = c.outline?.validVotes ?? null;
                const diff = scValid !== null ? c.totalCandidateVotes - scValid : null;
                const status = c.verification?.status || 'VERIFIED';
                return (
                  <tr key={c.code}>
                    <td>
                      <button
                        type="button"
                        onClick={() => onSelectCity(c.code)}
                        style={{
                          background: 'none',
                          border: 'none',
                          padding: 0,
                          fontWeight: 700,
                          color: '#1e3a8a',
                          cursor: 'pointer',
                        }}
                      >
                        {c.name}
                      </button>
                    </td>
                    <td className="mono">{c.cecUpdatedAt || '—'}</td>
                    <td className="num mono">
                      {c.reportedStations}/{c.totalStations}
                    </td>
                    <td className="num mono">{fmtNum(c.totalCandidateVotes)}</td>
                    <td className="num mono">{scValid !== null ? fmtNum(scValid) : '—'}</td>
                    <td
                      className="num mono"
                      style={{ color: diff === 0 ? '#15803d' : '#b45309', fontWeight: 600 }}
                    >
                      {diff === null ? '—' : diff === 0 ? '0 ✓' : diff > 0 ? `+${fmtNum(diff)}` : fmtNum(diff)}
                    </td>
                    <td className="num mono">
                      {c.outline ? fmtPct(c.outline.turnoutPct, 2) : '—'}
                    </td>
                    <td className="mono" style={{ fontSize: 12, color: '#64748b' }}>
                      {c.checksum}
                    </td>
                    <td>
                      <span className={`verify-pill ${status}`}>
                        {status === 'VERIFIED' ? '通過' : status === 'SYNCING' ? '分檔同步中' : '警示'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Real-time Audit & Delta Log */}
      <section className="panel-card">
        <div className="panel-head">
          <h2 className="section-heading">即時異動與系統稽核紀錄（SQLite 持久化）</h2>
          <span className="section-meta">最近 {auditEvents.length} 筆事件</span>
        </div>
        <div className="event-list">
          {auditEvents.length === 0 ? (
            <div className="empty-state" style={{ padding: 20 }}>
              尚無異動紀錄，等待中選會下一次更新…
            </div>
          ) : (
            auditEvents.map((e) => (
              <div key={e.id} className="event-item">
                <span className="event-time mono">{fmtTimeOnly(e.createdAt)}</span>
                <span
                  className={`feed-tag ${
                    e.eventType === 'LEAD_CHANGE'
                      ? 'lead-change'
                      : e.eventType === 'COMPLETED'
                        ? 'completed'
                        : ''
                  }`}
                >
                  {e.eventType}
                </span>
                <span>{e.message}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

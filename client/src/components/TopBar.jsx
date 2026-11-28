import React from 'react';
import { fmtNum, fmtPct } from '../utils/format';

export default function TopBar({
  connected,
  latencyMs,
  electionTitle,
  summary,
  telemetry,
  events,
  activeTab,
  onSelectTab,
  onResetHome,
  onForceSync,
  syncing,
  closeRaceCount,
  winnersCount,
  theme,
  onToggleTheme,
  soundEnabled,
  onToggleSound,
}) {
  const latestEvent = events[0] || null;
  const feedTagClass =
    latestEvent?.eventType === 'LEAD_CHANGE'
      ? 'feed-tag lead-change'
      : latestEvent?.eventType === 'COMPLETED'
        ? 'feed-tag completed'
        : 'feed-tag';

  const feedLabel =
    latestEvent?.eventType === 'LEAD_CHANGE'
      ? '翻盤警示'
      : latestEvent?.eventType === 'COMPLETED'
        ? '開票完成'
        : latestEvent?.eventType === 'ANTI_ROLLBACK'
          ? '防回退保護'
          : '即時異動';

  return (
    <header className="topbar">
      <div className="topbar-main">
        <div className="brand-group">
          <button
            type="button"
            id="brand-home-btn"
            className="brand-mark"
            onClick={onResetHome}
          >
            <span className={`brand-badge ${connected ? '' : 'offline'}`}>
              {connected && <span className="live-dot" />}
              {connected ? 'LIVE' : '重連'}
            </span>
            <div>
              <h1 className="brand-title">2026 台灣縣市長即時開票</h1>
              <span className="brand-sub">
                {electionTitle} · 中選會官方直連（自適應 ETag 同步）
              </span>
            </div>
          </button>
        </div>

        <nav className="nav-tabs" aria-label="主要導覽">
          <button
            type="button"
            id="nav-overview"
            className={`nav-tab ${activeTab === 'overview' ? 'active' : ''}`}
            onClick={() => onSelectTab('overview')}
          >
            全台總覽 (22)
          </button>
          <button
            type="button"
            id="nav-winners"
            className={`nav-tab ${activeTab === 'winners' ? 'active' : ''}`}
            onClick={() => onSelectTab('winners')}
          >
            當選名單 ({winnersCount})
          </button>
          <button
            type="button"
            id="nav-council"
            className={`nav-tab ${activeTab === 'council' ? 'active' : ''}`}
            onClick={() => onSelectTab('council')}
          >
            市議員
          </button>
          <button
            type="button"
            id="nav-battleground"
            className={`nav-tab ${activeTab === 'battleground' ? 'active' : ''}`}
            onClick={() => onSelectTab('battleground')}
          >
            激戰 ({closeRaceCount})
          </button>
          <button
            type="button"
            id="nav-map"
            className={`nav-tab mobile-only-tab ${activeTab === 'map' ? 'active' : ''}`}
            onClick={() => onSelectTab('map')}
          >
            台灣地圖
          </button>
          <button
            type="button"
            id="nav-referendum"
            className={`nav-tab ${activeTab === 'referendum' ? 'active' : ''}`}
            onClick={() => onSelectTab('referendum')}
          >
            公投第22案
          </button>
          <button
            type="button"
            id="nav-audit"
            className={`nav-tab ${activeTab === 'audit' ? 'active' : ''}`}
            onClick={() => onSelectTab('audit')}
          >
            校驗監控
          </button>
        </nav>

        <div className="header-telemetry">
          <div className="telemetry-chip desktop-only-chip" title="中央選舉委員會最新公告資料時間">
            <span>中選會</span>
            <strong className="mono">{summary?.latestCecUpdatedAt || '讀取中'}</strong>
          </div>
          <div className="telemetry-chip desktop-only-chip" title="WebSocket 推播延遲 / 中選會輪詢週期耗時">
            <span>延遲</span>
            <strong className="mono">
              {latencyMs !== null ? `${latencyMs}ms` : '—'}
              {telemetry?.lastCycleMs ? ` · ${telemetry.lastCycleMs}ms` : ''}
            </strong>
          </div>
          <button
            type="button"
            id="sound-toggle-btn"
            className={`icon-btn ${soundEnabled ? 'active-on' : ''}`}
            onClick={onToggleSound}
            title={soundEnabled ? '關閉翻盤／開票完成提示音' : '開啟翻盤／開票完成提示音'}
          >
            {soundEnabled ? '提示音開' : '靜音'}
          </button>
          <button
            type="button"
            id="theme-toggle-btn"
            className="icon-btn"
            onClick={onToggleTheme}
            title="切換吉卜力夜燈模式／晴空水彩模式"
          >
            {theme === 'dark' ? '晴空' : '夜燈'}
          </button>
          <button
            type="button"
            id="force-sync-btn"
            className="sync-btn"
            disabled={syncing}
            onClick={onForceSync}
          >
            {syncing ? '同步中' : '同步'}
          </button>
        </div>
      </div>

      <div className="ticker-strip">
        <div className="ticker-inner">
          <div className="national-progress">
            <span className="national-stat">
              全台{' '}
              <strong className="mono">
                {fmtNum(summary?.reportedStations)}/{fmtNum(summary?.totalStations)}
              </strong>{' '}
              所 (<strong className="mono">{fmtPct(summary?.progressPct, 2)}</strong>)
            </span>
            <div className="national-bar-track" aria-hidden="true">
              <div
                className="national-bar-fill"
                style={{ width: `${Math.min(100, summary?.progressPct || 0)}%` }}
              />
            </div>
            <span className="national-stat desktop-votes-stat">
              累計有效票 <strong className="mono">{fmtNum(summary?.totalVotes)}</strong>
            </span>
            <span className="national-stat mono" style={{ opacity: 0.85 }}>
              {summary?.latestCecUpdatedAt || ''}
            </span>
          </div>

          <div className="live-feed-line">
            <span className={feedTagClass}>{feedLabel}</span>
            <span className="feed-text">
              {latestEvent
                ? latestEvent.message
                : '已建立中選會官方計票即時連線，自適應 ETag 輪詢與 WebSocket 推播運行中…'}
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}

import React from 'react';
import { getPartyStyle } from '../utils/format';

export default function PartySummaryBar({ summary }) {
  const parties = summary?.partySummary || [];
  const totalCities = summary?.totalCities || 22;
  const countedLeading = parties.reduce((acc, p) => acc + p.leading, 0);
  const uncounted = Math.max(0, totalCities - countedLeading);

  return (
    <section className="party-strip" aria-label="各政黨領先縣市統計">
      <div className="party-strip-top">
        <h2 className="section-heading">全台 22 縣市目前領先分布</h2>
        <span className="section-meta mono">
          已開完 {summary?.completedCities ?? 0} / {totalCities} 縣市 · 數學勾稽通過{' '}
          {summary?.verifiedCities ?? 0} / {summary?.loadedCities ?? 0}
        </span>
      </div>

      <div className="party-bar-visual" role="img" aria-label="政黨領先比例長條圖">
        {parties.map((p) => {
          const st = getPartyStyle(p.party);
          const pct = (p.leading / totalCities) * 100;
          return (
            <div
              key={p.party}
              className="party-bar-seg"
              style={{ width: `${pct}%`, backgroundColor: st.color }}
              title={`${p.party}：領先 ${p.leading} 縣市（${p.cities.join('、')}）`}
            />
          );
        })}
        {uncounted > 0 && (
          <div
            className="party-bar-seg"
            style={{ width: `${(uncounted / totalCities) * 100}%`, backgroundColor: '#cbd5e1' }}
            title={`尚未開出票數：${uncounted} 縣市`}
          />
        )}
      </div>

      <div className="party-cards-row">
        {parties.map((p) => {
          const st = getPartyStyle(p.party);
          return (
            <div key={p.party} className="party-stat-item">
              <div className="party-stat-left">
                <span className="party-swatch" style={{ backgroundColor: st.color }} />
                <div>
                  <div className="party-stat-name">{p.party}</div>
                  <div className="party-stat-sub">
                    六都領先 {p.sixLeading} · 已開完 {p.completed}
                  </div>
                </div>
              </div>
              <div className="party-stat-count mono" style={{ color: st.color }}>
                {p.leading}
              </div>
            </div>
          );
        })}
        {uncounted > 0 && (
          <div className="party-stat-item">
            <div className="party-stat-left">
              <span className="party-swatch" style={{ backgroundColor: '#94a3b8' }} />
              <div>
                <div className="party-stat-name">尚未開出</div>
                <div className="party-stat-sub">等待中選會首筆回傳</div>
              </div>
            </div>
            <div className="party-stat-count mono" style={{ color: '#64748b' }}>
              {uncounted}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

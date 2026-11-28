import React, { useEffect, useMemo, useState } from 'react';
import { fmtNum, fmtPct, getPartyStyle } from '../utils/format';
import { isStaticMode } from '../utils/apiBase';

// Projection helper: maps lon/lat into a target SVG bounding box cleanly
function projectPoint(lon, lat, bounds, box) {
  const cosLat = Math.cos(((bounds.minLat + bounds.maxLat) / 2) * (Math.PI / 180));
  const wDeg = (bounds.maxLon - bounds.minLon) * cosLat;
  const hDeg = bounds.maxLat - bounds.minLat;
  const scale = Math.min(box.w / wDeg, box.h / hDeg);
  const actualW = wDeg * scale;
  const actualH = hDeg * scale;
  const offsetX = box.x + (box.w - actualW) / 2;
  const offsetY = box.y + (box.h - actualH) / 2;
  const x = offsetX + (lon - bounds.minLon) * cosLat * scale;
  const y = offsetY + (bounds.maxLat - lat) * scale;
  return [x, y];
}

function geometryToPath(geometry, bounds, box) {
  const polygons =
    geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates || [];
  let d = '';
  for (const poly of polygons) {
    for (const ring of poly) {
      if (!ring || ring.length < 3) continue;
      for (let i = 0; i < ring.length; i++) {
        const [lon, lat] = ring[i];
        const [x, y] = projectPoint(lon, lat, bounds, box);
        d += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      }
      d += 'Z';
    }
  }
  return d;
}

const UNIFIED_BOUNDS = { minLon: 118.92, maxLon: 122.12, minLat: 21.82, maxLat: 25.38 };
const UNIFIED_BOX = { x: 8, y: 8, w: 344, h: 432 };

export default function TaiwanMap({ citiesMap, selectedCityCode, onSelectCity }) {
  const [geo, setGeo] = useState(null);
  const [hoveredCode, setHoveredCode] = useState(null);

  useEffect(() => {
    const url = isStaticMode() ? './data/map.json' : '/api/map';
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setGeo(data);
      })
      .catch(() => {});
  }, []);

  const shapes = useMemo(() => {
    if (!geo?.features) return [];
    return geo.features.map((f) => {
      const code = f.properties?.COUNTYCODE;
      const name = f.properties?.COUNTYNAME;
      const d = geometryToPath(f.geometry, UNIFIED_BOUNDS, UNIFIED_BOX);
      return { code, name, d };
    });
  }, [geo]);

  const activeCode = hoveredCode || selectedCityCode || '63000';
  const activeCity = citiesMap.get(activeCode);

  return (
    <aside className="map-panel" aria-label="台灣 22 縣市即時選情地圖">
      <div className="map-header">
        <h2 className="section-heading">全台即時版圖</h2>
        <span className="section-meta">點選縣市鑽取行政區</span>
      </div>

      <div className="map-svg-wrap">
        <svg viewBox="0 0 360 452" className="taiwan-svg" role="img" aria-label="台灣縣市開票地圖">
          <text x="64" y="28" className="inset-label">連江縣</text>
          <text x="20" y="168" className="inset-label">金門縣</text>
          <text x="20" y="255" className="inset-label">澎湖縣</text>

          {/* All 22 counties */}
          {shapes.map((s) => {
            const city = citiesMap.get(s.code);
            const leader = city?.candidates?.[0];
            const fill =
              leader && leader.votes > 0 ? getPartyStyle(leader.party).color : '#cbd5e1';
            // Subtle opacity scaling so closer races / low progress are visually distinct while crisp
            const isClose = city && city.totalCandidateVotes > 0 && city.leadMarginPct < 5;
            const opacity = leader && leader.votes > 0 ? (isClose ? 0.78 : 0.94) : 0.65;

            return (
              <path
                key={s.code}
                d={s.d}
                fill={fill}
                fillOpacity={opacity}
                className={`county-path ${selectedCityCode === s.code ? 'selected' : ''}`}
                onMouseEnter={() => setHoveredCode(s.code)}
                onMouseLeave={() => setHoveredCode(null)}
                onClick={() => onSelectCity(s.code)}
              >
                <title>
                  {s.name}
                  {leader && leader.votes > 0
                    ? `｜${leader.name} (${leader.party}) ${fmtNum(leader.votes)} 票 (${fmtPct(leader.votePct)})`
                    : '｜尚未開出'}
                </title>
              </path>
            );
          })}
        </svg>
      </div>

      <div className="map-tooltip-card">
        {activeCity ? (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <strong style={{ fontSize: 14.5 }}>{activeCity.name}</strong>
              <span className="mono" style={{ fontSize: 11.5, color: '#64748b' }}>
                {activeCity.reportedStations}/{activeCity.totalStations} 所 ({fmtPct(activeCity.progressPct, 1)})
              </span>
            </div>
            {activeCity.candidates.slice(0, 2).map((c) => {
              const st = getPartyStyle(c.party);
              return (
                <div
                  key={c.no}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: 12.5,
                    marginTop: 3,
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 2,
                        background: st.color,
                        display: 'inline-block',
                      }}
                    />
                    <strong>{c.name}</strong>
                    <span style={{ color: '#64748b', fontSize: 11.5 }}>{c.party}</span>
                  </span>
                  <span className="mono" style={{ fontWeight: 600 }}>
                    {fmtNum(c.votes)} ({fmtPct(c.votePct, 2)})
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div style={{ fontSize: 12.5, color: '#64748b' }}>滑鼠移至地圖任一縣市即可預覽即時戰況</div>
        )}
      </div>

      <div className="map-legend">
        {['國民黨', '民進黨', '民眾黨', '無黨籍'].map((party) => (
          <span key={party} className="legend-item">
            <span className="legend-dot" style={{ background: getPartyStyle(party).color }} />
            {party}
          </span>
        ))}
        <span className="legend-item">
          <span className="legend-dot" style={{ background: '#cbd5e1' }} />
          待開出
        </span>
      </div>
    </aside>
  );
}

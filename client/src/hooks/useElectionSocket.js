import { useCallback, useEffect, useRef, useState } from 'react';
import { isStaticMode } from '../utils/apiBase';

function getWsUrl() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export function useElectionSocket(selectedCityCode, onBreakingEvent) {
  const staticMode = isStaticMode();
  const [connected, setConnected] = useState(false);
  const [latencyMs, setLatencyMs] = useState(null);
  const [electionTitle, setElectionTitle] = useState('115年直轄市長及縣市長選舉');
  const [summary, setSummary] = useState(null);
  const [citiesMap, setCitiesMap] = useState(() => new Map());
  const [referendum, setReferendum] = useState(null);
  const [events, setEvents] = useState([]);
  const [telemetry, setTelemetry] = useState(null);
  const [recentUpdatedCodes, setRecentUpdatedCodes] = useState(() => new Set());
  const [districtsByCity, setDistrictsByCity] = useState(() => ({}));
  const [lastPushAt, setLastPushAt] = useState(null);

  const wsRef = useRef(null);
  const reconnectNowRef = useRef(null);
  const flashTimersRef = useRef(new Map());
  const selectedRef = useRef(selectedCityCode);
  selectedRef.current = selectedCityCode;
  const breakingCbRef = useRef(onBreakingEvent);
  breakingCbRef.current = onBreakingEvent;

  const markFlashed = useCallback((codes) => {
    if (!codes.length) return;
    setRecentUpdatedCodes((prev) => {
      const next = new Set(prev);
      codes.forEach((c) => next.add(c));
      return next;
    });

    codes.forEach((code) => {
      const existing = flashTimersRef.current.get(code);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        setRecentUpdatedCodes((prev) => {
          const next = new Set(prev);
          next.delete(code);
          return next;
        });
        flashTimersRef.current.delete(code);
      }, 2400);
      flashTimersRef.current.set(code, timer);
    });
  }, []);

  const hydrateFromHttp = useCallback(() => {
    const t0 = performance.now();
    const url = staticMode ? `./data/snapshot.json?t=${Date.now()}` : '/api/snapshot';
    return fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        if (staticMode) {
          setConnected(true);
          setLatencyMs(Math.max(1, Math.round(performance.now() - t0)));
        }
        if (data.election) setElectionTitle(data.election);
        if (data.summary) setSummary(data.summary);
        if (data.referendum) setReferendum(data.referendum);
        if (data.telemetry) setTelemetry(data.telemetry);
        if (Array.isArray(data.events)) setEvents(data.events);
        if (Array.isArray(data.cities)) {
          setCitiesMap((prev) => {
            const changed = [];
            for (const c of data.cities) {
              const old = prev.get(c.code);
              if (old && old.checksum !== c.checksum) changed.push(c.code);
            }
            if (changed.length > 0) markFlashed(changed);
            return new Map(data.cities.map((c) => [c.code, c]));
          });
        }
        if (data.serverTime) setLastPushAt(data.serverTime);
      })
      .catch(() => {});
  }, [staticMode, markFlashed]);

  useEffect(() => {
    hydrateFromHttp();
  }, [hydrateFromHttp]);

  useEffect(() => {
    if (staticMode) {
      const timer = setInterval(() => {
        hydrateFromHttp();
      }, 20000);
      function handleStaticWake() {
        if (document.visibilityState !== 'hidden') hydrateFromHttp();
      }
      document.addEventListener('visibilitychange', handleStaticWake);
      window.addEventListener('online', handleStaticWake);
      return () => {
        clearInterval(timer);
        document.removeEventListener('visibilitychange', handleStaticWake);
        window.removeEventListener('online', handleStaticWake);
      };
    }

    let alive = true;
    let reconnectTimer = null;
    let pingTimer = null;
    let attempt = 0;

    function connect() {
      if (!alive) return;
      if (wsRef.current && (wsRef.current.readyState === 0 || wsRef.current.readyState === 1)) {
        return;
      }

      const ws = new WebSocket(getWsUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (!alive) return;
        attempt = 0;
        setConnected(true);
        ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
        if (selectedRef.current) {
          ws.send(JSON.stringify({ type: 'watch_city', cityCode: selectedRef.current }));
        }
        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws.readyState === 1) {
            ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
          }
        }, 12000);
      };

      ws.onmessage = (evt) => {
        if (!alive) return;
        let msg;
        try {
          msg = JSON.parse(evt.data);
        } catch {
          return;
        }

        if (msg.type === 'pong' && typeof msg.t === 'number') {
          setLatencyMs(Math.max(1, Date.now() - msg.t));
          return;
        }

        if (msg.type === 'init') {
          if (msg.election) setElectionTitle(msg.election);
          if (msg.summary) setSummary(msg.summary);
          if (msg.referendum) setReferendum(msg.referendum);
          if (msg.telemetry) setTelemetry(msg.telemetry);
          if (Array.isArray(msg.events)) setEvents(msg.events);
          if (Array.isArray(msg.cities)) {
            setCitiesMap(new Map(msg.cities.map((c) => [c.code, c])));
          }
          setLastPushAt(msg.serverTime || new Date().toISOString());
          return;
        }

        if (msg.type === 'city_updates') {
          const updatedCodes = [];
          if (Array.isArray(msg.cities)) {
            setCitiesMap((prev) => {
              const next = new Map(prev);
              for (const c of msg.cities) {
                next.set(c.code, c);
                if (c.deltaTotalVotes > 0 || c.deltaStations > 0) {
                  updatedCodes.push(c.code);
                }
              }
              return next;
            });
            markFlashed(updatedCodes);
          }
          if (msg.summary) setSummary(msg.summary);
          if (msg.telemetry) setTelemetry(msg.telemetry);
          if (Array.isArray(msg.events) && msg.events.length > 0) {
            setEvents((prev) => [...msg.events.reverse(), ...prev].slice(0, 60));
            const breaking = msg.events.find(
              (e) => e.eventType === 'LEAD_CHANGE' || e.eventType === 'COMPLETED'
            );
            if (breaking && breakingCbRef.current) {
              breakingCbRef.current(breaking);
            }
          }
          setLastPushAt(msg.serverTime || new Date().toISOString());
          return;
        }

        if (msg.type === 'referendum_update' && msg.referendum) {
          setReferendum(msg.referendum);
          setLastPushAt(msg.serverTime || new Date().toISOString());
          return;
        }

        if (msg.type === 'district_updates' && msg.cityCode) {
          setDistrictsByCity((prev) => ({
            ...prev,
            [msg.cityCode]: msg.districts || [],
          }));
          return;
        }

        if (msg.type === 'telemetry' && msg.telemetry) {
          setTelemetry(msg.telemetry);
        }
      };

      ws.onclose = () => {
        if (!alive) return;
        setConnected(false);
        if (pingTimer) clearInterval(pingTimer);
        const delay = Math.min(8000, 1000 * Math.pow(1.6, attempt++));
        reconnectTimer = setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    reconnectNowRef.current = () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      attempt = 0;
      const cur = wsRef.current;
      if (!cur || cur.readyState > 1) {
        connect();
      } else if (cur.readyState === 1) {
        cur.send(JSON.stringify({ type: 'ping', t: Date.now() }));
      }
    };

    function handleWake() {
      if (document.visibilityState === 'hidden') return;
      hydrateFromHttp();
      if (reconnectNowRef.current) reconnectNowRef.current();
    }

    connect();
    document.addEventListener('visibilitychange', handleWake);
    window.addEventListener('online', handleWake);

    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', handleWake);
      window.removeEventListener('online', handleWake);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (pingTimer) clearInterval(pingTimer);
      if (wsRef.current) wsRef.current.close();
      for (const t of flashTimersRef.current.values()) clearTimeout(t);
    };
  }, [staticMode, markFlashed, hydrateFromHttp]);

  useEffect(() => {
    if (staticMode) return;
    const ws = wsRef.current;
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: 'watch_city', cityCode: selectedCityCode || null }));
    }
  }, [staticMode, selectedCityCode]);

  const forceSync = useCallback(
    async (cityCode = null) => {
      if (staticMode) {
        await hydrateFromHttp();
        return { ok: true };
      }
      const q = cityCode ? `?city=${encodeURIComponent(cityCode)}` : '';
      const res = await fetch(`/api/sync${q}`, { method: 'POST' });
      hydrateFromHttp();
      return res.json();
    },
    [staticMode, hydrateFromHttp]
  );

  const cities = Array.from(citiesMap.values()).sort((a, b) => a.order - b.order);

  return {
    connected,
    latencyMs,
    electionTitle,
    summary,
    cities,
    citiesMap,
    referendum,
    events,
    telemetry,
    recentUpdatedCodes,
    districtsByCity,
    setDistrictsByCity,
    lastPushAt,
    forceSync,
  };
}

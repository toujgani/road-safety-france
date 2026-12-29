import { t } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { AlertTriangle, Pause, Play, Radio, RotateCcw } from 'lucide-react';
import { GlobalFilters } from '../api/client';
import { Card, SeverityBadge } from '../components/UiBlocks';

interface SimEvent {
  num_acc: number;
  date: string;
  hrmn: string;
  dep_code: string;
  dep_name: string;
  city_name: string;
  adr: string | null;
  lat: number | null;
  long: number | null;
  coord_valid: number;
  max_grav: number;
  severity_label: string;
  weather_label: string;
  road_type_label: string;
  vehicle_count: number;
  user_count: number;
  is_simulation: boolean;
  simulation_notice: string;
  sequence_index: number;
  sequence_total: number;
}

export function SimulationPage({ filters }: { filters: GlobalFilters }) {
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(2);
  const [events, setEvents] = useState<SimEvent[]>([]);
  const [connected, setConnected] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current).setView([46.6, 2.5], 5.5);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${window.location.host}/ws/simulation?speed=${speed}&dep_code=${encodeURIComponent(filters.dep_code)}`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);
    ws.onclose = () => setConnected(false);
    ws.onmessage = (msg) => {
      const ev: SimEvent = JSON.parse(msg.data);
      setEvents((prev) => [ev, ...prev].slice(0, 40));

      if (layerRef.current && ev.coord_valid === 1 && ev.lat !== null && ev.long !== null) {
        const color = ev.max_grav === 2 ? '#DC2626' : ev.max_grav === 3 ? '#F59E0B' : '#16A34A';
        const marker = L.circleMarker([ev.lat, ev.long], {
          radius: 7,
          color,
          fillColor: color,
          fillOpacity: 0.8,
          weight: 2,
        }).bindPopup(
          `<strong>${ev.city_name}</strong><br/>${ev.date} ${ev.hrmn}<br/>${t(ev.severity_label)}`,
        );
        marker.addTo(layerRef.current);
        const layers = layerRef.current.getLayers();
        if (layers.length > 60) {
          layerRef.current.removeLayer(layers[0]);
        }
      }
    };

    return () => {
      ws.close();
    };
  }, [filters.dep_code]);

  const sendCtrl = (payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  };

  return (
    <div className="space-y-5">
      {/* Mandatory Clear Simulation Notice */}
      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-950/40 p-4 text-xs text-amber-950 dark:text-amber-200">
        <AlertTriangle className="h-5 w-5 shrink-0 text-[#F59E0B]" />
        <div>
          <div className="font-bold uppercase tracking-wide">{t('Historical simulation')}</div>
          <p className="mt-0.5">
            {t(
              'Events follow the original sequence of the 2024 BAAC records. This feed does not report current accidents.',
            )}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Radio
            className={`h-5 w-5 ${connected && running ? 'text-[#16A34A] animate-pulse' : 'text-[#64748B]'}`}
          />
          <h1 className="text-xl font-bold">
            {connected ? (running ? t('Playing') : t('Paused')) : t('Connecting…')}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button
            onClick={() => {
              const next = !running;
              setRunning(next);
              sendCtrl({ action: next ? 'resume' : 'pause' });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#285ff2] px-3 py-1.5 font-medium text-white hover:bg-[#1946cb]"
          >
            {running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {running ? t('Pause') : t('Resume')}
          </button>

          <button
            onClick={() => {
              setEvents([]);
              layerRef.current?.clearLayers();
              sendCtrl({ action: 'reset' });
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] dark:border-slate-700 px-3 py-1.5 font-medium"
          >
            <RotateCcw className="h-3.5 w-3.5" /> {t('Reset')}
          </button>

          <div className="flex items-center gap-2">
            <span className="text-[#64748B]">
              {t('Speed:')} {speed}×
            </span>
            <input
              type="range"
              min={1}
              max={20}
              value={speed}
              onChange={(e) => {
                const s = Number(e.target.value);
                setSpeed(s);
                sendCtrl({ speed: s });
              }}
              className="accent-[#16A34A]"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card
          title={t('Simulated Replay Map')}
          subtitle={t('Markers appear chronologically from 2024 BAAC history')}
        >
          <div ref={mapElRef} className="h-[460px] w-full rounded-lg overflow-hidden" />
        </Card>

        <Card
          title={t('Chronological Replay Feed')}
          subtitle={t('Most recent 40 replayed historical events')}
        >
          <div className="max-h-[460px] space-y-2 overflow-y-auto text-xs">
            {events.map((ev) => (
              <div
                key={`${ev.num_acc}-${ev.sequence_index}`}
                className="rounded-lg border border-[#E2E8F0] dark:border-slate-700 p-3 flex items-start justify-between gap-2"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                      {t('SIMULATION')}
                    </span>
                    <strong>#{ev.num_acc}</strong>
                    <span className="text-[#64748B]">
                      {ev.date} {ev.hrmn}
                    </span>
                  </div>
                  <div className="mt-1 font-medium">
                    {ev.city_name} ({ev.dep_code} · {ev.dep_name})
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    {ev.road_type_label} · {ev.weather_label} · {ev.vehicle_count} {t('veh /')}{' '}
                    {ev.user_count} {t('road users')}
                  </div>
                </div>
                <SeverityBadge code={ev.max_grav} label={t(ev.severity_label)} />
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

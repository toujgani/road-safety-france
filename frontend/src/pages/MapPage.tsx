import { t, locale } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import L from 'leaflet';
import {
  Clock3,
  Flame,
  Map as MapIcon,
  Pause,
  Play,
  Search,
  SlidersHorizontal,
  ChevronDown,
} from 'lucide-react';
import { DensityMap, useDensity } from '../components/DensityMap';
import { useSearchParams } from 'react-router-dom';
import { apiGet, GlobalFilters, toQueryString } from '../api/client';
import { ErrorState, LoadingSkeleton } from '../components/UiBlocks';

interface DepMapRow {
  dep_code: string;
  dep_name: string;
  region_name: string;
  is_overseas: number;
  accidents: number;
  fatal_accidents: number;
  severe_accidents: number;
  road_users: number;
  rank: number;
  severity_rate_pct: number;
}

interface MapPointsResp {
  total_matching: number;
  returned: number;
  points: Array<{
    num_acc: number;
    date: string;
    hrmn: string;
    dep_code: string;
    dep_name: string;
    city_name: string;
    adr: string | null;
    lat: number;
    long: number;
    max_grav: number;
    severity_label: string;
  }>;
}

function getChoroplethColor(accidents: number, maxAcc: number): string {
  if (accidents <= 0) return '#F1F5F9';
  const ratio = accidents / Math.max(maxAcc, 1);
  if (ratio > 0.6) return '#1745bb';
  if (ratio > 0.35) return '#447bfa';
  if (ratio > 0.18) return '#88b9ff';
  if (ratio > 0.08) return '#b8d6ff';
  return '#dceaff';
}

function Regions({
  filters,
  setFilters,
}: {
  filters: GlobalFilters;
  setFilters: React.Dispatch<React.SetStateAction<GlobalFilters>>;
}) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const geoLayerRef = useRef<L.GeoJSON | null>(null);
  const pointsLayerRef = useRef<L.LayerGroup | null>(null);
  const [showPoints, setShowPoints] = useState(true);

  const depsQ = useDepartments(filters);
  const geoQ = useQuery({
    queryKey: ['map-geojson'],
    queryFn: () => apiGet<GeoJSON.FeatureCollection>('/api/map/geojson'),
    staleTime: Infinity,
  });

  const pointsQs = toQueryString({
    dep_code: filters.dep_code,
    com_code: filters.com_code,
    date_from: filters.date_from,
    date_to: filters.date_to,
    grav: filters.grav,
    limit: filters.dep_code ? 1500 : 600,
  });

  const pointsQ = useQuery({
    queryKey: ['map-points', pointsQs],
    queryFn: () => apiGet<MapPointsResp>(`/api/map/points${pointsQs}`),
    enabled: showPoints,
  });

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, { zoomSnap: 0.1, preferCanvas: true, zoomAnimation: false });
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(mapContainerRef.current);
    map.fitBounds(
      [
        [41.3, -5.25],
        [51.15, 9.65],
      ],
      { animate: false },
    );
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 18,
    }).addTo(map);
    pointsLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update GeoJSON choropleth layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !geoQ.data || !depsQ.data) return;

    if (geoLayerRef.current) {
      geoLayerRef.current.remove();
    }

    const statsMap = new Map(depsQ.data.map((d) => [d.dep_code, d]));
    const maxAcc = Math.max(1, ...depsQ.data.map((d) => d.accidents));

    const layer = L.geoJSON(geoQ.data, {
      style: (feature) => {
        const code = (feature?.properties as any)?.code || '';
        const st = statsMap.get(code);
        const isSelected = filters.dep_code === code;
        return {
          fillColor: getChoroplethColor(st?.accidents || 0, maxAcc),
          weight: isSelected ? 2.5 : 1,
          opacity: 1,
          color: isSelected ? '#DC2626' : '#64748B',
          fillOpacity: 0.72,
        };
      },
      onEachFeature: (feature, lyr) => {
        const code = (feature.properties as any)?.code || '';
        const nom = (feature.properties as any)?.nom || code;
        const st = statsMap.get(code);
        lyr.bindTooltip(
          `<div style="font-size:12px">
            <strong>${code} — ${nom}</strong><br/>
            ${t('Accidents')} <b>${(st?.accidents || 0).toLocaleString(locale)}</b> (${t('Rank')} #${st?.rank || '-'})<br/>
            ${t('Fatal')} <b>${st?.fatal_accidents || 0}</b> · ${t('Severe rate')} <b>${st?.severity_rate_pct || 0}%</b>
          </div>`,
          { sticky: true },
        );
        lyr.on('click', () => {
          setFilters((f) => ({ ...f, dep_code: code, com_code: '' }));
          if ((lyr as L.Polygon).getBounds) {
            map.fitBounds((lyr as L.Polygon).getBounds(), { padding: [20, 20] });
          }
        });
      },
    }).addTo(map);

    const selected = geoQ.data.features.find((f) => f.properties?.code === filters.dep_code);
    if (selected) map.fitBounds(L.geoJSON(selected).getBounds(), { padding: [20, 20], animate: false });
    else
      map.fitBounds(
        [
          [41.3, -5.25],
          [51.15, 9.65],
        ],
        { animate: false },
      );
    geoLayerRef.current = layer;
  }, [geoQ.data, depsQ.data, filters.dep_code, setFilters]);

  // Update GPS accident points
  useEffect(() => {
    const grp = pointsLayerRef.current;
    if (!grp) return;
    grp.clearLayers();
    if (!showPoints || !pointsQ.data) return;

    const sevColor = (g: number) => (g === 2 ? '#DC2626' : g === 3 ? '#F59E0B' : '#2563EB');

    pointsQ.data.points.forEach((pt) => {
      const marker = L.circleMarker([pt.lat, pt.long], {
        radius: pt.max_grav === 2 ? 5.5 : 4,
        color: sevColor(pt.max_grav),
        fillColor: sevColor(pt.max_grav),
        fillOpacity: 0.75,
        weight: 1,
      });
      const popup = document.createElement('div');
      popup.style.whiteSpace = 'pre-line';
      popup.textContent = [
        `#${pt.num_acc} · ${pt.severity_label}`,
        pt.date + ' ' + pt.hrmn,
        pt.city_name + ' (' + pt.dep_code + ')',
        pt.adr,
      ].join('\n');
      marker.bindPopup(popup);
      marker.addTo(grp);
    });
  }, [pointsQ.data, showPoints]);

  return (
    <div className="region-view">
      <div ref={mapContainerRef} className="region-host" />
      <div className="region-controls">
        <label>
          <input type="checkbox" checked={showPoints} onChange={(e) => setShowPoints(e.target.checked)} />{' '}
          {t('GPS markers')}
        </label>
        <span className="pin-key">
          <i />
          {t('Fatal')}
          <i />
          {t('Hospitalized')}
          <i />
          {t('Minor')}
        </span>
        <span className="region-scale">
          {t('Low')}
          <i />
          {t('High')}
        </span>
      </div>
      {showPoints && pointsQ.data && (
        <p>
          {fmt(pointsQ.data.returned)} {t('of')} {fmt(pointsQ.data.total_matching)}{' '}
          {t('valid locations shown, ordered by severity code and date.')}
        </p>
      )}
    </div>
  );
}

const fmt = (n: number) => n.toLocaleString(locale);
const time = (h: number) => String(h).padStart(2, '0') + ':00';
function useDepartments({ date_from, date_to, grav, atm, catr }: GlobalFilters) {
  const qs = toQueryString({ date_from, date_to, grav, atm, catr });
  return useQuery({
    queryKey: ['map-deps', qs],
    queryFn: () => apiGet<DepMapRow[]>('/api/map/departments' + qs),
  });
}

function HeatExplorer({ filters }: { filters: GlobalFilters }) {
  const [hour, setHour] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [visible, setVisible] = useState(Array<number>(24).fill(0));
  const [radius, setRadius] = useState(() => (window.innerWidth < 640 ? 8 : 11));
  const points = useDensity(filters);
  const max = Math.max(...visible, 1);
  const sum = visible.reduce((a, b) => a + b, 0);
  const current = hour === null ? sum : visible[hour];
  function select(value: number | null) {
    setPlaying(false);
    setHour(value);
  }
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setHour((h) => ((h ?? -1) + 1) % 24), 1250);
    return () => window.clearInterval(id);
  }, [playing]);
  return (
    <>
      <div className="field">
        <DensityMap {...{ filters, hour, radius }} onVisible={setVisible} />
        {points.data && points.data.length > 0 && (
          <div className="view-count">
            <b>{fmt(current)}</b> {t('in view')}
            {hour !== null && (
              <span>
                {time(hour)} – {time(hour + 1)}
              </span>
            )}
          </div>
        )}
      </div>
      <div className="time-deck">
        <div className="time-caption">
          <span>
            <Clock3 size={16} />
            {t('Time of day')}
          </span>
          <button aria-pressed={hour === null} onClick={() => select(null)}>
            {t('All hours')}
          </button>
          <label>
            <SlidersHorizontal size={14} />
            {t('Radius')}
            <input
              aria-label={t('Heat radius in pixels')}
              type="range"
              min="6"
              max="32"
              value={radius}
              onChange={(e) => setRadius(+e.target.value)}
            />
            <output>{radius}px</output>
          </label>
        </div>
        <div className="time-track">
          <button
            className="play"
            disabled={!points.data?.length}
            aria-label={playing ? t('Pause hourly playback') : t('Play hourly playback')}
            onClick={() => {
              if (!playing) setHour((h) => (h === null ? 0 : (h + 1) % 24));
              setPlaying((v) => !v);
            }}
          >
            {playing ? <Pause /> : <Play />}
          </button>
          <div className="hour-buttons" role="group" aria-label={t('Hourly accident totals in view')}>
            {visible.map((n, h) => (
              <button
                key={h}
                title={time(h) + ' · ' + fmt(n) + t(' accidents')}
                aria-label={time(h) + ', ' + n + t(' accidents')}
                aria-pressed={hour === h}
                onClick={() => select(h)}
              >
                <i style={{ height: Math.max(2, Math.round((34 * n) / max)) + 'px' }} />
                <span>{String(h).padStart(2, '0')}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

export function MapPage({
  filters,
  setFilters,
}: {
  filters: GlobalFilters;
  setFilters: React.Dispatch<React.SetStateAction<GlobalFilters>>;
}) {
  const [params, setParams] = useSearchParams();
  const heat = params.get('layer') !== 'departments';
  const [search, setSearch] = useState('');
  const deps = useDepartments(filters);
  const geoCount = useDensity(filters);
  const select = (code: string) => setFilters((f) => ({ ...f, dep_code: code, com_code: '' }));
  const clean = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  const rows = deps.data?.filter((r) => clean(r.dep_code + ' ' + r.dep_name).includes(clean(search)));
  const max = Math.max(1, deps.data?.[0]?.accidents ?? 1);
  return (
    <div className="atlas">
      <div className="atlas-main panel">
        <div className="atlas-head">
          <div className="segmented">
            <button aria-pressed={heat} onClick={() => setParams({})}>
              <Flame />
              {t('Heatmap')}
            </button>
            <button aria-pressed={!heat} onClick={() => setParams({ layer: 'departments' })}>
              <MapIcon />
              {t('Departments')}
            </button>
          </div>
          <div className="chart-picker">
            <select
              aria-label={t('Map area')}
              value={filters.dep_code}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">{t('France')}</option>
              {[true, false].map((overseas) => (
                <optgroup key={String(overseas)} label={overseas ? t('Overseas') : t('Metropolitan France')}>
                  {deps.data
                    ?.filter((d) => Boolean(d.is_overseas) === overseas)
                    .sort((a, b) => a.dep_code.localeCompare(b.dep_code))
                    .map((d) => (
                      <option key={d.dep_code} value={d.dep_code}>
                        {d.dep_code} · {d.dep_name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <ChevronDown size={14} />
          </div>
        </div>
        {heat ? (
          <HeatExplorer filters={filters} key={toQueryString(filters)} />
        ) : (
          <Regions {...{ filters, setFilters }} />
        )}
      </div>
      <section className="panel places">
        <h2>{t('Department rankings')}</h2>
        <p>{t('Accidents across all hours')}</p>
        <label>
          <Search size={16} />
          <input
            type="search"
            value={search}
            placeholder={t('Name or code')}
            aria-label={t('Search departments')}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <div className="places-list">
          {deps.isLoading ? (
            <LoadingSkeleton />
          ) : deps.isError ? (
            <ErrorState message={t('Departments unavailable')} onRetry={() => deps.refetch()} />
          ) : !rows?.length ? (
            <p>{t('No matching department')}</p>
          ) : (
            rows.map((d) => (
              <button
                key={d.dep_code}
                aria-pressed={filters.dep_code === d.dep_code}
                onClick={() => select(d.dep_code === filters.dep_code ? '' : d.dep_code)}
              >
                <span>{d.dep_code}</span>
                <div>
                  <strong>{d.dep_name}</strong>
                  <b>{fmt(d.accidents)}</b>
                  <i>
                    <i style={{ width: (100 * d.accidents) / max + '%' }} />
                  </i>
                  <small>
                    {fmt(d.fatal_accidents)} {t('fatal ·')} {d.severity_rate_pct}
                    {t('% serious or fatal')}
                  </small>
                </div>
              </button>
            ))
          )}
        </div>
      </section>
      <p className="atlas-note">
        {heat && geoCount.data && (
          <strong>
            {fmt(geoCount.data.length)} {t('geolocated accidents across all hours.')}{' '}
          </strong>
        )}
        {heat
          ? t(
              'Colour shows relative density at the current zoom and radius. Press play to compare hours across the selected dates.',
            )
          : t('Shading reflects accident counts by department. Select a department to focus the map.')}{' '}
        {t('Counts are not adjusted for traffic or population.')}
      </p>
    </div>
  );
}

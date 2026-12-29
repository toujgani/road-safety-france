import { t } from '../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { useQuery } from '@tanstack/react-query';
import { LocateFixed, Map as MapIcon, Minus, Plus } from 'lucide-react';
import { apiGet, GlobalFilters, toQueryString } from '../api/client';
import { drawDensity, EventPoint } from './density';

const places: [string, number, number, number][] = [
  ['Paris', 48.86, 2.35, 0],
  ['Lyon', 45.76, 4.84, 0],
  ['Marseille', 43.3, 5.37, 0],
  ['Bordeaux', 44.84, -0.58, 0],
  ['Nantes', 47.22, -1.55, 0],
  ['Lille', 50.63, 3.06, 0],
  ['Strasbourg', 48.58, 7.75, 0],
  ['Toulouse', 43.6, 1.44, 0],
  ['Nice', 43.71, 7.26, 6],
  ['Brest', 48.39, -4.49, 5],
  ['Rennes', 48.11, -1.68, 6],
  ['Dijon', 47.32, 5.04, 6],
  ['Tours', 47.39, 0.69, 6],
  ['Rouen', 49.44, 1.1, 6],
  ['Clermont-Ferrand', 45.78, 3.08, 7],
  ['Ajaccio', 41.92, 8.74, 5],
  ['Montpellier', 43.61, 3.88, 7],
  ['Limoges', 45.83, 1.26, 5.5],
  ['Nancy', 48.69, 6.18, 7],
  ['Grenoble', 45.19, 5.72, 7],
  ['Reims', 49.26, 4.03, 6],
  ['Poitiers', 46.58, 0.34, 7],
  ['Orléans', 47.9, 1.91, 7],
  ['Saint-Denis', -20.88, 55.45, 0],
  ['Fort-de-France', 14.61, -61.07, 0],
  ['Cayenne', 4.94, -52.33, 0],
  ['Pointe-à-Pitre', 16.24, -61.53, 0],
  ['Mamoudzou', -12.78, 45.23, 0],
  ['Nouméa', -22.27, 166.45, 0],
];
const metro: L.LatLngBoundsExpression = [
  [41.3, -5.25],
  [51.15, 9.65],
];

export function useDensity(filters: GlobalFilters) {
  const qs = toQueryString(filters);
  return useQuery({
    queryKey: ['density', qs],
    queryFn: () => apiGet<EventPoint[]>('/api/map/density' + qs),
    gcTime: 90000,
    staleTime: 90000,
    retry: 1,
    structuralSharing: false,
  });
}

export function DensityLegend() {
  return (
    <div className="density-scale">
      {t('Low')}
      <i />
      {t('High')}
    </div>
  );
}

export function DensityMap({
  filters,
  compact = false,
  hour = null,
  radius = 14,
  onVisible,
}: {
  filters: GlobalFilters;
  compact?: boolean;
  hour?: number | null;
  radius?: number;
  onVisible?: (counts: number[]) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const paintRef = useRef<() => void>(() => {});
  const lastHour = useRef(hour);
  const lastRadius = useRef(radius);
  const [map, setMap] = useState<L.Map>();
  const [streets, setStreets] = useState(false);
  const [tileError, setTileError] = useState(false);
  const points = useDensity(filters);
  const geo = useQuery({
    queryKey: ['map-geojson'],
    queryFn: () => apiGet<GeoJSON.FeatureCollection>('/api/map/geojson'),
    staleTime: Infinity,
  });
  const selected = filters.dep_code;
  const city = filters.com_code;

  useEffect(() => {
    if (!host.current) return;
    const m = L.map(host.current, {
      zoomSnap: 0.1,
      zoomDelta: 1,
      zoomControl: false,
      attributionControl: !compact,
      minZoom: 2,
      maxZoom: 18,
      dragging: !compact,
      keyboard: !compact,
      touchZoom: !compact,
      scrollWheelZoom: !compact,
      doubleClickZoom: !compact,
      boxZoom: !compact,
      zoomAnimation: false,
      fadeAnimation: false,
      markerZoomAnimation: false,
    });
    m.attributionControl?.setPrefix(false);
    m.createPane('intensity').style.zIndex = '425';
    m.fitBounds(metro, { animate: false });
    setMap(m);
    return () => {
      m.remove();
    };
  }, [compact]);

  const fit = useCallback(() => {
    if (!map) return;
    let bounds: L.LatLngBoundsExpression = metro;
    if (selected || city) {
      const feature = geo.data?.features.find((f) => f.properties?.code === selected);
      if (feature) bounds = L.geoJSON(feature).getBounds();
      if ((city || !feature) && points.data?.length) {
        const extent = L.latLngBounds([]);
        for (const [y, x] of points.data) extent.extend([y, x]);
        bounds = extent;
      }
    }
    map.fitBounds(bounds, {
      padding: [compact ? 10 : 26, compact ? 8 : 34],
      maxZoom: city ? 14 : 12,
      animate: false,
    });
  }, [map, compact, selected, city, geo.data, points.data]);

  useEffect(() => {
    if (!map) return;
    fit();
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
      fit();
    });
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map, fit, compact]);

  useEffect(() => {
    if (!map || !geo.data) return;
    const shapes = L.geoJSON(geo.data, {
      interactive: false,
      style: (f) => ({
        stroke: true,
        color: f?.properties?.code === selected ? '#d8eeff' : '#476291',
        weight: f?.properties?.code === selected ? 1.7 : 0.8,
        opacity: 0.86,
        fillColor: '#1c3658',
        fillOpacity: streets ? 0.05 : 0.8,
      }),
    }).addTo(map);
    return () => {
      shapes.remove();
    };
  }, [map, geo.data, selected, streets]);

  useEffect(() => {
    if (!map || !streets) return;
    setTileError(false);
    const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      className: 'night-roads',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 18,
    })
      .on('tileerror', () => setTileError(true))
      .addTo(map);
    return () => {
      layer.remove();
    };
  }, [map, streets]);

  useEffect(() => {
    if (!map) return;
    const labels = L.layerGroup().addTo(map);
    const render = () => {
      labels.clearLayers();
      const used: L.Bounds[] = [];
      const size = map.getSize();
      for (const [name, y, x, zoom] of places) {
        if (map.getZoom() < zoom || (compact && zoom > 0)) continue;
        const at = map.latLngToContainerPoint([y, x]);
        if (at.x < 0 || at.y < 0 || at.x > size.x || at.y > size.y) continue;
        const width = 12 + name.length * (compact ? 5.8 : 6.8);
        const right = L.bounds([at.x - 5, at.y - 9], [at.x + width, at.y + 9]);
        const left = L.bounds([at.x - width, at.y - 9], [at.x + 5, at.y + 9]);
        const box = [right, left].find(
          (b) => b.min!.x > 3 && b.max!.x < size.x - 3 && !used.some((other) => other.intersects(b)),
        );
        if (!box) continue;
        used.push(box);
        L.marker([y, x], {
          interactive: false,
          keyboard: false,
          icon: L.divIcon({
            className: box === left ? 'city-pin flip' : 'city-pin',
            iconSize: [0, 0],
            html: '<span>' + name + '</span>',
          }),
        }).addTo(labels);
      }
    };
    render();
    map.on('moveend resize', render);
    return () => {
      map.off('moveend resize', render);
      labels.remove();
    };
  }, [map, compact]);

  useEffect(() => {
    if (!map || !points.data) return;
    const pane = map.getPane('intensity')!;
    const canvas = L.DomUtil.create('canvas', 'heat-field', pane);
    const prior = L.DomUtil.create('canvas', 'heat-field previous-frame', pane);
    const events = points.data;
    const paint = () => {
      const visible = drawDensity(canvas, map, events, lastHour.current, lastRadius.current);
      onVisible?.(visible);
    };
    paintRef.current = () => {
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches && canvas.width > 0) {
        prior.width = canvas.width;
        prior.height = canvas.height;
        prior.style.width = canvas.style.width;
        prior.style.height = canvas.style.height;
        L.DomUtil.setPosition(prior, L.DomUtil.getPosition(canvas));
        prior.getContext('2d')!.drawImage(canvas, 0, 0);
        prior.getAnimations().forEach((a) => a.cancel());
        prior.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: 'ease-out' });
      }
      paint();
    };
    paint();
    map.on('moveend resize', paint);
    return () => {
      map.off('moveend resize', paint);
      canvas.remove();
      prior.remove();
      paintRef.current = () => {};
    };
  }, [map, points.data, onVisible]);

  useEffect(() => {
    if (hour === lastHour.current && radius === lastRadius.current) return;
    lastHour.current = hour;
    lastRadius.current = radius;
    paintRef.current();
  }, [hour, radius]);

  return (
    <div className={'density-view' + (compact ? ' compact' : '')}>
      <div className="heat-host" ref={host} role="region" aria-label={t('Accident density map')} />
      {points.isError || geo.isError ? (
        <div className="heat-message">
          {t('Map unavailable')}{' '}
          {!compact && (
            <button
              onClick={() => {
                points.refetch();
                geo.refetch();
              }}
            >
              {t('Retry')}
            </button>
          )}
        </div>
      ) : !points.data || !geo.data ? (
        <div className="heat-message">{t('Loading map…')}</div>
      ) : !points.data.length ? (
        <div className="heat-message">{t('No geolocated accidents')}</div>
      ) : null}
      {!compact && (
        <>
          <div className="atlas-zoom">
            <button aria-label={t('Zoom in')} onClick={() => map?.zoomIn()}>
              <Plus />
            </button>
            <button aria-label={t('Zoom out')} onClick={() => map?.zoomOut()}>
              <Minus />
            </button>
            <button aria-label={t('Recenter map')} title={t('Recenter')} onClick={fit}>
              <LocateFixed />
            </button>
          </div>
          <button className="street-switch" aria-pressed={streets} onClick={() => setStreets(!streets)}>
            <MapIcon size={14} />
            {t('Streets')}
          </button>
          {streets && tileError && (
            <span className="tile-error">{t('Some street tiles are unavailable.')}</span>
          )}
          <div className="scale-box">
            <DensityLegend />
          </div>
        </>
      )}
    </div>
  );
}

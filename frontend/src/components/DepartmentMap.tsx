import { t, locale } from '../i18n';
import { useMemo, useState, lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Expand, Layers, Flame } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { apiGet, GlobalFilters, toQueryString } from '../api/client';
import { Card, ErrorState, LoadingSkeleton } from './UiBlocks';

const HeatPreview = lazy(() => import('./DensityMap').then((m) => ({ default: m.DensityMap })));

interface Row {
  dep_code: string;
  dep_name: string;
  accidents: number;
}
const colors = ['#dceaff', '#b8d6ff', '#88b9ff', '#5394fb', '#296af1', '#1745bb'];
const cities = [
  ['Paris', 2.35, 48.86],
  ['Lyon', 4.84, 45.76],
  ['Marseille', 5.37, 43.3],
  ['Bordeaux', -0.58, 44.84],
  ['Nantes', -1.55, 47.22],
  ['Lille', 3.06, 50.63],
] as const;

// Equirectangular projection with longitude scaled at the latitude of central France.
const project = ([lon, lat]: number[]) => [(lon + 5.3) * 18 + 18, (51.3 - lat) * 26 + 3];
function outline(shape: GeoJSON.Polygon | GeoJSON.MultiPolygon) {
  const rings = shape.type === 'Polygon' ? shape.coordinates : shape.coordinates.flat();
  return rings
    .map(
      (ring) =>
        'M' +
        ring
          .map((p) =>
            project(p)
              .map((n) => n.toFixed(1))
              .join(','),
          )
          .join('L') +
        'Z',
    )
    .join('');
}

export function DepartmentMap({
  filters,
  onSelect,
}: {
  filters: GlobalFilters;
  onSelect: (code: string) => void;
}) {
  const [heat, setHeat] = useState(true);
  const [hover, setHover] = useState('');
  const { date_from, date_to, grav, atm, catr } = filters;
  const qs = toQueryString({ date_from, date_to, grav, atm, catr });
  const geo = useQuery({
    queryKey: ['map-geojson'],
    queryFn: () => apiGet<GeoJSON.FeatureCollection>('/api/map/geojson'),
    staleTime: Infinity,
  });
  const deps = useQuery({
    enabled: !heat,
    queryKey: ['map-deps', qs],
    queryFn: () => apiGet<Row[]>('/api/map/departments' + qs),
  });
  const paths = useMemo(
    () =>
      heat
        ? undefined
        : geo.data?.features.flatMap(({ properties, geometry }) => {
            const code = String(properties?.code);
            if (code.length !== 2 || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon'))
              return [];
            return [{ code, path: outline(geometry) }];
          }),
    [geo.data, heat],
  );
  const stats = new Map(deps.data?.map((r) => [r.dep_code, r]));
  const active = stats.get(hover || filters.dep_code);
  const values = (deps.data || [])
    .filter((d) => d.dep_code.length === 2 && d.accidents > 0)
    .map((d) => d.accidents)
    .sort((a, b) => a - b);
  const limits = colors.slice(1).map((_, i) => values[Math.floor((values.length * (i + 1)) / colors.length)]);
  const choose = (code: string) => onSelect(filters.dep_code === code ? '' : code);
  if (heat)
    return (
      <section className="density-preview">
        <div className="preview-head">
          <h3>
            <Flame size={18} />
            {t('Accident density')}
          </h3>
          <button onClick={() => setHeat(false)} title={t('Switch to departments')}>
            <Layers size={14} />
            {t('Departments')}
          </button>
        </div>
        <Link className="preview-map" to="/map" aria-label={t('Open accident heatmap')}>
          <Suspense fallback={<div className="heat-message">{t('Loading map…')}</div>}>
            <HeatPreview filters={filters} radius={6} compact />
          </Suspense>
        </Link>
        <div className="preview-bottom">
          <div className="density-scale">
            {t('Low')}
            <i />
            {t('High')}
          </div>
          <Link to="/map">
            {t('Explore map')} <ArrowUpRight size={15} />
          </Link>
        </div>
      </section>
    );
  return (
    <Card
      title={t('By department')}
      className="map-panel"
      right={
        <div className="flex gap-2">
          <button
            className="icon-btn"
            title={t('Show heatmap')}
            aria-label={t('Show heatmap')}
            onClick={() => setHeat(true)}
          >
            <Flame />
          </button>
          <Link
            className="icon-btn"
            aria-label={t('Open geographic map')}
            title={t('Open geographic map')}
            to="/map?layer=departments"
          >
            <Expand />
          </Link>
        </div>
      }
    >
      {geo.isError || deps.isError ? (
        <ErrorState
          message={t('Map unavailable')}
          onRetry={() => {
            geo.refetch();
            deps.refetch();
          }}
        />
      ) : !paths || !deps.data ? (
        <LoadingSkeleton />
      ) : (
        <div className="mini-map">
          <svg
            viewBox="0 0 310 264"
            role="group"
            aria-label={t('Metropolitan France. Select a department to filter.')}
          >
            {paths.map(({ code, path }) => {
              const row = stats.get(code);
              if (!row) return null;
              const shade = limits.filter((v) => row.accidents >= v).length;
              return (
                <path
                  key={code}
                  d={path}
                  role="button"
                  tabIndex={0}
                  aria-label={row.dep_name + ', ' + row.accidents + t(' accidents')}
                  aria-pressed={code === filters.dep_code}
                  fill={row.accidents ? colors[shade] : '#e6eaf1'}
                  fillRule="evenodd"
                  onPointerEnter={() => setHover(code)}
                  onPointerLeave={() => setHover('')}
                  onFocus={() => setHover(code)}
                  onBlur={() => setHover('')}
                  onClick={() => choose(code)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      choose(code);
                    }
                  }}
                />
              );
            })}
            <g pointerEvents="none">
              {cities.map(([city, lon, lat]) => {
                const [x, y] = project([lon, lat]);
                return (
                  <g key={city} transform={`translate(${x} ${y})`}>
                    <circle r="2.6" fill="#142951" stroke="white" strokeWidth="1.2" />
                    <text x="5" y="3">
                      {city}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
          {active && (
            <div className="map-tip">
              {active.dep_name} · {active.accidents.toLocaleString(locale)} {t('accidents')}
            </div>
          )}
          <div className="scale">
            {t('Low')}
            {colors.map((color, i) => (
              <i
                key={color}
                style={{ background: color }}
                title={i === 0 ? t('Lowest volume') : t('From ') + limits[i - 1] + t(' accidents')}
              />
            ))}
            {t('High')}
          </div>
        </div>
      )}
    </Card>
  );
}

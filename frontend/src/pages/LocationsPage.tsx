import { t, locale } from '../i18n';
import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building2, Clock, Flame, Search, ShieldAlert, Users } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiGet, GlobalFilters, toQueryString } from '../api/client';
import {
  Card,
  ErrorState,
  HeatmapRow,
  KpiCard,
  LoadingSkeleton,
  WeekdayHourHeatmap,
} from '../components/UiBlocks';

interface LocationAnalyticsResp {
  scope: 'city' | 'department';
  entity: {
    dep_code: string;
    dep_name: string;
    com_code?: string;
    city_name?: string;
    population?: number | null;
    region_name?: string;
  };
  summary: {
    total_accidents: number;
    total_vehicles: number;
    total_users: number;
    fatal_accidents: number;
    fatal_users: number;
    serious_injuries: number;
    severe_accidents: number;
    most_dangerous_hour: { heure: number; label: string; accidents: number } | null;
    most_dangerous_weekday: { jour_semaine: number; label: string; accidents: number } | null;
  };
  hourly_24: Array<{
    heure: number;
    label: string;
    accidents: number;
    fatal_accidents: number;
    severe_accidents: number;
    is_peak: boolean;
  }>;
  heatmap: HeatmapRow[];
  by_weekday: Array<{ jour_semaine: number; label: string; accidents: number }>;
  by_month: Array<{ mois: number; label: string; accidents: number; severe_accidents: number }>;
  severity_distribution: Array<{ code: number; label: string; count: number }>;
  road_conditions: Array<{ label: string; count: number }>;
  vehicle_categories: Array<{ code: number; label: string; count: number }>;
  top_cities?: Array<{ com_code: string; city_name: string; accidents: number; fatal_accidents: number }>;
}

export function LocationsPage({
  filters,
  setFilters,
}: {
  filters: GlobalFilters;
  setFilters: React.Dispatch<React.SetStateAction<GlobalFilters>>;
}) {
  const [mode, setMode] = useState<'city' | 'department'>(filters.com_code ? 'city' : 'department');
  const [selectedDep, setSelectedDep] = useState(filters.dep_code || '75');
  const [selectedCom, setSelectedCom] = useState(filters.com_code);
  const [citySearch, setCitySearch] = useState('');
  const [compareCom, setCompareCom] = useState('');

  useEffect(() => {
    if (filters.com_code) {
      setMode('city');
      setSelectedCom(filters.com_code);
      if (filters.dep_code) setSelectedDep(filters.dep_code);
    } else {
      setSelectedDep(filters.dep_code || '75');
      setSelectedCom('');
    }
    setCitySearch('');
    setCompareCom('');
  }, [filters.com_code, filters.dep_code]);

  const optionsQ = useQuery({
    queryKey: ['filter-options'],
    queryFn: () =>
      apiGet<{ departments: Array<{ dep_code: string; dep_name: string; accident_count: number }> }>(
        '/api/filters/options',
      ),
  });

  const citiesQ = useQuery({
    queryKey: ['cities-search-page', citySearch, selectedDep, mode],
    queryFn: () =>
      apiGet<
        Array<{
          com_code: string;
          city_name: string;
          dep_code: string;
          dep_name: string;
          accident_count: number;
        }>
      >(
        `/api/cities/search?q=${encodeURIComponent(citySearch)}&dep_code=${mode === 'city' && !citySearch ? encodeURIComponent(selectedDep) : ''}&limit=40`,
      ),
  });

  const qs = toQueryString({
    date_from: filters.date_from,
    date_to: filters.date_to,
    grav: filters.grav,
    atm: filters.atm,
    catr: filters.catr,
  });

  const targetUrl =
    mode === 'city'
      ? `/api/analytics/city/${encodeURIComponent(selectedCom)}${qs}`
      : `/api/analytics/department/${encodeURIComponent(selectedDep)}${qs}`;

  const mainQ = useQuery({
    queryKey: ['location-analytics', mode, selectedCom, selectedDep, qs],
    queryFn: () => apiGet<LocationAnalyticsResp>(targetUrl),
    enabled: mode === 'department' || !!selectedCom,
  });

  const compareQ = useQuery({
    queryKey: ['location-compare', compareCom, qs],
    queryFn: () =>
      apiGet<LocationAnalyticsResp>(`/api/analytics/city/${encodeURIComponent(compareCom)}${qs}`),
    enabled: mode === 'city' && compareCom.trim().length > 0,
  });

  const data = mainQ.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 p-1 text-xs">
          <button
            onClick={() => setMode('city')}
            className={`rounded-md px-3 py-1.5 font-medium ${
              mode === 'city' ? 'bg-[#285ff2] text-white' : 'text-[#64748B]'
            }`}
          >
            {t('City (Commune)')}
          </button>
          <button
            onClick={() => {
              setMode('department');
              if (filters.com_code) setFilters((f) => ({ ...f, dep_code: selectedDep, com_code: '' }));
            }}
            className={`rounded-md px-3 py-1.5 font-medium ${
              mode === 'department' ? 'bg-[#285ff2] text-white' : 'text-[#64748B]'
            }`}
          >
            {t('Department')}
          </button>
        </div>
      </div>

      {/* Selector Bar */}
      <Card>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div>
            <label className="block text-[11px] font-medium text-[#64748B] mb-1">{t('Department')}</label>
            <select
              value={selectedDep}
              onChange={(e) => {
                const dep = e.target.value;
                setSelectedDep(dep);
                setFilters((f) => ({ ...f, dep_code: dep, com_code: '' }));
              }}
              className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
            >
              {optionsQ.data?.departments.map((d) => (
                <option key={d.dep_code} value={d.dep_code}>
                  {d.dep_code} — {d.dep_name} ({d.accident_count.toLocaleString(locale)} {t('acc.)')}
                </option>
              ))}
            </select>
          </div>

          {mode === 'city' && (
            <>
              <div>
                <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                  {t('Search City / Commune')}
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
                  <input
                    type="text"
                    value={citySearch}
                    onChange={(e) => setCitySearch(e.target.value)}
                    placeholder={t('Type city name (e.g. Lyon, Marseille, Nice)...')}
                    className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 py-2 pl-8 pr-3 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                  {t('Select City (')}
                  {citiesQ.data?.length || 0} {t('shown)')}
                </label>
                <select
                  value={selectedCom}
                  onChange={(e) => {
                    const c = e.target.value;
                    setSelectedCom(c);
                    const found = citiesQ.data?.find((x) => x.com_code === c);
                    setFilters((f) => ({
                      ...f,
                      com_code: c,
                      dep_code: found ? found.dep_code : f.dep_code,
                    }));
                  }}
                  className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
                >
                  <option value="">{t('Choose a city')}</option>
                  {selectedCom && !citiesQ.data?.some((c) => c.com_code === selectedCom) && (
                    <option value={selectedCom}>
                      {data?.entity.city_name} ({selectedCom})
                    </option>
                  )}
                  {citiesQ.data?.map((c) => (
                    <option key={c.com_code} value={c.com_code}>
                      {c.city_name} ({c.com_code}) — {c.accident_count} acc.
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>
      </Card>

      {mainQ.isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : mainQ.error ? (
        <ErrorState message={(mainQ.error as Error).message} />
      ) : data ? (
        <>
          {/* Entity Header & KPIs */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <KpiCard
              label={mode === 'city' ? t('Selected City') : t('Selected Department')}
              value={
                mode === 'city' ? data.entity.city_name || data.entity.com_code || '' : data.entity.dep_name
              }
              subtext={
                mode === 'city'
                  ? `INSEE ${data.entity.com_code} · ${data.entity.dep_name} (${data.entity.dep_code})`
                  : `Code ${data.entity.dep_code} · ${data.entity.region_name || ''}`
              }
              icon={<Building2 className="h-4 w-4" />}
              tone="green"
            />
            <KpiCard
              label={t('Total Accidents')}
              value={data.summary.total_accidents.toLocaleString(locale)}
              subtext={`${data.summary.total_vehicles.toLocaleString(locale)} ${t('vehicles involved')}`}
              icon={<Flame className="h-4 w-4" />}
              tone="info"
            />
            <KpiCard
              label={t('Road Users & Fatalities')}
              value={data.summary.total_users.toLocaleString(locale)}
              subtext={`${data.summary.fatal_users} ${t('killed ·')} ${data.summary.serious_injuries} ${t('Serious injuries')}`}
              icon={<Users className="h-4 w-4" />}
              tone="danger"
            />
            <KpiCard
              label={t('Peak hour')}
              value={data.summary.most_dangerous_hour?.label || 'N/A'}
              subtext={
                data.summary.most_dangerous_hour
                  ? `${data.summary.most_dangerous_hour.accidents} ${t('accidents')}`
                  : undefined
              }
              icon={<Clock className="h-4 w-4" />}
              tone="warning"
            />
            <KpiCard
              label={t('Peak weekday')}
              value={data.summary.most_dangerous_weekday?.label || 'N/A'}
              subtext={
                data.summary.most_dangerous_weekday
                  ? `${data.summary.most_dangerous_weekday.accidents} ${t('accidents')}`
                  : undefined
              }
              icon={<ShieldAlert className="h-4 w-4" />}
              tone="danger"
            />
          </div>

          {/* MOST IMPORTANT FEATURE: 24-Hour Interactive Chart */}
          <Card
            title={`${t('24-Hour Accident Profile (00:00 – 23:00) —')} ${
              mode === 'city' ? data.entity.city_name : data.entity.dep_name
            }`}
            subtitle={t('Red marks the hours with the most accidents.')}
          >
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.hourly_24}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10 }}
                    interval={0}
                    angle={-35}
                    textAnchor="end"
                    height={45}
                  />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="accidents" name={t('Accidents')} radius={[4, 4, 0, 0]}>
                    {data.hourly_24.map((entry) => (
                      <Cell key={entry.heure} fill={entry.is_peak ? '#DC2626' : '#447bfa'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* 7x24 Weekday x Hour Heatmap */}
          <Card
            title={t('Weekday × Hour Accident Heatmap (00:00 – 23:00)')}
            subtitle={t(
              'Rows = Days of week · Columns = Hours · Darker green indicates higher accident concentration',
            )}
          >
            <WeekdayHourHeatmap rows={data.heatmap} />
          </Card>

          {/* Monthly, Severity, Vehicles, Road Conditions */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card title={t('Monthly Accident Trend')}>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.by_month}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="accidents" name={t('Total')} fill="#285ff2" radius={[3, 3, 0, 0]} />
                    <Bar
                      dataKey="severe_accidents"
                      name={t('Severe/Fatal')}
                      fill="#DC2626"
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card title={t('Most Represented Vehicle Categories')}>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.vehicle_categories} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis type="category" dataKey="label" width={140} tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="count" name={t('Vehicles')} fill="#2563EB" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card title={t('Severity & Frequent Road Conditions')}>
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {data.severity_distribution.map((s) => (
                    <div
                      key={s.code}
                      className="rounded-lg border border-[#E2E8F0] dark:border-slate-700 p-3"
                    >
                      <div className="text-[#64748B]">{s.label}</div>
                      <div className="mt-1 text-lg font-bold">{s.count.toLocaleString(locale)}</div>
                    </div>
                  ))}
                </div>
                <div>
                  <h4 className="font-semibold mb-2">{t('Most Frequent Road & Weather Conditions')}</h4>
                  <div className="space-y-1.5">
                    {data.road_conditions.map((rc, i) => (
                      <div
                        key={i}
                        className="flex justify-between rounded bg-slate-50 dark:bg-slate-800 px-3 py-1.5"
                      >
                        <span>{rc.label}</span>
                        <strong>{rc.count.toLocaleString(locale)}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </Card>

            {/* City Comparison or Top Cities in Department */}
            {mode === 'department' && data.top_cities ? (
              <Card
                title={`${t('Top Cities in')} ${data.entity.dep_name}`}
                subtitle={t('Click any city to inspect its 24h profile')}
              >
                <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {data.top_cities.map((c) => (
                    <button
                      key={c.com_code}
                      onClick={() => {
                        setMode('city');
                        setSelectedCom(c.com_code);
                        setFilters((f) => ({ ...f, com_code: c.com_code, dep_code: data.entity.dep_code }));
                      }}
                      className="flex w-full items-center justify-between py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800 px-2 rounded"
                    >
                      <span>
                        <strong>{c.city_name}</strong> <span className="text-[#64748B]">({c.com_code})</span>
                      </span>
                      <span className="font-semibold text-[#285ff2] dark:text-blue-300">
                        {c.accidents.toLocaleString(locale)} {t('acc. (')}
                        {c.fatal_accidents} {t('fatal)')}
                      </span>
                    </button>
                  ))}
                </div>
              </Card>
            ) : (
              <Card
                title={t('Compare With Another City')}
                subtitle={t('Select a city from the current list to compare side by side')}
              >
                <select
                  value={compareCom}
                  onChange={(e) => setCompareCom(e.target.value)}
                  className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs"
                >
                  <option value="">{t('-- Choose a city to compare --')}</option>
                  {citiesQ.data
                    ?.filter((c) => c.com_code !== selectedCom)
                    .map((c) => (
                      <option key={c.com_code} value={c.com_code}>
                        {c.city_name} ({c.com_code}) — {c.accident_count} acc.
                      </option>
                    ))}
                </select>
                {compareQ.data && (
                  <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/40 p-3">
                      <div className="font-bold">{data.entity.city_name}</div>
                      <div>
                        {t('Accidents:')} <strong>{data.summary.total_accidents}</strong>
                      </div>
                      <div>
                        {t('Fatalities:')} <strong>{data.summary.fatal_users}</strong>
                      </div>
                      <div>
                        {t('Peak Hour:')} <strong>{data.summary.most_dangerous_hour?.label}</strong>
                      </div>
                      <div>
                        {t('Peak Day:')} <strong>{data.summary.most_dangerous_weekday?.label}</strong>
                      </div>
                    </div>
                    <div className="rounded-lg bg-blue-50 dark:bg-blue-950/40 p-3">
                      <div className="font-bold">{compareQ.data.entity.city_name}</div>
                      <div>
                        {t('Accidents:')} <strong>{compareQ.data.summary.total_accidents}</strong>
                      </div>
                      <div>
                        {t('Fatalities:')} <strong>{compareQ.data.summary.fatal_users}</strong>
                      </div>
                      <div>
                        {t('Peak Hour:')} <strong>{compareQ.data.summary.most_dangerous_hour?.label}</strong>
                      </div>
                      <div>
                        {t('Peak Day:')}{' '}
                        <strong>{compareQ.data.summary.most_dangerous_weekday?.label}</strong>
                      </div>
                    </div>
                  </div>
                )}
              </Card>
            )}
          </div>
        </>
      ) : null}
    </div>
  );
}

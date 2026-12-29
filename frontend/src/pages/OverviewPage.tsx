import { t, tr, locale, shortLabel } from '../i18n';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Ambulance, Bandage, CarFront, ChevronDown, Clock3, HeartPulse, MapPin, Users } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiGet, GlobalFilters, toQueryString } from '../api/client';
import { Card, EmptyState, ErrorState, LoadingSkeleton } from '../components/UiBlocks';
import { AnimatedValue, useMotion } from '../components/Motion';
import { DepartmentMap } from '../components/DepartmentMap';

interface OverviewResp {
  kpis: {
    total_accidents: number;
    total_vehicles: number;
    total_users: number;
    fatal_accidents: number;
    fatal_users: number;
    serious_injuries: number;
    avg_accidents_per_day: number;
    active_days: number;
    h2_vs_h1_pct: number | null;
    most_dangerous_department: { dep_code: string; dep_name: string; count: number } | null;
    most_dangerous_hour: { heure: number; label: string; count: number } | null;
  };
  charts: {
    daily_evolution: Array<{ date: string; accidents: number; severe_accidents: number }>;
    by_hour: Array<{ heure: number; label: string; accidents: number; severe_accidents: number }>;
    by_weekday: Array<{ jour_semaine: number; label: string; accidents: number; severe_accidents: number }>;
    by_month: Array<{
      mois: number;
      fatal_accidents: number;
      label: string;
      accidents: number;
      severe_accidents: number;
    }>;
    by_severity: Array<{ code: number; label: string; count: number }>;
    by_user_category: Array<{ code: number; label: string; count: number; severe_count: number }>;
    by_weather: Array<{ code: number; label: string; count: number }>;
    top_departments: Array<{
      dep_code: string;
      dep_name: string;
      accidents: number;
      severe_accidents: number;
    }>;
  };
}

type Charts = OverviewResp['charts'];
type Month = Charts['by_month'][number];
const number = (value: number) => value.toLocaleString(locale);
const percent = (value: number, total: number) =>
  (value / total).toLocaleString(locale, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
const blue = '#3068fa';
const amber = '#f39832';
const coral = '#ee5164';
const teal = '#08af90';
const descriptors = [
  { label: 'Total accidents', Icon: CarFront, color: blue, count: (m: Month) => m.accidents },
  {
    label: 'Minor accidents',
    Icon: Bandage,
    color: teal,
    count: (m: Month) => m.accidents - m.severe_accidents,
  },
  {
    label: 'Serious accidents',
    Icon: Ambulance,
    color: amber,
    count: (m: Month) => m.severe_accidents - m.fatal_accidents,
  },
  { label: 'Fatal accidents', Icon: HeartPulse, color: coral, count: (m: Month) => m.fatal_accidents },
];

function Metrics({ months, kpis }: { months: Month[]; kpis: OverviewResp['kpis'] }) {
  const motion = useMotion();
  return (
    <div className="metrics">
      {descriptors.map(({ label, Icon, color, count }, i) => {
        const ink = i === 0 ? '#ffffff' : color;
        const values = months.map((m) => ({ label: m.label, value: count(m) }));
        const total = values.reduce((n, m) => n + m.value, 0);
        return (
          <div className="metric" key={t(String(label))} style={{ '--accent': color } as React.CSSProperties}>
            <div className="metric-name">
              <span>
                <Icon size={19} strokeWidth={1.9} />
              </span>
              {t(String(label))}
            </div>
            <AnimatedValue value={total} />
            <p>
              {i === 0
                ? number(kpis.avg_accidents_per_day) + t(' per active day')
                : i === 3
                  ? number(kpis.fatal_users) + t(' fatalities')
                  : percent(total, kpis.total_accidents) + t(' of accidents')}
            </p>
            {values.length > 1 && total > 0 && (
              <div className="spark" aria-label={t(label) + t(' per month')}>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={values} margin={{ left: 2, right: 2, top: 4, bottom: 1 }}>
                    <defs>
                      <linearGradient id={'spark' + i} x1="0" x2="0" y1="0" y2="1">
                        <stop stopColor={ink} stopOpacity=".26" />
                        <stop offset="100%" stopColor={ink} stopOpacity=".01" />
                      </linearGradient>
                    </defs>
                    <XAxis hide dataKey="label" />
                    <YAxis hide domain={[(min: number) => min * 0.96, 'dataMax']} />
                    <Tooltip
                      allowEscapeViewBox={{ x: true, y: true }}
                      position={{ y: -48 }}
                      cursor={false}
                      content={({ active, payload, label }) =>
                        active && payload?.length ? (
                          <span className="spark-tip">
                            {t(String(label))} · {number(Number(payload[0].value))}
                          </span>
                        ) : null
                      }
                    />
                    <Area
                      dataKey="value"
                      type="monotone"
                      stroke={ink}
                      fill={'url(#spark' + i + ')'}
                      fillOpacity={1}
                      strokeWidth={2}
                      isAnimationActive={motion}
                      animationDuration={640}
                      animationEasing="ease-out"
                      activeDot={{ r: 3 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const tick = { fill: 'var(--muted)', fontSize: 11 };
const axis = { axisLine: false, tickLine: false, tick, tickMargin: 10 };
const grid = <CartesianGrid vertical={false} strokeDasharray="4 4" stroke="var(--edge)" />;
const tip = (
  <Tooltip
    formatter={(v: number) => number(v)}
    cursor={{ stroke: '#95a9c6', fill: '#92a5c720', strokeDasharray: '4 3' }}
  />
);

function ChartPicker({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="chart-picker">
      <select aria-label={t(String(label))} value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {t(o)}
          </option>
        ))}
      </select>
      <ChevronDown size={14} />
    </div>
  );
}

function SeriesKey() {
  return (
    <div className="series-key">
      <span>
        <i style={{ background: blue }} />
        {t('All accidents')}
      </span>
      <span>
        <i style={{ background: coral }} />
        {t('Serious or fatal')}
      </span>
    </div>
  );
}

// The API omits dates with no matching accidents. Include them in each time series.
function dailySeries(charts: Charts, filters: GlobalFilters, weekly: boolean) {
  const dates = new Map(charts.daily_evolution.map((row) => [row.date, row]));
  const rows: { label: string; accidents: number; severe_accidents: number; days: number }[] = [];
  const date = new Date(filters.date_from);
  const last = new Date(filters.date_to);
  const format = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  while (date <= last) {
    const d = dates.get(date.toISOString().slice(0, 10));
    if (!weekly || date.getUTCDay() === 1 || !rows.length) {
      rows.push({ label: format.format(date), accidents: 0, severe_accidents: 0, days: 0 });
    }
    const row = rows[rows.length - 1];
    row.days++;
    row.accidents += d?.accidents ?? 0;
    row.severe_accidents += d?.severe_accidents ?? 0;
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return rows;
}

function Trend({ charts, months, filters }: { charts: Charts; months: Month[]; filters: GlobalFilters }) {
  const motion = useMotion();
  const [period, setPeriod] = useState(months.length < 3 ? 'Daily' : 'Monthly');
  const rows =
    period === 'Monthly'
      ? months.map((m) => ({ ...m, label: shortLabel(m.label) }))
      : dailySeries(charts, filters, period === 'Weekly');
  return (
    <Card
      title={t('Accident trends')}
      className="trend-panel"
      right={
        <ChartPicker
          label={t('Trend interval')}
          value={period}
          onChange={setPeriod}
          options={['Monthly', 'Weekly', 'Daily']}
        />
      }
    >
      <SeriesKey />
      <div className="trend-chart">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            key={period}
            data={rows}
            margin={{ left: 0, top: 10, right: 15, bottom: 6 }}
            accessibilityLayer
          >
            <defs>
              {[blue, coral].map((color, i) => (
                <linearGradient key={color} id={'curve' + i} x1="0" x2="0" y1="0" y2="1">
                  <stop stopColor={color} stopOpacity=".26" />
                  <stop offset="100%" stopColor={color} stopOpacity=".008" />
                </linearGradient>
              ))}
            </defs>
            {grid}
            <XAxis
              {...axis}
              dataKey="label"
              minTickGap={period === 'Monthly' ? 14 : 28}
              interval="preserveStartEnd"
            />
            <YAxis {...axis} width={47} tickFormatter={number} allowDecimals={false} tickCount={7} />
            <Tooltip
              formatter={(v: number) => number(v)}
              labelFormatter={(v, payload) =>
                period === 'Weekly'
                  ? t('From ') + v + ' · ' + payload[0]?.payload.days + tr(' days', ' jours', ' أيام')
                  : v
              }
              cursor={{ stroke: '#9eb1cb', strokeDasharray: '4 4' }}
            />
            {[blue, coral].map((color, i) => (
              <Area
                key={color}
                dataKey={i ? 'severe_accidents' : 'accidents'}
                name={i ? t('Serious or fatal') : t('All accidents')}
                type="monotone"
                strokeWidth={2.45}
                stroke={color}
                fill={'url(#curve' + i + ')'}
                fillOpacity={1}
                dot={rows.length <= 14 ? { r: 3.3, fill: 'var(--paper)', strokeWidth: 2 } : false}
                activeDot={{ r: 5 }}
                isAnimationActive={motion}
                animationDuration={640}
                animationEasing="ease-out"
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

function Volume({ charts, months }: { charts: Charts; months: Month[] }) {
  const motion = useMotion();
  const [mode, setMode] = useState('Hour');
  const rows = mode === 'Hour' ? charts.by_hour : mode === 'Weekday' ? charts.by_weekday : months;
  return (
    <Card
      title={t('Accidents by ' + mode.toLowerCase())}
      right={
        <ChartPicker
          label={t('Group accidents by')}
          value={mode}
          onChange={setMode}
          options={['Hour', 'Weekday', 'Month']}
        />
      }
    >
      <SeriesKey />
      <div className="volume-chart">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            key={mode}
            data={rows}
            margin={{ top: 5, right: 10, bottom: 6 }}
            barGap={2}
            accessibilityLayer
          >
            {grid}
            <XAxis
              {...axis}
              dataKey="label"
              minTickGap={9}
              tickFormatter={(s: string) => (mode === 'Hour' ? s.slice(0, 2) + 'h' : shortLabel(s))}
            />
            <YAxis {...axis} width={47} tickFormatter={number} allowDecimals={false} />
            {tip}
            <Bar
              dataKey="accidents"
              name={t('All accidents')}
              fill={blue}
              radius={[4, 4, 0, 0]}
              maxBarSize={32}
              isAnimationActive={motion}
              animationDuration={640}
              animationEasing="ease-out"
            />
            <Bar
              dataKey="severe_accidents"
              name={t('Serious or fatal')}
              fill={coral}
              radius={[4, 4, 0, 0]}
              maxBarSize={32}
              isAnimationActive={motion}
              animationDuration={640}
              animationEasing="ease-out"
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

const injuryColors: Record<number, string> = { 1: teal, 2: coral, 3: amber, 4: blue };
function Severity({ charts, total }: { charts: Charts; total: number }) {
  const motion = useMotion();
  const rows = [...charts.by_severity].sort((a, b) => b.count - a.count);
  return (
    <Card title={t('Road user injuries')} className="severity">
      <div className="breakdown">
        <div className="wheel">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={rows}
                dataKey="count"
                nameKey="label"
                innerRadius="71%"
                outerRadius="96%"
                startAngle={90}
                endAngle={-270}
                paddingAngle={1.6}
                stroke="none"
                cornerRadius={3}
                isAnimationActive={motion}
                animationDuration={640}
                animationEasing="ease-out"
              >
                {rows.map((r) => (
                  <Cell key={r.code} fill={injuryColors[r.code] || '#94a3b8'} />
                ))}
              </Pie>
              {tip}
            </PieChart>
          </ResponsiveContainer>
          <div className="wheel-label">
            <strong>{number(total)}</strong>
            {t('Road users')}
          </div>
        </div>
        <div className="injury-list">
          {rows.map((r) => (
            <div key={r.code} title={number(r.count) + t(' road users')}>
              <i style={{ background: injuryColors[r.code] }} />
              {r.code === 3 ? t('Hospitalized') : r.label}
              <b>{percent(r.count, total)}</b>
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

export function OverviewPage({
  filters,
  onSelectDepartment,
}: {
  filters: GlobalFilters;
  onSelectDepartment: (code: string) => void;
}) {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['overview', filters],
    queryFn: () => apiGet<OverviewResp>('/api/overview' + toQueryString(filters)),
  });
  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (error) return <ErrorState message={error.message} onRetry={() => refetch()} />;
  if (!data || !data.kpis.total_accidents)
    return <EmptyState message={t('No accident records match the selected filters.')} />;
  const { kpis, charts } = data;
  const months = charts.by_month.filter(
    (m) => m.mois >= Number(filters.date_from.slice(5, 7)) && m.mois <= Number(filters.date_to.slice(5, 7)),
  );
  const peak = kpis.most_dangerous_hour;
  const top = kpis.most_dangerous_department;
  return (
    <div className="dashboard">
      <Metrics months={months} kpis={kpis} />
      <div className="analysis-row">
        <Trend {...{ charts, months, filters }} />
        <DepartmentMap filters={filters} onSelect={onSelectDepartment} />
      </div>
      <div className="analysis-row">
        <Volume {...{ months, charts }} />
        <Severity charts={charts} total={kpis.total_users} />
      </div>
      <div className="fact-strip">
        <div>
          <CarFront />
          {t('Vehicles involved')}
          <strong>{number(kpis.total_vehicles)}</strong>
        </div>
        <div>
          <Users />
          {t('Serious injuries')}
          <strong>{number(kpis.serious_injuries)}</strong>
        </div>
        <div>
          <Clock3 />
          {t('Peak hour')}
          <strong>
            {peak?.label} · {number(peak?.count || 0)} {t('accidents')}
          </strong>
        </div>
        <div>
          <MapPin />
          {t('Most accidents')}
          <strong>
            {top?.dep_name} · {number(top?.count || 0)}
          </strong>
        </div>
      </div>
      <div className="analysis-row">
        <Card title={t('Top departments')} subtitle={t('Select a department to filter the dashboard')}>
          <div className="rankings">
            {charts.top_departments.map((d) => (
              <button
                key={d.dep_code}
                onClick={() => {
                  onSelectDepartment(d.dep_code);
                  window.scrollTo(0, 0);
                }}
              >
                <span>{d.dep_name}</span>
                <span className="meter">
                  <span style={{ width: percent(d.accidents, charts.top_departments[0].accidents) }} />
                </span>
                <b>{number(d.accidents)}</b>
                <span title={t('Serious or fatal')}>{number(d.severe_accidents)}</span>
              </button>
            ))}
          </div>
          <SeriesKey />
        </Card>
        <Card title={t('Weather conditions')} subtitle={t('Accidents by recorded weather')}>
          <div className="rankings">
            {charts.by_weather.map((r) => (
              <div key={r.code}>
                <span>{r.label}</span>
                <span className="meter">
                  <span style={{ width: percent(r.count, charts.by_weather[0].count) }} />
                </span>
                <b>{number(r.count)}</b>
              </div>
            ))}
          </div>
        </Card>
      </div>
      <Card
        title={t('People by road user type')}
        subtitle={t('All road users and those killed or hospitalized')}
      >
        <div className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={charts.by_user_category} layout="vertical">
              <CartesianGrid horizontal={false} strokeDasharray="4 4" stroke="var(--edge)" />
              <XAxis {...axis} type="number" tickFormatter={number} />
              <YAxis {...axis} type="category" dataKey="label" width={94} />
              {tip}
              <Bar dataKey="count" name={t('Road users')} fill={blue} radius={[0, 4, 4, 0]} maxBarSize={14} />
              <Bar
                dataKey="severe_count"
                name={t('Killed or hospitalized')}
                fill={coral}
                radius={[0, 4, 4, 0]}
                maxBarSize={14}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <p className="notes">
        {t('Accidents are classified by the most severe injury recorded.')} {kpis.active_days}{' '}
        {t('days with accidents.')}
        {filters.date_from === '2024-01-01' &&
          filters.date_to === '2024-12-31' &&
          kpis.h2_vs_h1_pct !== null &&
          t(' Change between the first and second halves of 2024 · ') +
            (kpis.h2_vs_h1_pct > 0 ? '+' : '') +
            kpis.h2_vs_h1_pct +
            '%.'}
      </p>
    </div>
  );
}

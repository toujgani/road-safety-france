import { t, tr, lang, locale } from '../i18n';
function insight(s: string) {
  if (lang === 'en') return s;
  return s
    .replace(
      /^Peak accident hour is (.+?) with (.+?) accidents, compared to the quietest hour at (.+?) \((.+?) accidents\).$/,
      tr(
        '',
        'Maximum à $1 ($2 accidents). Minimum à $3 ($4 accidents).',
        'الذروة الساعة $1 ($2 حادث). أدنى عدد الساعة $3 ($4 حادث).',
      ),
    )
    .replace(
      /^(\w+) is the most accident-prone weekday \((.+?) accidents\), recording .+? than (\w+) \((.+?)\).$/,
      (_, a, b, c, d) =>
        tr('', 'Jour le plus chargé · ', 'اليوم الأكثر تسجيلًا للحوادث · ') +
        t(a) +
        ' (' +
        b +
        ') · ' +
        tr('', 'Minimum · ', 'الأدنى · ') +
        t(c) +
        ' (' +
        d +
        ')',
    )
    .replace(
      /^Highest severity concentration occurs at (.+?), where (.+?)% of accidents.*/,
      tr(
        '',
        'La part des accidents graves ou mortels culmine à $1 ($2 %).',
        'أعلى نسبة للحوادث الخطيرة أو المميتة عند $1 ($2%).',
      ),
    )
    .replace(
      /^(\w+) records the highest monthly total .*?with (.+?) accidents \((.+?) severe.*$/,
      (_, a, b, c) =>
        tr('', 'Mois le plus chargé · ', 'شهر الذروة · ') +
        t(a) +
        ' · ' +
        b +
        ' ' +
        t('accidents') +
        ' · ' +
        c +
        ' ' +
        t('Serious or fatal'),
    )
    .replace(
      /^Nighttime accidents have a (.+?)% severe.*versus (.+?)% .*/,
      tr(
        '',
        'Accidents graves ou mortels · $1 % la nuit et $2 % le jour.',
        'الحوادث الخطيرة أو المميتة · $1% ليلًا و$2% نهارًا.',
      ),
    );
}
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiGet, GlobalFilters, toQueryString } from '../api/client';
import {
  Card,
  EmptyState,
  ErrorState,
  HeatmapRow,
  LoadingSkeleton,
  WeekdayHourHeatmap,
} from '../components/UiBlocks';

interface TimeResp {
  summary: { total_accidents: number };
  hourly_severity: Array<{
    heure: number;
    label: string;
    accidents: number;
    severe_accidents: number;
    severe_rate_pct: number;
    fatal_rate_pct: number;
  }>;
  heatmap: HeatmapRow[];
  by_month: Array<{ label: string; accidents: number; severe_accidents: number }>;
  seasons: Array<{ season: string; accidents: number; severe_accidents: number; fatal_accidents: number }>;
  weekend_vs_weekday: Array<{
    period: string;
    accidents: number;
    avg_per_day: number;
    severe_rate_pct: number;
  }>;
  day_vs_night: Array<{ lighting_period: string; accidents: number; severe_rate_pct: number }>;
  insights: string[];
}

export function TimeAnalysisPage({ filters }: { filters: GlobalFilters }) {
  const qs = toQueryString(filters);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['time-analytics', filters],
    queryFn: () => apiGet<TimeResp>(`/api/analytics/time${qs}`),
  });

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (error) return <ErrorState message={(error as Error).message} onRetry={() => refetch()} />;
  if (!data || data.summary.total_accidents === 0) {
    return <EmptyState message={t('No temporal records match the selected filters.')} />;
  }

  return (
    <div className="space-y-6">
      {/* Automatic Insights */}
      <Card
        title={t('Automated Insights (Computed From Active Dataset & Filters)')}
        right={<Sparkles className="h-4 w-4 text-[#447bfa]" />}
      >
        <ul className="space-y-2 text-xs">
          {data.insights.map((ins, i) => (
            <li
              key={i}
              className="flex items-start gap-2 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2 text-[#0F172A] dark:text-slate-100"
            >
              <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-[#447bfa]" />
              <span>{insight(ins)}</span>
            </li>
          ))}
        </ul>
      </Card>

      {/* Hourly Frequency + Severity Rate */}
      <Card
        title={t('24-Hour Accident Volume vs Severe/Fatal Share (%)')}
        subtitle={t(
          'Notice how nighttime hours often carry fewer total accidents but a higher severity rate',
        )}
      >
        <div className="h-80">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data.hourly_severity}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} />
              <YAxis yAxisId="left" tick={{ fontSize: 11 }} />
              <YAxis yAxisId="right" orientation="right" unit="%" tick={{ fontSize: 11 }} />
              <Tooltip />
              <Legend />
              <Bar
                yAxisId="left"
                dataKey="accidents"
                name={t('Accidents')}
                fill="#285ff2"
                radius={[3, 3, 0, 0]}
              />
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="severe_rate_pct"
                name={t('Severe/Fatal Rate (%)')}
                stroke="#DC2626"
                strokeWidth={2.5}
                dot={{ r: 3 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>

      {/* Weekday x Hour Heatmap */}
      <Card title={t('Weekday × Hour Heatmap')}>
        <WeekdayHourHeatmap rows={data.heatmap} />
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card title={t('Seasonal Analysis')}>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.seasons}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="season" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="accidents" name={t('Total')} fill="#447bfa" radius={[4, 4, 0, 0]} />
                <Bar
                  dataKey="severe_accidents"
                  name={t('Severe/Fatal')}
                  fill="#F59E0B"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card title={t('Weekend vs Weekday')}>
          <div className="space-y-3 text-xs mt-2">
            {data.weekend_vs_weekday.map((w) => (
              <div key={w.period} className="rounded-lg border border-[#E2E8F0] dark:border-slate-700 p-3">
                <div className="flex justify-between font-semibold">
                  <span>{w.period}</span>
                  <span>
                    {w.accidents.toLocaleString(locale)} {t('accidents')}
                  </span>
                </div>
                <div className="mt-1 flex justify-between text-[#64748B]">
                  <span>
                    {t('Daily avg:')} {w.avg_per_day}
                  </span>
                  <span>
                    {t('Severe/Fatal share:')} {w.severe_rate_pct}%
                  </span>
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card title={t('Daytime vs Nighttime (BAAC Lighting)')}>
          <div className="space-y-3 text-xs mt-2">
            {data.day_vs_night.map((d) => (
              <div
                key={d.lighting_period}
                className="rounded-lg border border-[#E2E8F0] dark:border-slate-700 p-3"
              >
                <div className="flex justify-between font-semibold">
                  <span>{d.lighting_period}</span>
                  <span>
                    {d.accidents.toLocaleString(locale)} {t('accidents')}
                  </span>
                </div>
                <div className="mt-1 text-[#64748B]">
                  {t('Severe/Fatal share:')} <strong className="text-[#DC2626]">{d.severe_rate_pct}%</strong>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

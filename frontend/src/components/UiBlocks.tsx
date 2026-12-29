import { t, tr, locale } from '../i18n';
import React from 'react';
import { AlertCircle, Database } from 'lucide-react';

export function Card({
  title,
  subtitle,
  right,
  children,
  className = '',
}: {
  title?: string;
  subtitle?: string;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`panel rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 p-5 transition-colors ${className}`}
    >
      {(title || right) && (
        <div className="panel-title mb-4 flex flex-wrap items-start justify-between gap-2">
          <div>
            {title && <h3 className="text-sm font-semibold text-[#0F172A] dark:text-slate-100">{title}</h3>}
            {subtitle && <p className="mt-0.5 text-xs text-[#64748B] dark:text-slate-400">{subtitle}</p>}
          </div>
          {right && <div>{right}</div>}
        </div>
      )}
      {children}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  subtext,
  icon,
  tone = 'green',
  badge,
}: {
  label: string;
  value: string | number;
  subtext?: string;
  icon: React.ReactNode;
  tone?: 'green' | 'danger' | 'warning' | 'info' | 'neutral';
  badge?: string | null;
}) {
  const toneClasses: Record<string, string> = {
    green: 'bg-emerald-50 text-[#14532D] dark:bg-emerald-950/60 dark:text-emerald-300',
    danger: 'bg-red-50 text-[#DC2626] dark:bg-red-950/60 dark:text-red-300',
    warning: 'bg-amber-50 text-[#F59E0B] dark:bg-amber-950/60 dark:text-amber-300',
    info: 'bg-blue-50 text-[#2563EB] dark:bg-blue-950/60 dark:text-blue-300',
    neutral: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  };

  return (
    <div className="panel rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 p-4 transition-colors">
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-medium text-[#64748B] dark:text-slate-400">{label}</span>
        <div className={`rounded-lg p-2 ${toneClasses[tone]}`}>{icon}</div>
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-2xl font-bold tracking-tight text-[#0F172A] dark:text-slate-50">{value}</span>
        {badge && (
          <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-[#64748B] dark:text-slate-300">
            {badge}
          </span>
        )}
      </div>
      {subtext && (
        <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400 truncate" title={subtext}>
          {subtext}
        </p>
      )}
    </div>
  );
}

export function SeverityBadge({ code, label }: { code: number; label?: string }) {
  const map: Record<number, { text: string; cls: string }> = {
    2: { text: label || t('Killed'), cls: 'bg-red-100 text-[#DC2626] dark:bg-red-950/70 dark:text-red-300' },
    3: {
      text: label || t('Hospitalized'),
      cls: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
    },
    4: {
      text: label || t('Slightly injured'),
      cls: 'bg-blue-100 text-[#2563EB] dark:bg-blue-950/70 dark:text-blue-300',
    },
    1: {
      text: label || t('Uninjured'),
      cls: 'bg-emerald-100 text-[#14532D] dark:bg-emerald-950/70 dark:text-emerald-300',
    },
  };
  const item = map[code] || { text: label || `Code ${code}`, cls: 'bg-slate-100 text-slate-700' };
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${item.cls}`}>
      {item.text}
    </span>
  );
}

export function LoadingSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-20 rounded-xl bg-slate-200/70 dark:bg-slate-800" />
      ))}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 p-6 text-center">
      <AlertCircle className="mx-auto h-8 w-8 text-[#DC2626]" />
      <p className="mt-2 text-sm font-semibold text-[#0F172A] dark:text-slate-100">
        {t('Unable to load data')}
      </p>
      <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">{message}</p>
      {onRetry && (
        <button
          onClick={onRetry}
          className="mt-3 rounded-lg bg-[#14532D] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#16A34A]"
        >
          {t('Retry')}
        </button>
      )}
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-xl border border-dashed border-[#E2E8F0] dark:border-slate-700 p-8 text-center">
      <Database className="mx-auto h-7 w-7 text-[#64748B]" />
      <p className="mt-2 text-sm font-medium text-[#0F172A] dark:text-slate-200">{message}</p>
      <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
        {t('Try widening your date range or clearing location/severity filters.')}
      </p>
    </div>
  );
}

export interface HeatmapRow {
  jour_semaine: number;
  weekday: string;
  total: number;
  hours: number[];
}

export function WeekdayHourHeatmap({ rows }: { rows: HeatmapRow[] }) {
  const maxVal = Math.max(1, ...rows.flatMap((r) => r.hours));

  const cellColor = (v: number) => {
    if (v === 0) return 'bg-slate-100 dark:bg-slate-800/80 text-slate-400';
    const ratio = v / maxVal;
    if (ratio >= 0.8) return 'bg-[#14532D] text-white font-semibold';
    if (ratio >= 0.6) return 'bg-[#16A34A] text-white';
    if (ratio >= 0.4) return 'bg-emerald-400/80 text-slate-900';
    if (ratio >= 0.2) return 'bg-emerald-200 text-slate-900 dark:bg-emerald-900/70 dark:text-emerald-100';
    return 'bg-emerald-50 text-slate-700 dark:bg-emerald-950/60 dark:text-emerald-200';
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-[11px]">
        <thead>
          <tr>
            <th className="py-1.5 pr-2 text-left font-medium text-[#64748B] dark:text-slate-400 w-24">
              {t('Day')}
            </th>
            {Array.from({ length: 24 }).map((_, h) => (
              <th key={h} className="px-0.5 py-1 text-center font-medium text-[#64748B] dark:text-slate-400">
                {String(h).padStart(2, '0')}
              </th>
            ))}
            <th className="pl-2 py-1 text-right font-medium text-[#64748B] dark:text-slate-400">
              {t('Total')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.jour_semaine} className="border-t border-slate-100 dark:border-slate-800">
              <td className="py-1 pr-2 font-medium text-[#0F172A] dark:text-slate-200 whitespace-nowrap">
                {r.weekday}
              </td>
              {r.hours.map((val, h) => (
                <td key={h} className="p-0.5">
                  <div
                    title={`${r.weekday} ${String(h).padStart(2, '0')}:00 — ${val} ${t('accidents')}`}
                    className={`flex h-7 min-w-[26px] items-center justify-center rounded ${cellColor(val)}`}
                  >
                    {val > 0 ? val : '·'}
                  </div>
                </td>
              ))}
              <td className="pl-2 text-right font-semibold text-[#0F172A] dark:text-slate-200">
                {r.total.toLocaleString(locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

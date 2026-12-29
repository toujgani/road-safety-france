import { t, tr, locale } from '../i18n';
import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Database, RefreshCw } from 'lucide-react';
import { apiGet, apiPost } from '../api/client';
import { Card, ErrorState, KpiCard, LoadingSkeleton } from '../components/UiBlocks';

interface DataQualityResp {
  report: {
    generated_at: string;
    source_file: string;
    backup_file: string;
    cleaned_sqlite: string;
    original_record_count: number;
    cleaned_record_count: number;
    rejected_record_count: number;
    duplicate_count: number;
    entity_counts: Record<string, number>;
    coordinate_audit: Record<string, number>;
    cleaning_operations: Array<{ operation: string; records_affected: number; detail: string }>;
    missing_values_after: Record<string, number>;
    quality_indicators: Record<string, number>;
  };
  import_history: Array<{
    id: number;
    run_at: string;
    source_file: string;
    original_rows: number;
    cleaned_rows: number;
    rejected_rows: number;
    duplicate_rows: number;
    status: string;
    notes: string;
  }>;
}

export function DataQualityPage() {
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['data-quality'],
    queryFn: () => apiGet<DataQualityResp>('/api/data-quality'),
  });

  const etlMut = useMutation({
    mutationFn: () => apiPost('/api/etl/run'),
    onSuccess: () => {
      qc.invalidateQueries();
    },
  });

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (error) return <ErrorState message={(error as Error).message} onRetry={() => refetch()} />;
  if (!data) return null;

  const { report, import_history } = data;
  const missingEntries = Object.entries(report.missing_values_after || {}).sort((a, b) => b[1] - a[1]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{t('Data management')}</h1>
          <p className="text-xs text-[#64748B] dark:text-slate-400">
            {t('Source:')} <code>{report.source_file}</code> {t('(preserved) → Backup:')}{' '}
            <code>{report.backup_file}</code> {t('→ Cleaned DB:')} <code>{report.cleaned_sqlite}</code>
          </p>
        </div>

        <button
          onClick={() => {
            if (
              window.confirm(
                tr(
                  'Rebuild the database from CSV? This can erase your local prediction history.',
                  'Reconstruire la base depuis le CSV ? Cette action peut effacer votre historique de prédictions.',
                  'هل تريد إعادة بناء قاعدة البيانات من CSV؟ قد يؤدي ذلك إلى حذف سجل التوقعات المحلي.',
                ),
              )
            )
              etlMut.mutate();
          }}
          disabled={etlMut.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-[#285ff2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1946cb] disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${etlMut.isPending ? 'animate-spin' : ''}`} />
          {etlMut.isPending ? t('Running ETL Pipeline...') : t('Re-run ETL Pipeline')}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label={t('Original / Cleaned Records')}
          value={`${report.original_record_count.toLocaleString(locale)} / ${report.cleaned_record_count.toLocaleString(locale)}`}
          subtext={`${t('Retention:')} ${report.quality_indicators?.record_retention_pct}%`}
          icon={<Database className="h-4 w-4" />}
          tone="green"
        />
        <KpiCard
          label={t('Core Completeness')}
          value={`${report.quality_indicators?.core_completeness_pct}%`}
          subtext={`${t('Overall cell completeness:')} ${report.quality_indicators?.overall_cell_completeness_pct}%`}
          icon={<CheckCircle2 className="h-4 w-4" />}
          tone="green"
        />
        <KpiCard
          label={t('Duplicates / Rejected')}
          value={`${report.duplicate_count} / ${report.rejected_record_count}`}
          subtext={t('Zero exact duplicates; valid records preserved')}
          icon={<CheckCircle2 className="h-4 w-4" />}
          tone="info"
        />
        <KpiCard
          label={t('Coordinate Validity')}
          value={`${report.quality_indicators?.coordinate_validity_pct}%`}
          subtext={`${report.coordinate_audit?.repaired_swapped_accidents} ${t('swapped repaired ·')} ${report.coordinate_audit?.invalid_unrecoverable_accidents} ${t('flagged')}`}
          icon={<CheckCircle2 className="h-4 w-4" />}
          tone="warning"
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card
          title={t('Documented Cleaning Transformations')}
          subtitle={t('All operations performed on base_finale.csv -> base_final_clean')}
        >
          <div className="space-y-2.5 text-xs">
            {report.cleaning_operations.map((op, i) => (
              <div key={i} className="rounded-lg border border-[#E2E8F0] dark:border-slate-700 p-3">
                <div className="flex justify-between font-semibold">
                  <span>{t(op.operation)}</span>
                  <span className="text-[#14532D] dark:text-emerald-400">
                    {op.records_affected.toLocaleString(locale)} {t('rows')}
                  </span>
                </div>
                <p className="mt-1 text-[#64748B]">{t(op.detail)}</p>
              </div>
            ))}
          </div>
        </Card>

        <Card
          title={t('Post-Cleaning Missing Values Audit')}
          subtitle={t('Preserved as NULL without inventing data')}
        >
          <div className="max-h-96 overflow-y-auto text-xs">
            <table className="w-full text-left">
              <thead className="border-b border-[#E2E8F0] dark:border-slate-700 text-[#64748B]">
                <tr>
                  <th className="py-2">{t('Column')}</th>
                  <th className="py-2 text-right">{t('Missing Count')}</th>
                  <th className="py-2 text-right">{t('% Missing')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {missingEntries.map(([col, cnt]) => (
                  <tr key={col}>
                    <td className="py-1.5 font-mono">{col}</td>
                    <td className="py-1.5 text-right">{cnt.toLocaleString(locale)}</td>
                    <td className="py-1.5 text-right">
                      {((100 * cnt) / report.cleaned_record_count).toFixed(2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <Card title={t('ETL Execution & Import History')}>
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-left">
            <thead className="border-b border-[#E2E8F0] dark:border-slate-700 text-[#64748B]">
              <tr>
                <th className="py-2">{t('Run At (UTC)')}</th>
                <th className="py-2">{t('Source')}</th>
                <th className="py-2">{t('Original')}</th>
                <th className="py-2">{t('Cleaned')}</th>
                <th className="py-2">{t('Status')}</th>
                <th className="py-2">{t('Notes')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {import_history.map((h) => (
                <tr key={h.id}>
                  <td className="py-2 whitespace-nowrap">{h.run_at}</td>
                  <td className="py-2">{h.source_file}</td>
                  <td className="py-2">{h.original_rows.toLocaleString(locale)}</td>
                  <td className="py-2">{h.cleaned_rows.toLocaleString(locale)}</td>
                  <td className="py-2 font-semibold text-[#16A34A]">{t(h.status)}</td>
                  <td className="py-2 text-[#64748B]">{t(h.notes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

import { useEffect, useState, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownToLine,
  BarChart3,
  Check,
  FileJson,
  FileSpreadsheet,
  FileText,
  Globe2,
  LoaderCircle,
  Table,
  X,
  Eye,
} from 'lucide-react';
import { apiGet, GlobalFilters, toQueryString } from '../api/client';
import { t, tr, lang, languages, Language, locale } from '../i18n';
import { ErrorState } from '../components/UiBlocks';

type Format = 'pdf' | 'xlsx';
type Stats = {
  kpis: { total_accidents: number; total_users: number; total_vehicles: number; fatal_users: number };
};
export function ReportsPage({ filters }: { filters: GlobalFilters }) {
  const [language, setLanguage] = useState<Language>(lang);
  const query = toQueryString(filters);
  const overview = useQuery({
    queryKey: ['overview', filters],
    queryFn: () => apiGet<Stats>('/api/overview' + query),
  });
  const quality = useQuery({
    queryKey: ['data-quality'],
    queryFn: () => apiGet<{ report: Record<string, unknown> }>('/api/data-quality'),
  });
  const k = overview.data?.kpis;
  const counts: [string, number][] = [
    ['Accidents', k?.total_accidents || 0],
    ['Vehicles', k?.total_vehicles || 0],
    ['Users', k?.total_users || 0],
    ['Fatalities', k?.fatal_users || 0],
  ];
  return (
    <div className="reports">
      <section className="report-banner">
        <div className="report-line">
          <h2>
            <BarChart3 size={19} />
            {t('Filtered selection')}
          </h2>
          <label>
            <Globe2 size={17} />
            {tr('Report language', 'Langue du rapport', 'لغة التقرير')}
            <select value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
              {Object.entries(languages).map(([code, name]) => (
                <option key={code} value={code}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="report-kpis">
          {counts.map(([key, n]) => (
            <div key={key}>
              <strong>{k ? n.toLocaleString(locale) : '—'}</strong>
              <small>{t(key)}</small>
            </div>
          ))}
        </div>
      </section>
      {overview.isError ? (
        <ErrorState message={t('Unable to load data')} onRetry={() => overview.refetch()} />
      ) : null}
      {k && !k.total_accidents && <p role="status">{t('No accident records match the selected filters.')}</p>}
      <ReportFiles
        key={query + language}
        filters={filters}
        language={language}
        enabled={!!k?.total_accidents}
      />
      <section className="panel raw">
        <h2>{tr('Data files', 'Fichiers de données', 'ملفات البيانات')}</h2>
        {['csv', 'json'].map((format) => (
          <a
            key={format}
            href={'/api/reports/export' + toQueryString({ ...filters, format, limit: 55000 })}
            download
          >
            {format === 'csv' ? <Table size={18} /> : <FileJson size={18} />} {format.toUpperCase()}{' '}
            <ArrowDownToLine size={15} />
          </a>
        ))}
      </section>
      {quality.data?.report && (
        <details className="panel raw">
          <summary>
            {tr('Data quality log', 'Journal de qualité des données', 'سجل جودة البيانات')} · JSON
          </summary>
          <pre dir="ltr">{JSON.stringify(quality.data.report, null, 2)}</pre>
        </details>
      )}
    </div>
  );
}

function ReportFiles({
  filters,
  language,
  enabled,
}: {
  filters: GlobalFilters;
  language: Language;
  enabled: boolean;
}) {
  const [pending, setPending] = useState<'preview' | Format>();
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState('');
  const job = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  // Each export uses a snapshot of the filters and language. Cancel stale downloads.
  useEffect(() => () => job.current?.abort(), []);
  const formats = [
    {
      type: 'pdf',
      title: tr('PDF report', 'Rapport PDF', 'تقرير PDF'),
      note: tr('3 pages · A4', '3 pages · A4', '3 صفحات · A4'),
      Icon: FileText,
      features: [
        tr(
          'Key figures and hourly trends',
          'Chiffres clés et tendances horaires',
          'المؤشرات والاتجاهات حسب الساعة',
        ),
        tr(
          'Heatmap and top departments',
          'Carte thermique et classement des départements',
          'الخريطة الحرارية وترتيب الأقاليم',
        ),
        tr(
          'Injuries, weather and national model scores',
          'Blessures, météo et scores nationaux des modèles',
          'الإصابات والطقس ونتائج النماذج الوطنية',
        ),
      ],
    },
    {
      type: 'xlsx',
      title: tr('Excel workbook', 'Classeur Excel', 'مصنف Excel'),
      note: tr('8 sheets · XLSX', '8 onglets · XLSX', '8 أوراق · XLSX'),
      Icon: FileSpreadsheet,
      features: [
        tr(
          'Summary with formulas and a monthly chart',
          'Synthèse avec formules et graphique mensuel',
          'ملخص مع صيغ ورسم بياني شهري',
        ),
        tr(
          'Periods, departments and model evaluation',
          'Périodes, départements et évaluation des modèles',
          'الفترات والأقاليم وتقييم النماذج',
        ),
        tr(
          'Accidents, vehicles, road users and data dictionary',
          'Accidents, véhicules, usagers et dictionnaire',
          'الحوادث والمركبات والمستخدمون ودليل البيانات',
        ),
      ],
    },
  ] as const;
  async function download(action: Format | 'preview') {
    const type = action === 'preview' ? 'pdf' : action;
    const controller = new AbortController();
    job.current = controller;
    setPending(action);
    setError(false);
    try {
      let url = preview;
      const temp = !preview || type !== 'pdf';
      if (temp) {
        const response = await fetch('/api/reports/' + type + toQueryString({ ...filters, lang: language }), {
          signal: controller.signal,
        });
        if (
          !response.ok ||
          !response.headers
            .get('content-type')
            ?.includes(type === 'pdf' ? 'application/pdf' : 'spreadsheetml')
        )
          throw Error();
        url = URL.createObjectURL(await response.blob());
      }
      if (action === 'preview') {
        setPreview(url);
        return;
      }
      const a = document.createElement('a');
      a.href = url;
      a.download =
        [
          'BAAC',
          filters.com_code || filters.dep_code || 'France',
          filters.date_from,
          filters.date_to,
          filters.grav && 'g' + filters.grav,
          language,
        ]
          .filter(Boolean)
          .join('-') +
        '.' +
        type;
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (temp) window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      setPending(undefined);
    }
  }
  const wait = tr('Preparing…', 'Préparation…', 'جارٍ الإعداد…');
  return (
    <>
      <div className="report-cards">
        {formats.map(({ type, title, note, Icon, features }) => (
          <article key={type} className={'panel export-card ' + type}>
            <div className="report-line">
              <span>
                <Icon size={24} />
              </span>
              <h2>{title}</h2>
              <small>{note}</small>
            </div>
            <ul>
              {features.map((f) => (
                <li key={f}>
                  <Check size={16} />
                  {f}
                </li>
              ))}
            </ul>
            <div className="export-buttons">
              <button
                className="control primary"
                disabled={!enabled || !!pending}
                onClick={() => download(type)}
              >
                {pending === type ? (
                  <LoaderCircle className="animate-spin" size={16} />
                ) : (
                  <ArrowDownToLine size={17} />
                )}
                {pending === type ? wait : tr('Download', 'Télécharger', 'تنزيل') + ' ' + type.toUpperCase()}
              </button>
              {type === 'pdf' && (
                <button
                  className="control"
                  disabled={!enabled || !!pending}
                  onClick={() => (preview ? setPreview('') : download('preview'))}
                >
                  {preview ? <X size={16} /> : <Eye size={16} />}
                  {pending === 'preview' ? wait : preview ? t('Close') : tr('Preview', 'Aperçu', 'معاينة')}
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
      {error && (
        <p role="alert">
          {tr('Export failed. Try again.', 'Échec de l’export. Réessayez.', 'فشل التصدير. حاول مجددًا.')}
        </p>
      )}
      {preview && <iframe className="pdf-preview" title={t('Road safety report')} src={preview} />}
    </>
  );
}

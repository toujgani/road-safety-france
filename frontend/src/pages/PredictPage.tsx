import { t, tr } from '../i18n';
import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BrainCircuit, Sparkles } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiGet, apiPost, GlobalFilters } from '../api/client';
import { Card, KpiCard, LoadingSkeleton } from '../components/UiBlocks';

interface MlMetadata {
  trained_at: string;
  methodology: Record<string, string | number>;
  occurrence: {
    selected_model: string;
    benchmarks: Array<{
      model: string;
      roc_auc: number;
      pr_auc: number;
      brier_score: number;
      log_loss: number;
    }>;
    feature_importance: Array<{ feature: string; importance: number }>;
  };
  severity: {
    selected_model: string;
    benchmarks: Array<{
      model: string;
      roc_auc: number;
      pr_auc: number;
      brier_score: number;
      log_loss: number;
    }>;
    feature_importance: Array<{ feature: string; importance: number }>;
  };
}

interface PredictResp {
  occurrence_model: string;
  severity_model: string;
  occurrence_probability: number;
  national_slot_baseline: number;
  relative_risk_index: number;
  risk_tier: string;
  conditional_severity_probability: number;
  national_severity_baseline: number;
  hourly_curve: Array<{
    heure: number;
    label: string;
    occurrence_probability: number;
    relative_risk_index: number;
  }>;
  occurrence_drivers: Array<{ factor: string; impact: number; direction: string }>;
  severity_drivers: Array<{ factor: string; impact: number; direction: string }>;
  department: { dep_code: string; dep_name: string };
}

export function PredictPage({ filters }: { filters: GlobalFilters }) {
  const [depCode, setDepCode] = useState(filters.dep_code || '75');
  const [heure, setHeure] = useState(18);
  const [jourSemaine, setJourSemaine] = useState(4);
  const [mois, setMois] = useState(10);
  const [lum, setLum] = useState(5);
  const [atm, setAtm] = useState(1);
  const [catr, setCatr] = useState(3);
  const [agg, setAgg] = useState(2);
  const [vma, setVma] = useState(50);

  const optionsQ = useQuery({
    queryKey: ['filter-options'],
    queryFn: () =>
      apiGet<{
        departments: Array<{ dep_code: string; dep_name: string }>;
        weekdays: Array<{ code: number; label: string }>;
        months: Array<{ code: number; label: string }>;
        lighting: Array<{ code: number; label: string }>;
        weather: Array<{ code: number; label: string }>;
        road_types: Array<{ code: number; label: string }>;
      }>('/api/filters/options'),
  });

  const metaQ = useQuery({
    queryKey: ['ml-metadata'],
    queryFn: () => apiGet<MlMetadata>('/api/ml/metadata'),
  });

  const predictMut = useMutation({
    mutationFn: () =>
      apiPost<PredictResp>('/api/ml/predict', {
        dep_code: depCode,
        heure,
        jour_semaine: jourSemaine,
        mois,
        lum,
        atm,
        catr,
        agg,
        int_type: 1,
        vma,
      }),
  });

  const pred = predictMut.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">{t('Risk prediction')}</h1>
        <p className="text-xs text-[#64748B] dark:text-slate-400">
          {t('Estimate accident likelihood and severity for a specific place, time and road environment.')}
        </p>
      </div>

      {/* Simulator Form */}
      <Card
        title={t('Scenario settings')}
        subtitle={t('Select time, department, and road environment to run live ML inference')}
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 text-xs">
          <div>
            <label className="block text-[11px] text-[#64748B] mb-1">{t('Department')}</label>
            <select
              value={depCode}
              onChange={(e) => setDepCode(e.target.value)}
              className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2"
            >
              {optionsQ.data?.departments.map((d) => (
                <option key={d.dep_code} value={d.dep_code}>
                  {d.dep_code} — {d.dep_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#64748B] mb-1">
              {t('Hour (')}
              {String(heure).padStart(2, '0')}:00)
            </label>
            <input
              type="range"
              min={0}
              max={23}
              value={heure}
              onChange={(e) => setHeure(Number(e.target.value))}
              className="w-full mt-2 accent-[#285ff2]"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#64748B] mb-1">{t('Day of Week')}</label>
            <select
              value={jourSemaine}
              onChange={(e) => setJourSemaine(Number(e.target.value))}
              className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2"
            >
              {optionsQ.data?.weekdays.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#64748B] mb-1">{t('Month')}</label>
            <select
              value={mois}
              onChange={(e) => setMois(Number(e.target.value))}
              className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2"
            >
              {optionsQ.data?.months.map((m) => (
                <option key={m.code} value={m.code}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#64748B] mb-1">
              {t('Speed Limit (VMA:')} {vma} km/h)
            </label>
            <select
              value={vma}
              onChange={(e) => setVma(Number(e.target.value))}
              className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2"
            >
              {[30, 50, 70, 80, 90, 110, 130].map((v) => (
                <option key={v} value={v}>
                  {v} km/h
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#64748B] mb-1">{t('Lighting (lum)')}</label>
            <select
              value={lum}
              onChange={(e) => setLum(Number(e.target.value))}
              className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2"
            >
              {optionsQ.data?.lighting.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#64748B] mb-1">{t('Weather (atm)')}</label>
            <select
              value={atm}
              onChange={(e) => setAtm(Number(e.target.value))}
              className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2"
            >
              {optionsQ.data?.weather.map((w) => (
                <option key={w.code} value={w.code}>
                  {w.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#64748B] mb-1">{t('Road Type (catr)')}</label>
            <select
              value={catr}
              onChange={(e) => setCatr(Number(e.target.value))}
              className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2"
            >
              {optionsQ.data?.road_types.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-[#64748B] mb-1">{t('Built-up Area')}</label>
            <select
              value={agg}
              onChange={(e) => setAgg(Number(e.target.value))}
              className="w-full rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2"
            >
              <option value={2}>{t('Inside built-up area')}</option>
              <option value={1}>{t('Outside built-up area')}</option>
            </select>
          </div>
          <div className="flex items-end">
            <button
              onClick={() => predictMut.mutate()}
              disabled={predictMut.isPending}
              className="w-full rounded-lg bg-[#285ff2] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1946cb] disabled:opacity-50"
            >
              {predictMut.isPending ? t('Running Model...') : t('Estimate Risk')}
            </button>
          </div>
        </div>
      </Card>

      {pred && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              label={t('Hourly Accident Probability')}
              value={`${(pred.occurrence_probability * 100).toFixed(1)}%`}
              subtext={`${t('National slot avg:')} ${(pred.national_slot_baseline * 100).toFixed(2)}%`}
              icon={<BrainCircuit className="h-4 w-4" />}
              tone={pred.risk_tier === 'Very High' || pred.risk_tier === 'High' ? 'danger' : 'green'}
            />
            <KpiCard
              label={t('Relative Risk Index')}
              value={`${pred.relative_risk_index}×`}
              subtext={`${t('Risk Tier:')} ${t(pred.risk_tier)} (${pred.occurrence_model})`}
              icon={<Sparkles className="h-4 w-4" />}
              tone={pred.relative_risk_index >= 1.8 ? 'warning' : 'info'}
            />
            <KpiCard
              label={t('Severe/Fatal Probability (Conditional)')}
              value={`${(pred.conditional_severity_probability * 100).toFixed(1)}%`}
              subtext={`${t('National avg:')} ${(pred.national_severity_baseline * 100).toFixed(1)}% (${pred.severity_model})`}
              icon={<BrainCircuit className="h-4 w-4" />}
              tone={
                pred.conditional_severity_probability > pred.national_severity_baseline ? 'danger' : 'green'
              }
            />
            <KpiCard
              label={t('Target Scope')}
              value={`${pred.department.dep_code} · ${pred.department.dep_name}`}
              subtext={`${t('Hour')} ${String(heure).padStart(2, '0')}:00 · VMA ${vma} km/h`}
              icon={<Sparkles className="h-4 w-4" />}
              tone="neutral"
            />
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card
              title={t('Predicted 24-Hour Occurrence Probability Curve')}
              subtitle={`${t('For')} ${pred.department.dep_name} ${t('on selected weekday & month')}`}
            >
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={pred.hourly_curve}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `${(v * 100).toFixed(0)}%`} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(v: number) => `${(v * 100).toFixed(2)}%`} />
                    <Area
                      type="monotone"
                      dataKey="occurrence_probability"
                      name={t('Occurrence Prob.')}
                      stroke="#447bfa"
                      fill="#447bfa"
                      fillOpacity={0.2}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card
              title={t('Prediction Explainability (Marginal Feature Drivers)')}
              subtitle={t('Counterfactual contribution relative to neutral baseline')}
            >
              <div className="space-y-4 text-xs">
                <div>
                  <div className="font-semibold mb-1.5">{t('Occurrence Drivers')}</div>
                  <div className="space-y-1.5">
                    {pred.occurrence_drivers.map((d) => (
                      <div
                        key={d.factor}
                        className="flex items-center justify-between rounded bg-slate-50 dark:bg-slate-800 px-3 py-1.5"
                      >
                        <span>{t(d.factor)}</span>
                        <span
                          className={d.impact >= 0 ? 'font-bold text-[#DC2626]' : 'font-bold text-[#447bfa]'}
                        >
                          {d.impact >= 0 ? '+' : ''}
                          {(d.impact * 100).toFixed(2)} pp
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="font-semibold mb-1.5">{t('Severity Drivers')}</div>
                  <div className="space-y-1.5">
                    {pred.severity_drivers.slice(0, 4).map((d) => (
                      <div
                        key={d.factor}
                        className="flex items-center justify-between rounded bg-slate-50 dark:bg-slate-800 px-3 py-1.5"
                      >
                        <span>{t(d.factor)}</span>
                        <span
                          className={d.impact >= 0 ? 'font-bold text-[#DC2626]' : 'font-bold text-[#447bfa]'}
                        >
                          {d.impact >= 0 ? '+' : ''}
                          {(d.impact * 100).toFixed(2)} pp
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </Card>
          </div>
        </>
      )}

      {/* Model Benchmarks & Methodology */}
      {metaQ.isLoading ? (
        <LoadingSkeleton rows={2} />
      ) : metaQ.data ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card
            title={t('Occurrence Model Benchmark (Out-of-Time Oct–Dec 2024)')}
            subtitle={`${t('Selected:')} ${metaQ.data.occurrence.selected_model}`}
          >
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] dark:border-slate-700 text-[#64748B]">
                <tr>
                  <th className="py-2">{t('Model')}</th>
                  <th className="py-2">ROC-AUC</th>
                  <th className="py-2">PR-AUC</th>
                  <th className="py-2">{t('Brier Score')}</th>
                  <th className="py-2">{t('Log Loss')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {metaQ.data.occurrence.benchmarks.map((b) => (
                  <tr
                    key={b.model}
                    className={
                      b.model === metaQ.data.occurrence.selected_model
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 font-semibold'
                        : ''
                    }
                  >
                    <td className="py-2">{b.model}</td>
                    <td className="py-2">{b.roc_auc}</td>
                    <td className="py-2">{b.pr_auc}</td>
                    <td className="py-2">{b.brier_score}</td>
                    <td className="py-2">{b.log_loss}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={metaQ.data.occurrence.feature_importance.slice(0, 7)} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis type="number" tick={{ fontSize: 10 }} />
                  <YAxis type="category" dataKey="feature" width={115} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="importance" name={t('Permutation AUC Drop')} fill="#285ff2">
                    {metaQ.data.occurrence.feature_importance.slice(0, 7).map((_, idx) => (
                      <Cell key={idx} fill={idx === 0 ? '#285ff2' : '#447bfa'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card
            title={t('Conditional Severity Model Benchmark (Out-of-Time Oct–Dec 2024)')}
            subtitle={`${t('Selected:')} ${metaQ.data.severity.selected_model}`}
          >
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] dark:border-slate-700 text-[#64748B]">
                <tr>
                  <th className="py-2">{t('Model')}</th>
                  <th className="py-2">ROC-AUC</th>
                  <th className="py-2">PR-AUC</th>
                  <th className="py-2">{t('Brier Score')}</th>
                  <th className="py-2">{t('Log Loss')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {metaQ.data.severity.benchmarks.map((b) => (
                  <tr
                    key={b.model}
                    className={
                      b.model === metaQ.data.severity.selected_model
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 font-semibold'
                        : ''
                    }
                  >
                    <td className="py-2">{b.model}</td>
                    <td className="py-2">{b.roc_auc}</td>
                    <td className="py-2">{b.pr_auc}</td>
                    <td className="py-2">{b.brier_score}</td>
                    <td className="py-2">{b.log_loss}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={metaQ.data.severity.feature_importance.slice(0, 7)} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis type="number" tick={{ fontSize: 10 }} />
                  <YAxis type="category" dataKey="feature" width={100} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="importance" name={t('Permutation AUC Drop')} fill="#2563EB" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}

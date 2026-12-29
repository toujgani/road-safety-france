import { t, tr, locale } from '../i18n';
import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Eye, Search, X } from 'lucide-react';
import { apiGet, GlobalFilters, toQueryString } from '../api/client';
import { Card, EmptyState, ErrorState, LoadingSkeleton, SeverityBadge } from '../components/UiBlocks';

interface AccidentRow {
  num_acc: number;
  date: string;
  hrmn: string;
  dep_code: string;
  dep_name: string;
  com_code: string;
  city_name: string;
  adr: string | null;
  max_grav: number;
  severity_label: string;
  vehicle_count: number;
  user_count: number;
  weather_label: string;
  road_type_label: string;
  vma: number | null;
}

interface AccidentListResp {
  total: number;
  page: number;
  page_size: number;
  items: AccidentRow[];
}

interface AccidentDetailResp {
  accident: Record<string, any>;
  vehicles: Array<Record<string, any>>;
  road_users: Array<Record<string, any>>;
}

export function AccidentsPage({ filters }: { filters: GlobalFilters }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [catr, setCatr] = useState('');
  const [atm, setAtm] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);

  React.useEffect(() => {
    setPage(1);
  }, [filters]);
  React.useEffect(() => {
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, []);

  const qs = toQueryString({
    ...filters,
    catr: catr || filters.catr,
    atm: atm || filters.atm,
    search,
    page,
    page_size: 20,
  });

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['accidents-list', filters, search, catr, atm, page],
    queryFn: () => apiGet<AccidentListResp>(`/api/accidents${qs}`),
  });

  const detailQ = useQuery({
    queryKey: ['accident-detail', selectedId],
    queryFn: () => apiGet<AccidentDetailResp>(`/api/accidents/${selectedId}`),
    enabled: selectedId !== null,
  });

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#64748B]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={t('Search ID, street or city…')}
              className="rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 py-1.5 pl-8 pr-3 text-xs"
            />
          </div>
          <select
            value={catr}
            onChange={(e) => {
              setCatr(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
          >
            <option value="">{t('All Road Types')}</option>
            <option value="1">{t('Motorway')}</option>
            <option value="2">{t('National road')}</option>
            <option value="3">{t('Departmental road')}</option>
            <option value="4">{t('Municipal road')}</option>
            <option value="7">{t('Urban metropolitan road')}</option>
          </select>
          <select
            value={atm}
            onChange={(e) => {
              setAtm(e.target.value);
              setPage(1);
            }}
            className="rounded-lg border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
          >
            <option value="">{t('All Weather')}</option>
            <option value="1">{t('Normal')}</option>
            <option value="2">{t('Light rain')}</option>
            <option value="3">{t('Heavy rain')}</option>
            <option value="5">{t('Fog / Smoke')}</option>
            <option value="8">{t('Overcast')}</option>
          </select>
        </div>
      </div>

      {isLoading ? (
        <LoadingSkeleton rows={5} />
      ) : error ? (
        <ErrorState message={(error as Error).message} onRetry={() => refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState message={t('No accidents match your query.')} />
      ) : (
        <Card
          title={`${t('Matching accidents ·')} ${data.total.toLocaleString(locale)}`}
          subtitle={`${t('Showing page')} ${data.page} ${t('of')} ${totalPages}`}
          right={
            <div className="flex items-center gap-2 text-xs">
              <button
                aria-label={t('Previous page')}
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-[#E2E8F0] dark:border-slate-700 p-1.5 disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span>
                {page} / {totalPages}
              </span>
              <button
                aria-label={t('Next page')}
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded-lg border border-[#E2E8F0] dark:border-slate-700 p-1.5 disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          }
        >
          <div className="overflow-x-auto">
            <table className="records w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] dark:border-slate-700 text-[#64748B] dark:text-slate-400">
                <tr>
                  <th className="py-2.5 pr-3">{t('Record ID')}</th>
                  <th className="py-2.5 pr-3">{t('Date & Time')}</th>
                  <th className="py-2.5 pr-3">{t('Department')}</th>
                  <th className="py-2.5 pr-3">{t('City / Address')}</th>
                  <th className="py-2.5 pr-3">{t('Road & Weather')}</th>
                  <th className="py-2.5 pr-3">{t('Severity')}</th>
                  <th className="py-2.5 pr-3">{t('Veh / Users')}</th>
                  <th className="py-2.5 text-right">{t('Details')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.items.map((row) => (
                  <tr key={row.num_acc} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-2.5 pr-3 font-mono font-medium">{row.num_acc}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {row.date} <span className="text-[#64748B]">{row.hrmn}</span>
                    </td>
                    <td className="py-2.5 pr-3">
                      {row.dep_code} · {row.dep_name}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium">{row.city_name}</div>
                      {row.adr && (
                        <div className="text-[11px] text-[#64748B] truncate max-w-[200px]">{row.adr}</div>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div>{row.road_type_label}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {row.weather_label} {row.vma ? `· ${row.vma} km/h` : ''}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <SeverityBadge
                        code={row.max_grav}
                        label={row.max_grav === 3 ? t('Hospitalized') : row.severity_label}
                      />
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {row.vehicle_count} {t('veh ·')} {row.user_count} {t('usr')}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        onClick={() => setSelectedId(row.num_acc)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E2E8F0] dark:border-slate-700 px-2 py-1 text-[11px] font-medium hover:bg-blue-50 hover:text-[#285ff2]"
                      >
                        <Eye className="h-3.5 w-3.5" /> {t('Inspect')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Detail Modal */}
      {selectedId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-bold">
                  {t('Accident #')}
                  {selectedId}
                </h2>
                <p className="text-xs text-[#64748B]">{t('Relational BAAC breakdown')}</p>
              </div>
              <button
                aria-label={t('Close record')}
                onClick={() => setSelectedId(null)}
                className="rounded-lg p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {detailQ.isLoading ? (
              <LoadingSkeleton rows={2} />
            ) : detailQ.data ? (
              <div className="mt-4 space-y-5 text-xs">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div>
                    <span className="text-[#64748B]">{t('Date:')}</span>{' '}
                    <strong>
                      {detailQ.data.accident.date} {detailQ.data.accident.hrmn}
                    </strong>{' '}
                    ({detailQ.data.accident.weekday_label})
                  </div>
                  <div>
                    <span className="text-[#64748B]">{t('Location:')}</span>{' '}
                    <strong>
                      {detailQ.data.accident.city_name} ({detailQ.data.accident.dep_code})
                    </strong>
                  </div>
                  <div>
                    <span className="text-[#64748B]">{t('Address:')}</span>{' '}
                    <strong>{detailQ.data.accident.adr || 'N/A'}</strong>
                  </div>
                  <div>
                    <span className="text-[#64748B]">{t('Road:')}</span>{' '}
                    <strong>{detailQ.data.accident.road_type_label}</strong> (VMA:{' '}
                    {detailQ.data.accident.vma ?? 'N/A'} km/h)
                  </div>
                  <div>
                    <span className="text-[#64748B]">{t('Conditions:')}</span>{' '}
                    <strong>
                      {detailQ.data.accident.weather_label} · {detailQ.data.accident.lighting_label}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[#64748B]">{t('Collision:')}</span>{' '}
                    <strong>{detailQ.data.accident.collision_label}</strong>
                  </div>
                </div>

                <div>
                  <h3 className="mb-2 font-semibold">
                    {t('Vehicles Involved (')}
                    {detailQ.data.vehicles.length})
                  </h3>
                  <div className="space-y-1.5">
                    {detailQ.data.vehicles.map((v) => (
                      <div
                        key={v.id_vehicule}
                        className="rounded-lg bg-slate-50 dark:bg-slate-800 p-2.5 flex justify-between"
                      >
                        <span>
                          <strong>{v.num_veh}</strong> · {v.catv_label}
                        </span>
                        <span className="text-[#64748B]">ID {v.id_vehicule}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h3 className="mb-2 font-semibold">
                    {t('Road Users Involved (')}
                    {detailQ.data.road_users.length})
                  </h3>
                  <div className="space-y-1.5">
                    {detailQ.data.road_users.map((u) => (
                      <div
                        key={u.id_usager}
                        className="rounded-lg bg-slate-50 dark:bg-slate-800 p-2.5 flex flex-wrap items-center justify-between gap-2"
                      >
                        <span>
                          <strong>{u.catu_label}</strong> ({u.num_veh}) · {u.sexe_label} {t('· Age')}{' '}
                          {u.age ?? 'N/A'} {t('· Trip:')} {u.trajet_label} {t('· Safety:')} {u.secu1_label}
                        </span>
                        <SeverityBadge code={u.grav} label={u.grav_label} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

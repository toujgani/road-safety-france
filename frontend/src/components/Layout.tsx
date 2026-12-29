import { t, lang, locale, languages, Language } from '../i18n';
import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bell,
  BrainCircuit,
  Building2,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronDown,
  Clock3,
  Database,
  Download,
  FileDown,
  Info,
  LayoutDashboard,
  Map as MapIcon,
  Menu,
  Moon,
  ArrowUpRight,
  Flame,
  Radio,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
import { apiGet, DEFAULT_FILTERS, GlobalFilters, toQueryString } from '../api/client';

interface Health {
  status: string;
  database: string;
  counts: { accidents: number; road_users: number };
  last_import?: { run_at: string; status: string };
}
interface Options {
  date_bounds: { min_date: string; max_date: string };
  departments: Array<{ dep_code: string; dep_name: string; accident_count: number }>;
  severities: Array<{ code: number; label: string }>;
}
interface City {
  com_code: string;
  city_name: string;
  dep_code: string;
  dep_name: string;
  accident_count: number;
}
const descriptions: Record<string, string> = {
  '/accidents': 'Explore accident records, vehicles and people involved.',
  '/locations': 'Compare local patterns by hour, day and road conditions.',
  '/map': 'Explore accident density by location and time of day.',
  '/time': 'Compare accident patterns across the day, week and year.',
  '/reports': 'Download filtered accident records or review the data quality report.',
  '/simulation': 'Replay historical accident records from 2024.',
};
const groups = [
  {
    title: 'Analytics',
    links: [
      { to: '/', label: 'Overview', icon: LayoutDashboard },
      { to: '/accidents', label: 'Accident explorer', icon: ChartNoAxesCombined },
      { to: '/locations', label: 'Cities & departments', icon: Building2 },
      { to: '/time', label: 'Time analysis', icon: Clock3 },
      { to: '/map', label: 'Heatmap & GPS', icon: MapIcon },
    ],
  },
  {
    title: 'Intelligence',
    links: [
      { to: '/predict', label: 'Risk prediction', icon: BrainCircuit },
      { to: '/simulation', label: 'Simulation', icon: Radio },
    ],
  },
  {
    title: 'Resources',
    links: [
      { to: '/data', label: 'Data management', icon: Database },
      { to: '/reports', label: 'Reports & exports', icon: FileDown },
      { to: '/about', label: 'About', icon: Info },
    ],
  },
];

type FilterProps = {
  filters: GlobalFilters;
  setFilters: React.Dispatch<React.SetStateAction<GlobalFilters>>;
};

function Toolbar({
  filters,
  setFilters,
  options,
  home,
  replay,
}: FilterProps & {
  options?: Options;
  home: boolean;
  replay: boolean;
}) {
  const [draft, setDraft] = useState(filters);
  const [dates, setDates] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const min = options?.date_bounds.min_date ?? DEFAULT_FILTERS.date_from;
  const max = options?.date_bounds.max_date ?? DEFAULT_FILTERS.date_to;
  const bounds = [filters.date_from, filters.date_to].map((d) => new Date(d + 'T00:00:00'));
  const dateFormat = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const range = dateFormat.formatRange(bounds[0], bounds[1]);
  const filteredDate = filters.date_from !== min || filters.date_to !== max;
  const dep = options?.departments.find((d) => d.dep_code === filters.dep_code);
  const severity = options?.severities.find((s) => String(s.code) === filters.grav);
  const open = (dateOnly: boolean) => {
    setDraft(filters);
    setDates(dateOnly);
    dialog.current?.showModal();
  };
  const clear = () => setFilters(DEFAULT_FILTERS);
  return (
    <>
      <div className="tools">
        {!replay && (
          <button
            className="control date"
            onClick={() => open(true)}
            aria-label={t('Date range') + ', ' + range}
          >
            <CalendarDays size={16} />
            {range}
            <ChevronDown size={14} />
          </button>
        )}
        <button className="control" onClick={() => open(false)}>
          <SlidersHorizontal size={16} />
          {replay ? t('Department') : t('Filters')}
        </button>
        {home && (
          <Link className="control primary" to="/reports">
            <Download size={16} />
            <span>{t('Export')}</span>
          </Link>
        )}
      </div>
      {(filters.dep_code || (!replay && (filters.grav || filteredDate))) && (
        <div className="active-filters">
          {filters.dep_code && (
            <button onClick={() => setFilters({ ...filters, dep_code: '', com_code: '' })}>
              {dep?.dep_name || filters.dep_code}
              {filters.com_code && ' · ' + filters.com_code}
              <X size={13} />
            </button>
          )}
          {!replay && filters.grav && (
            <button onClick={() => setFilters({ ...filters, grav: '' })}>
              {severity?.label || filters.grav}
              <X size={13} />
            </button>
          )}
          <button onClick={clear}>
            <RotateCcw size={13} />
            {t('Reset all')}
          </button>
        </div>
      )}
      <dialog
        className="filter-modal"
        ref={dialog}
        aria-labelledby="filter-title"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFilters(draft);
            dialog.current?.close();
          }}
        >
          <div className="flex items-center justify-between">
            <h2 id="filter-title">
              {dates ? t('Date range') : replay ? t('Department') : t('Filter accidents')}
            </h2>
            <button
              type="button"
              className="icon-btn"
              aria-label={t('Close')}
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </div>
          {!replay && (
            <div className="date-fields">
              <label>
                {t('Start date')}
                <input
                  type="date"
                  required
                  min={min}
                  max={draft.date_to || max}
                  value={draft.date_from}
                  onChange={(e) => setDraft({ ...draft, date_from: e.target.value })}
                />
              </label>
              <label>
                {t('End date')}
                <input
                  type="date"
                  required
                  min={draft.date_from || min}
                  max={max}
                  value={draft.date_to}
                  onChange={(e) => setDraft({ ...draft, date_to: e.target.value })}
                />
              </label>
            </div>
          )}
          {!dates && (
            <>
              <label>
                {t('Department')}
                <select
                  value={draft.dep_code}
                  onChange={(e) => setDraft({ ...draft, dep_code: e.target.value, com_code: '' })}
                >
                  <option value="">{t('All departments')}</option>
                  {options?.departments.map((d) => (
                    <option key={d.dep_code} value={d.dep_code}>
                      {d.dep_code} — {d.dep_name}
                    </option>
                  ))}
                </select>
              </label>
              {draft.com_code && (
                <button
                  type="button"
                  className="control"
                  onClick={() => setDraft({ ...draft, com_code: '' })}
                >
                  {t('City')} {draft.com_code}
                  <X size={14} />
                </button>
              )}
              {!replay && (
                <label>
                  {t('Highest injury severity')}
                  <select value={draft.grav} onChange={(e) => setDraft({ ...draft, grav: e.target.value })}>
                    <option value="">{t('All severities')}</option>
                    {options?.severities.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
          <div className="flex justify-between gap-2 pt-2">
            <button
              type="button"
              className="control"
              onClick={() =>
                setDraft(
                  dates
                    ? { ...draft, date_from: min, date_to: max }
                    : replay
                      ? { ...draft, dep_code: '', com_code: '' }
                      : DEFAULT_FILTERS,
                )
              }
            >
              <RotateCcw size={15} />
              {t('Reset')}
            </button>
            <button className="control primary">{t(dates ? 'Apply dates' : 'Apply filters')}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}

export function Layout({
  filters,
  setFilters,
  children,
  switchLanguage,
}: FilterProps & { children: React.ReactNode; switchLanguage: (l: Language) => void }) {
  const [dark, setDark] = useState(() => localStorage.getItem('rs-theme') === 'dark');
  const [menu, setMenu] = useState(false);
  const [panel, setPanel] = useState<'search' | 'status' | null>(null);
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const header = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const home = pathname === '/';
  const pageName = groups.flatMap((g) => g.links).find((a) => a.to === pathname)?.label;
  const { data: health, isError } = useQuery({
    queryKey: ['health'],
    queryFn: () => apiGet<Health>('/api/health'),
    refetchInterval: 60000,
  });
  const { data: options } = useQuery({
    queryKey: ['filter-options'],
    queryFn: () => apiGet<Options>('/api/filters/options'),
  });
  const results = useQuery({
    queryKey: ['header-city-search', query],
    queryFn: () => apiGet<City[]>('/api/cities/search' + toQueryString({ q: query.trim(), limit: 12 })),
    enabled: panel === 'search' && !!query.trim(),
  });
  function choose(city: City) {
    setFilters((f) => ({ ...f, dep_code: city.dep_code, com_code: city.com_code }));
    setQuery('');
    setPanel(null);
    navigate('/locations');
  }
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('rs-theme', dark ? 'dark' : 'light');
  }, [dark]);
  useEffect(() => {
    setMenu(false);
    setPanel(null);
    window.scrollTo(0, 0);
    document.title = t(pageName || 'Overview') + ' · Road Safety France';
  }, [pathname, pageName]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setPanel(null);
        setMenu(false);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setMenu(false);
        input.current?.focus();
        input.current?.select();
        setPanel('search');
      }
    }
    const outside = (e: PointerEvent) => {
      if (!header.current?.contains(e.target as Node)) setPanel(null);
    };
    window.addEventListener('keydown', key);
    window.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('pointerdown', outside);
    };
  }, []);
  return (
    <div className="shell">
      {menu && <div className="scrim" onClick={() => setMenu(false)} />}
      <aside className={'rail' + (menu ? ' opened' : '')}>
        <div className="brand">
          <Link to="/" onClick={() => setMenu(false)}>
            <img src="/road.svg" alt="" width={39} />
            <span>
              {t('Road Safety')}
              <small>{t('France')}</small>
            </span>
          </Link>
          <button
            className="icon-btn mobile-menu"
            aria-label={t('Close menu')}
            onClick={() => setMenu(false)}
          >
            <X />
          </button>
        </div>
        <nav aria-label={t('Main')}>
          {groups.map((group) => (
            <section key={t(group.title)}>
              <h2>{t(group.title)}</h2>
              {group.links.map(({ to, label, icon: Icon }) => (
                <NavLink key={to} to={to} end onClick={() => setMenu(false)}>
                  <Icon size={18} strokeWidth={1.8} />
                  {t(label)}
                </NavLink>
              ))}
            </section>
          ))}
        </nav>
        <div className="landscape" />
        <Link className="source" to="/data" onClick={() => setMenu(false)}>
          <Database size={18} />
          <div>
            BAAC 2024<small>{t('Source · ONISR France')}</small>
          </div>
        </Link>
      </aside>
      <div className="canvas">
        <header className="topbar" ref={header}>
          <button className="icon-btn mobile-menu" onClick={() => setMenu(true)} aria-label={t('Open menu')}>
            <Menu />
          </button>
          <div
            className="city-search"
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setPanel(null);
            }}
          >
            <Search size={18} />
            <input
              type="search"
              ref={input}
              aria-label={t('Search by city or INSEE code')}
              placeholder={t('Search city or INSEE code…')}
              value={query}
              onFocus={() => setPanel('search')}
              onClick={() => setPanel('search')}
              onChange={(e) => {
                setQuery(e.target.value);
                setPanel('search');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && panel === 'search' && results.data?.[0]) choose(results.data[0]);
                if (e.key === 'ArrowDown')
                  header.current?.querySelector<HTMLButtonElement>('.results button')?.focus();
              }}
            />
            <kbd>⌘ K</kbd>
            {panel === 'search' && query.trim() && (
              <div className="popup results">
                {results.data?.length ? (
                  results.data.map((city) => (
                    <button key={city.com_code} onClick={() => choose(city)}>
                      <span>
                        {city.city_name}
                        <small>
                          {city.com_code} · {city.dep_name}
                        </small>
                      </span>
                      <span>
                        {city.accident_count.toLocaleString(locale)} {t('accidents')}
                      </span>
                    </button>
                  ))
                ) : (
                  <p>
                    {results.isError
                      ? t('Search unavailable')
                      : results.isFetching
                        ? t('Searching…')
                        : t('No matching city found.')}
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="top-actions">
            <label className="language" title={t('Language')}>
              <span>{lang.toUpperCase()}</span>
              <ChevronDown size={14} />
              <select
                aria-label={t('Language')}
                value={lang}
                onChange={(e) => switchLanguage(e.target.value as Language)}
              >
                {Object.entries(languages).map(([code, name]) => (
                  <option key={code} value={code} lang={code}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            {home && (
              <Link to="/map" className="quick-map">
                <Flame size={16} />
                {t('Heatmap')}
                <ArrowUpRight size={14} />
              </Link>
            )}
            <button className="status" onClick={() => setPanel(panel === 'status' ? null : 'status')}>
              <i className={health?.status === 'ok' ? 'online' : ''} />
              {isError ? t('Offline') : health ? t('System online') : t('Connecting…')}
            </button>
            <button
              className="icon-btn"
              aria-label={dark ? t('Light mode') : t('Dark mode')}
              onClick={() => {
                setDark(!dark);
                setPanel(null);
              }}
            >
              {dark ? <Sun /> : <Moon />}
            </button>
            <button
              className="icon-btn"
              aria-label={t('System notifications')}
              aria-expanded={panel === 'status'}
              onClick={() => setPanel(panel === 'status' ? null : 'status')}
            >
              <Bell />
            </button>
            {panel === 'status' && (
              <div className="popup info-panel">
                <strong>{t('Data status')}</strong>
                {health ? (
                  <>
                    <p>
                      {health.counts.accidents.toLocaleString(locale)} {t('accidents ·')}{' '}
                      {health.counts.road_users.toLocaleString(locale)} {t('road users')}
                    </p>
                    <p>{health.database}</p>
                    {health.last_import && (
                      <p>
                        {t('Last import ·')} {new Date(health.last_import.run_at).toLocaleString(locale)}
                      </p>
                    )}
                    <Link to="/data" onClick={() => setPanel(null)}>
                      {t('View data quality →')}
                    </Link>
                  </>
                ) : (
                  <p>{isError ? t('Connection failed') : t('Connecting…')}</p>
                )}
              </div>
            )}
          </div>
        </header>
        <main key={pathname}>
          {(home || descriptions[pathname]) && (
            <div className="page-tools">
              {home ? (
                <div>
                  <h1>{t('Road safety overview')}</h1>
                  <p>
                    {options?.departments.find((d) => d.dep_code === filters.dep_code)?.dep_name ||
                      t('France')}{' '}
                    · {filters.com_code ? t('Commune ') + filters.com_code : t('Road accident statistics')} ·
                    2024
                  </p>
                </div>
              ) : (
                <div>
                  <h1>{t(pageName || 'Overview')}</h1>
                  <p>{t(descriptions[pathname])}</p>
                </div>
              )}
              <Toolbar
                key={pathname}
                {...{ filters, setFilters, options, home }}
                replay={pathname === '/simulation'}
              />
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}

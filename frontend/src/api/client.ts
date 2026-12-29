import { localizeRows } from '../i18n';
export interface GlobalFilters {
  date_from: string;
  date_to: string;
  dep_code: string;
  com_code: string;
  grav: string;
  atm: string;
  catr: string;
}

export const DEFAULT_FILTERS: GlobalFilters = {
  date_from: '2024-01-01',
  date_to: '2024-12-31',
  dep_code: '',
  com_code: '',
  grav: '',
  atm: '',
  catr: '',
};

export function toQueryString(filters: object): string {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      params.set(k, String(v));
    }
  });
  const s = params.toString();
  return s ? `?${s}` : '';
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!path.startsWith('/api/map/geojson') && !path.startsWith('/api/map/density')) localizeRows(data);
  return data;
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(errText || `HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!path.startsWith('/api/map/geojson') && !path.startsWith('/api/map/density')) localizeRows(data);
  return data;
}

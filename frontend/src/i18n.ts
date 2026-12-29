import labels from './languages.json';
export const languages = { fr: 'Français', en: 'English', ar: 'العربية' };
export type Language = keyof typeof languages;
const stored = localStorage.getItem('rs-language');
export let lang: Language = stored === 'en' || stored === 'ar' ? stored : 'fr';
export let locale: string;
export function changeLanguage(value: Language) {
  lang = value;
  locale = { fr: 'fr-FR', en: 'en-GB', ar: 'ar-EG-u-nu-latn' }[lang];
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  localStorage.setItem('rs-language', lang);
}
changeLanguage(lang);
export function tr(en: string, fr: string, ar: string) {
  return lang === 'fr' ? fr : lang === 'ar' ? ar : en;
}
const words: Record<string, string[]> = labels;
export function t(key: string): string {
  if (!key || lang === 'en') return key;
  const word = words[key.trim()]?.[lang === 'fr' ? 0 : 1];
  if (word) return key.replace(key.trim(), word);
  if (key.includes(' · ')) return key.split(' · ').map(t).join(' · ');
  return key;
}
export const shortLabel = (s: string) => (lang === 'ar' ? s : s.slice(0, lang === 'fr' ? 4 : 3));

// Translate display labels only. Database keys, place names and addresses stay intact.
export function localizeRows(data: unknown): void {
  if (lang === 'en' || !data || typeof data !== 'object') return;
  if (Array.isArray(data)) {
    if (typeof data[0] === 'object' && !Array.isArray(data[0])) data.forEach(localizeRows);
    return;
  }
  for (const [key, value] of Object.entries(data)) {
    if (
      typeof value === 'string' &&
      /(^label$|_label$|^weekday$|^season$|^period$|^lighting_period$)/.test(key)
    )
      (data as Record<string, unknown>)[key] = t(value);
    else if (typeof value === 'object') localizeRows(value);
  }
}

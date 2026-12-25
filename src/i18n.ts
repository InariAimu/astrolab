import { useSyncExternalStore } from 'react';
import { messages, errors } from './i18n/messages.ts';

export type Locale = 'zh-CN' | 'en';
export type LanguagePreference = 'system' | Locale;
const key = 'astrolab.language';
const listeners = new Set<() => void>();

export function resolveLocale(preference: LanguagePreference, system = globalThis.navigator?.language ?? ''): Locale {
  return preference === 'system' ? (/^zh/i.test(system) ? 'zh-CN' : 'en') : preference;
}

function readPreference(): LanguagePreference {
  try {
    const stored = globalThis.window?.localStorage.getItem(key);
    if (stored === 'zh-CN' || stored === 'en') return stored;
  } catch { /* Storage may be disabled. */ }
  return 'system';
}

let preference = readPreference();
let locale = resolveLocale(preference);
export const getLocale = () => locale;
export const languagePreference = () => preference;

function publish(next: LanguagePreference) {
  preference = next;
  locale = resolveLocale(next);
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
  listeners.forEach(listener => listener());
}

export function setLanguage(next: LanguagePreference) {
  try { globalThis.window?.localStorage.setItem(key, next); } catch { /* Keep the session preference. */ }
  publish(next);
}

if (typeof window !== 'undefined') {
  publish(preference);
  window.addEventListener('languagechange', () => {
    if (preference === 'system') publish('system');
  });
  window.addEventListener('storage', e => {
    if (e.key === key || e.key === null) publish(readPreference());
  });
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useLocale() {
  // Both can change independently when following the system.
  useSyncExternalStore(subscribe, languagePreference);
  return useSyncExternalStore(subscribe, getLocale);
}

export function tr(source: string, ...values: (string | number)[]) {
  const text = locale === 'en' ? messages[source] ?? source : source;
  if (!values.length) return text;
  return text.replace(/\{(\d+)(:s)?\}/g, (_, index, suffix) => {
    const value = values[index];
    if (suffix) return value === 1 ? '' : 's';
    return typeof value === 'number' ? number(value) : value;
  });
}

export const number = (n: number) => n.toLocaleString(locale);
export const dateTime = (value: string | Date) => new Date(value).toLocaleString(locale, { hour12: false });
export function duration(seconds: number) {
  const s = Math.round(seconds);
  const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  const units = locale === 'en' ? ['h', 'm', 's'] : ['时', '分', '秒'];
  return parts.map((v, i) => v ? v + units[i] : '').filter(Boolean).join(' ') || '0' + units[2];
}

export function errorText(error: unknown) {
  const text = error instanceof Error ? error.message : String(error).replace(/^Error: /, '');
  if (locale !== 'en') return text;
  if (Object.hasOwn(messages, text)) return messages[text];
  let result = text.replace(/同步服务不兼容，需要 AstroLab Sync 协议 (\d+)，服务端协议为 (.*?)。请同时升级两端，本机数据已保留/g,
    'Incompatible AstroLab Sync protocol (expected $1, got $2). Update both ends. Local data is safe.')
    .replace(/请使用 \.(\w+) 扩展名/g, 'Use the .$1 extension.')
    .replace(/文件格式 (\w+) 与 \.(\w+) 不符/g, 'File format $1 does not match .$2')
    .replace(/ 版本 (.+?): /g, ' version $1: ');
  for (const [source, english] of Object.entries(errors)) result = result.replaceAll(source, english);
  return result;
}

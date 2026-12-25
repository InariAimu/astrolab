import type { PlanItem, Site, SkyWindow } from '../data';
import { duration, tr } from '../i18n.ts';
import type { geometry } from './windows.js';

type Rotation = { rot: number[][] };
type Observer = object;
export type Astronomy = {
  Observer: new (lat: number, lon: number, elevation: number) => Observer;
  Rotation_EQJ_HOR(time: Date, observer: Observer): Rotation;
  Equator(body: string, time: Date, observer: Observer, ofDate: boolean, aberration: boolean): { ra: number; dec: number };
  Illumination(body: string, time: Date): { phase_fraction: number };
};

export function loadScript(file: string, global: 'CAT' | 'Astronomy') {
  if (global in window) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const element = document.createElement('script');
    element.src = '/atlas/' + file;
    element.onload = () => global in window ? resolve() : reject(new Error(file));
    element.onerror = () => { element.remove(); reject(new Error(file)); };
    document.head.append(element);
  });
}

let astronomy: Promise<Astronomy> | undefined;
export function loadAstronomy() {
  return astronomy ??= loadScript('astronomy.js', 'Astronomy')
    .then(() => (window as typeof window & { Astronomy: Astronomy }).Astronomy)
    .catch(error => { astronomy = undefined; throw error; });
}

export function selectedSite(active: Site[], prefs: Record<string, unknown>) {
  return active.find(s => s.id === prefs.selectedSiteId) ?? active.find(s => s.id === prefs.defaultSite) ?? active[0];
}

export function siteWindows(site: Site): SkyWindow[] {
  return site.windows?.length ? site.windows : [{ id: '', name: tr('开阔地'), kind: 'open' }];
}

const pad = (n: number) => String(n).padStart(2, '0');
export const dateString = (d: Date) => [String(d.getFullYear()).padStart(4, '0'), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
export const hm = (d: Date) => pad(d.getHours()) + ':' + pad(d.getMinutes());
export const stamp = (d: Date) => dateString(d) + ' ' + hm(d);
export function hms(degrees: number, hours = true, gap = '', compact = false) {
  const unit = compact ? 60 : 1;
  const n = Math.round(Math.abs(degrees) * 3600 / (hours ? 15 : 1) / unit) * unit;
  return (hours ? '' : degrees < 0 ? '−' : '+') + pad(Math.floor(n / 3600) % (hours ? 24 : 360)) +
    (hours ? 'ʰ' : '°') + gap + pad(Math.floor(n / 60) % 60) + (hours ? 'ᵐ' : '′') +
    (compact ? '' : gap + pad(n % 60) + (hours ? 'ˢ' : '″'));
}

const D = Math.PI / 180;
export const minute = 60_000;
export const day = 1440 * minute;
export const dir = (x: number, y: number) =>
  [Math.cos(y * D) * Math.cos(x * D), Math.cos(y * D) * Math.sin(x * D), Math.sin(y * D)];
export function rotate({ rot: m }: Rotation, p: number[]) {
  return [0, 1, 2].map(i => p[0] * m[0][i] + p[1] * m[1][i] + p[2] * m[2][i]);
}
const clamp = (v: number) => Math.max(-1, Math.min(1, v));
export function horizontal(p: number[], r: Rotation) {
  const [x, y, z] = rotate(r, p);
  return [(360 - Math.atan2(y, x) / D) % 360, Math.asin(clamp(z)) / D];
}
export function separation(a: number[], b: number[]) {
  return Math.acos(clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) / D;
}

type Position = Pick<Site, 'lat' | 'lon' | 'elevationM'>;
type Band = { start: number; end: number; kind: 'day' | 'twilight' | 'night' };
type Sample = { t: number; r: Rotation; s: number };
export type Night = ReturnType<typeof nightModel>;
export type Slot = { start: number; end: number; m: number; peak: number; seconds: number };
export type Forecast = ReturnType<typeof forecast>;
export const rangeText = ({ start, end }: Pick<Slot, 'start' | 'end'>) => hm(new Date(start)) + ' – ' + hm(new Date(end));
export const peakText = (peak: number) => tr('最高 {0}°', Math.round(peak));
export const minuteText = (seconds: number) => duration(seconds < 60 ? seconds : Math.floor(seconds / 60) * 60);
export const availability = (goal: number, f?: Forecast) => !f?.slots.length ? 'unavailable' : f.seconds >= goal ? 'enough' : 'partial';

function body(A: Astronomy, observer: Observer, name: string, t: Date) {
  const p = A.Equator(name, t, observer, false, true);
  return dir(15 * p.ra, p.dec);
}

export function tonight(A: Astronomy | undefined, site: Position | undefined, now = new Date()) {
  const start = new Date(now);
  start.setSeconds(0, 0);
  if (start.getHours() >= 18) return start;
  // Before dawn (or at an early winter dusk), don't skip an ongoing night.
  if (A && site) {
    const observer = new A.Observer(site.lat, site.lon, site.elevationM ?? 0);
    const sun = body(A, observer, 'Sun', start);
    if (horizontal(sun, A.Rotation_EQJ_HOR(start, observer))[1] <= -18) return start;
  }
  start.setHours(18, 0);
  return start;
}

// One observer and one rotation per minute for the entire queue. The last
// sample closes the chart and any open slot, but is never counted as exposure.
export function nightModel(A: Astronomy, site: Position, from: Date) {
  const start = Math.floor(+from / minute) * minute;
  const observer = new A.Observer(site.lat, site.lon, site.elevationM ?? 0);
  function sample(t: number) {
    const date = new Date(t);
    const r = A.Rotation_EQJ_HOR(date, observer);
    return { t, r, s: horizontal(body(A, observer, 'Sun', date), r)[1] };
  }
  const samples: Sample[] = [], bands: Band[] = [];
  for (let t = start; t <= start + day; t += minute) {
    const point = sample(t);
    samples.push(point);
    if (t === start + day) break;
    // Astronomical night is independent of the site's imaging threshold.
    const kind = point.s <= -18 ? 'night' : point.s > 0 ? 'day' : 'twilight';
    const last = bands.at(-1);
    if (last?.kind === kind) last.end = t + minute;
    else bands.push({ start: t, end: t + minute, kind });
  }
  const dark = bands.find(b => b.kind === 'night');
  const night = dark && { ...dark };
  // A late start can split one night across the chart edges. Show actual
  // dusk/dawn in the summary while leaving the timeline clipped to 24 h.
  if (night && bands.length > 1) {
    if (night.start === start) {
      while (night.start > night.end - day && sample(night.start - minute).s <= -18) night.start -= minute;
    } else if (night.end === start + day) {
      while (night.end < night.start + day && sample(night.end).s <= -18) night.end += minute;
    }
  }
  const date = new Date(start);
  return { start, samples, bands, night, moon: body(A, observer, 'Moon', date),
    illumination: A.Illumination('Moon', date).phase_fraction * 100 };
}

export function forecast(model: Night, site: Pick<Site, 'twilight' | 'efficiency'>,
  boundary: ReturnType<typeof geometry>, target: number[], chart = false) {
  const slots: Slot[] = [];
  const series: { t: number; a: number; h: number; s: number; ok: boolean }[] = [];
  let open: Slot | undefined;
  for (const { t, r, s } of model.samples) {
    const dark = s <= site.twilight && t < model.start + day;
    if (!chart && !dark && !open) continue;
    const [a, h] = horizontal(target, r);
    const ok = dark && boundary.contains(a, h);
    if (chart) series.push({ t, a, h, s, ok });
    if (ok) {
      open ??= { start: t, end: t, m: 0, peak: h, seconds: 0 };
      open.peak = Math.max(open.peak, h);
      open.m++;
    } else if (open) {
      open.end = t;
      open.seconds = Math.floor(open.m * 60 * site.efficiency / 100);
      slots.push(open);
      open = undefined;
    }
  }
  return { slots, series, seconds: slots.reduce((sum, slot) => sum + slot.seconds, 0),
    peak: slots.length ? Math.max(...slots.map(slot => slot.peak)) : null,
    moonDistance: separation(target, model.moon) };
}

type ExportRow = Pick<PlanItem, 'ra' | 'dec' | 'goal'> & { title: string; slots: Slot[] };
export function planCsv(items: ExportRow[], site: Site, windowDef: SkyWindow) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const rows: (string | number)[][] = [[tr('目标'), tr('赤经J2000度'), tr('赤纬J2000度'), tr('本机时区'),
    tr('起始'), tr('截止'), tr('窗口分钟'), tr('最高高度'), tr('可积累秒'), tr('目标有效秒'), tr('有效帧比例'),
    tr('场地模式'), tr('太阳最高度'), tr('开阔地最低高度')]];
  for (const q of items) {
    for (const s of q.slots.length ? q.slots : [null]) {
      rows.push([q.title, q.ra, q.dec, zone, s ? stamp(new Date(s.start)) : '', s ? stamp(new Date(s.end)) : '',
        s?.m ?? 0, s?.peak.toFixed(2) ?? '', s?.seconds ?? 0, q.goal, site.efficiency,
        windowDef.kind, site.twilight, windowDef.minAltitude ?? site.minAltitude]);
    }
  }
  return '\ufeff' + rows.map(row => row.map(v => '"' + String(v).replaceAll('"', '""') + '"').join(',')).join('\r\n');
}

export function exportPlans(items: ExportRow[], site: Site, windowDef: SkyWindow, time: Date) {
  const a = document.createElement('a');
  a.download = 'S50_' + dateString(time) + '.csv';
  const url = URL.createObjectURL(new Blob([planCsv(items, site, windowDef)], { type: 'text/csv;charset=utf-8' }));
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

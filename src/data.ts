import { duration, tr } from './i18n';
import { desktopCatalog, norm, commonName } from './i18n/targets';
export { norm };
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
export type Session = [string, string, number, number, string, number, string, string];
export const roles = { featured: '精选', stack: '原叠', variant: '衍生', archive: '过程稿' };
export type Role = keyof typeof roles;
export type ImageInfo = {
  role?: Role;
  group?: string;
  targets?: string[];
  src?: string;
  label?: string;
  frames?: number;
  size: [number, number];
  kind?: string;
  path: string;
  bytes: number;
  sky: [number, number];
  solution: string;
  n?: number;
  rms?: number;
  range?: [number, number];
  grid?: [number, number];
  seconds?: number;
};
export type Work = ImageInfo & {
  kind: string;
  seconds: number;
  id: string;
  name: string;
  order: number;
  times: Session[];
  mainTargets?: string[];
  variants: ImageInfo[];
  patches?: { id: string; name: string; goal: number; ra: number; dec: number; baseline: number }[];
};
export type PlanItem = {
  key: string; id: string; name: string; patch: string; ra: number; dec: number; goal: number;
  target?: string; src?: string; custom?: boolean; completed?: boolean;
};
export type PlanEdit = { add: PlanItem[] } | { key: string; goal: number } |
  { key: string; move: -1 | 1 } |
  { key: string; completed: boolean } | { key: string; remove: true };
export type Mark = { favorite: boolean; note: string; id: string };
export type Photo = {
  id: string;
  width: number;
  height: number;
  work: Work;
  im: ImageInfo & { seconds: number; role: Role; targets: string[] };
  url: string;
  mark: Mark;
};
export type Device = {
  id: string;
  name: string;
  active: boolean;
  manufacturer?: string;
  kind?: string;
  apertureMm?: number;
  focalLengthMm?: number;
  sensor?: string;
  description?: string;
};
export type SkyWindow = { id: string; name: string; kind: 'open' | 'horizon' | 'polygon';
  minAltitude?: number; points?: [number, number][] };
export type Site = {
  id: string; name: string; active: boolean; private: boolean; kind?: string;
  lat: number; lon: number; elevationM?: number; bortle?: number; timeZone?: string;
  minAltitude: number; twilight: number; efficiency: number; description?: string; windows?: SkyWindow[];
};
export type Capture = {
  siteId?: string;
  id: string;
  workId: string;
  start: string;
  target: string;
  deviceId?: string;
  ambientC?: number;
  sensorC?: number;
  humidity?: number;
  gain?: number;
  note?: string;
};
export type SyncConfig = { url: string; deviceId: string; enabled: boolean };
export type SyncResult = {
  device: string; url: string; time: string; downloaded: number; uploaded: number;
  records?: number; cursor?: number; conflicts: number; skyChanged?: boolean;
};
export type Library = {
  catalog: Record<string, string[]>;
  observationIds: Record<string, string[]>;
  root: string;
  config: string;
  stats: { frames: number; images: number; sessions: number; seconds: number; works: number; gridWorks: number; gridImages: number };
  prefs: Record<string, unknown>;
  entities: Record<string, unknown>;
  sync: {
    config: SyncConfig;
    hasToken: boolean;
    last?: SyncResult;
    conflicts: string[];
    pending: number;
  };
};
export function sites(db: Library) {
  return Object.entries(db.entities).filter(([key]) => key.startsWith('sites/'))
    .map(([,v]) => v as Site).sort((a,b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}
export function devices(db: Library) {
  return Object.entries(db.entities).filter(([key]) => key.startsWith('devices/'))
    .map(([,v]) => v as Device).sort((a,b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}
export function observation(db: Library, w: Work, slot: number) {
  const t = w.times[slot];
  const id = db.observationIds[w.id][slot];
  const capture = db.entities['captures/' + id] as Capture | undefined;
  const device = capture?.deviceId ? db.entities['devices/' + capture.deviceId] as Device : undefined;
  const site = capture?.siteId ? db.entities['sites/' + capture.siteId] as Site : undefined;
  return { id, w, t, capture, device, site };
}
export type Observation = ReturnType<typeof observation>;
export async function load() {
  const db = await invoke<Library>('library');
  db.catalog = desktopCatalog(db.catalog);
  return db;
}
// The backend waits for locks off the UI thread. Keep successive edits in input order.
let writes = Promise.resolve();
export function persist(key: string, value: unknown) {
  const next = writes.then(() => invoke<void>('save', { key, value }));
  writes = next.catch(() => {});
  return next;
}
export const queue = (db: Library) => (db.entities['plans/queue'] as { items: PlanItem[] })?.items ?? [];
export const url = (db: Library, im: ImageInfo) => convertFileSrc(db.root + '/' + im.path);
export const time = duration;
export const sum = (rows: Session[]) => rows.reduce((a, r) => a + r[5], 0);
export const label = (id: string) => id.replace(/^(M|NGC|IC)(\d)/, '$1 $2');
export const yearOf = (w: Work) => [...new Set(w.times.map((t) => t[0].slice(0, 4)))].join(' · ');
export const imageFormat = (im: ImageInfo) => im.path.endsWith('.webp') ? 'WebP' : 'PNG';
export const filename = (p: Photo) => p.id + '.' + imageFormat(p.im).toLowerCase();
export const statsOf = (p: Photo) => time(p.im.frames ? p.im.frames * p.im.seconds : sum(p.work.times));
export const workList = (db: Library) =>
  Object.entries(db.entities)
    .filter(([k]) => k.startsWith('works/'))
    .map(([, v]) => v as Work)
    .sort((a, b) => a.order - b.order);
export const targetKey = (db: Library, tag: string) => db.catalog[norm(tag)]?.[0] ?? norm(tag);
export const targets = (w: Work) => w.targets ?? [...new Set(w.times.map(t => t[6] || w.id))];
// Use the original sky key for new entries. Legacy variants can have different
// keys for the same work-level patch, so link suggestions by work and patch ID.
export function suggestions(db: Library, work: Work) {
  const target = targetKey(db, work.mainTargets?.[0] ?? targets(work)[0] ?? work.id);
  const planned = new Map(queue(db).filter(q => q.id === work.id && q.patch).map(q => [q.patch, q]));
  return (work.patches ?? []).map(p => {
    const item: PlanItem = {
      key: JSON.stringify([work.id, target, null, p.id, null]), id: work.id, target, src: work.id,
      patch: p.id, name: label(target) + ' ' + p.id + ' ' + p.name,
      ra: p.ra, dec: p.dec, goal: p.goal, custom: false,
    };
    return { patch: p, item, existing: planned.get(p.id) };
  });
}
export function workTags(db: Library, w: Work) {
  const tags = [...targets(w), ...w.mainTargets ?? [], ...w.variants.flatMap(v => v.targets ?? [])];
  return [...new Set(tags.map(tag => targetKey(db, tag)))];
}
// Canonicalize only known catalog aliases. Free-form target tags stay as entered.
export const displayTag = (db: Library, tag: string) => db.catalog[norm(tag)]?.[0] ?? tag;
export const targetTitle = (id: string) => [label(id), commonName(id)].filter(Boolean).join(' ');
export const targetLabel = (tags: string[]) => tags.map(targetTitle).join(' · ');
export function planTitle(item: PlanItem) {
  if (item.custom) return item.name.replace(/^自选坐标(?= |$)/, tr('自选坐标'));
  const tag = item.target ?? item.id;
  return item.name === label(tag) ? targetTitle(tag) : item.name;
}
export const photos = (db: Library, w: Work): Photo[] =>
  [w, ...w.variants].map((im) => {
    const id = im.src || w.id;
    return {
      id,
      work: w,
      im: { ...im, seconds: im.seconds ?? w.seconds, role: im.role ?? (im.src ? 'variant' : 'featured'),
        targets: ((im.src ? im.targets : w.mainTargets) ?? targets(w)).map(t => displayTag(db, t)) },
      width: im.size[0],
      height: im.size[1],
      url: url(db, im),
      mark: (db.entities['marks/' + id] as Mark) || { id, favorite: false, note: '' },
    };
  });
export function astroView(db: Library) {
  return workList(db).map((w) => ({
    ...w,
    targets: targets(w),
    tags: workTags(db, w),
    url: url(db, w),
    variants: w.variants.map((v) => ({ ...v, url: url(db, v) })),
  }));
}

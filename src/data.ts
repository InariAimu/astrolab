import { duration, tr } from './i18n.ts';
import { desktopCatalog, norm, commonName } from './i18n/targets.ts';
export { norm };
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
export type Session = [string, string, number, number, string, number, string, string];
export const mountModes = { altaz: '经纬仪', equatorial: '赤道仪' };
export type MountMode = keyof typeof mountModes;
export const mountName = (mode?: MountMode) => mode ? tr(mountModes[mode]) : tr('未记录');
export type VideoSession = {
  recordingId: string;
  start?: string;
  end?: string;
  durationSeconds?: number;
  frameIntervalUs?: number;
  totalFrames?: number;
  qualifiedFrames?: number;
  exposureSeconds?: number;
  filter?: string;
  format?: string;
  frameSize?: [number, number];
};
export type Selection = {
  recordingId: string;
  globalFrames?: number;
  regions?: number;
  framesPerRegion?: number;
  unionFrames?: number;
};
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
  sky?: [number, number];
  solution?: string;
  orientation?: string;
  imagingMethod?: string;
  color?: string;
  selections?: Selection[];
  n?: number;
  rms?: number;
  range?: [number, number];
  grid?: [number, number];
  seconds?: number;
};
export type Work = ImageInfo & {
  kind: string;
  subjectType?: 'deepSky' | 'moon' | 'sun';
  videoSessions?: VideoSession[];
  observedAt?: string;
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
  im: ImageInfo & { role: Role; targets: string[] };
  url: string;
  mark: Mark;
};
export type Device = {
  supportedMountModes?: MountMode[];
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
  workId?: string;
  start?: string;
  target?: string;
  recordingId?: string;
  mountMode?: MountMode;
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
  stats: { recordings?: number; videoSeconds?: number | null; videoFrames?: number | null;
    frames: number; images: number; sessions: number; seconds: number; works: number; gridWorks: number; gridImages: number };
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
export const isSolar = (w: Work) => w.subjectType === 'moon' || w.subjectType === 'sun';
export const subjectName = (w: Work) =>
  w.subjectType === 'moon' ? tr('月球') : w.subjectType === 'sun' ? tr('太阳') : tr('深空');

// Keep the original timestamp on the record. Group by Beijing wall time and
// preserve fractional seconds when converting UTC or another numeric offset.
export function beijing(iso?: string) {
  if (!iso || iso.length === 10) return iso ?? '';
  const date = new Date(Date.parse(iso) + 8 * 3600000);
  if (!Number.isFinite(date.getTime())) return iso;
  return date.toISOString().slice(0, 19) + (iso.match(/\.\d+/)?.[0] ?? '');
}
export function workStarts(w: Work): string[] {
  if (!isSolar(w)) return w.times.map(t => t[0]);
  return w.videoSessions?.length ? w.videoSessions.map(v => beijing(v.start)) : [beijing(w.observedAt)];
}
export function observation(db: Library, w: Work, slot: number) {
  const id = db.observationIds[w.id][slot];
  const capture = db.entities['captures/' + id] as Capture | undefined;
  const device = capture?.deviceId ? db.entities['devices/' + capture.deviceId] as Device : undefined;
  const site = capture?.siteId ? db.entities['sites/' + capture.siteId] as Site : undefined;
  const common = { id, w, capture, device, site };
  const video = w.videoSessions?.[slot];
  if (video) return { ...common, video, t: undefined, start: beijing(video.start), end: beijing(video.end),
    target: subjectName(w), filter: video.filter };
  const t = w.times[slot];
  return { ...common, t, video: undefined, start: t[0], end: t[1], target: t[6], filter: t[4] };
}
export type Observation = ReturnType<typeof observation>;
export const uniqueObservations = (rows: Observation[]) => [...new Map(rows.map(o => [o.id, o])).values()];
export function totals(rows: Observation[]) {
  const deep = rows.flatMap(r => r.t ? [r.t] : []);
  const videos = rows.flatMap(r => r.video ? [r.video] : []);
  return {
    seconds: sum(deep), frames: deep.reduce((n,t) => n + t[2], 0),
    recordings: videos.length,
    videoFrames: videos.reduce<number | null>((n,v) => v.totalFrames == null ? n : (n ?? 0) + v.totalFrames, null),
    videoSeconds: videos.reduce<number | null>((n,v) => v.durationSeconds == null ? n : (n ?? 0) + v.durationSeconds, null),
  };
}
export const videoTime = (seconds?: number | null) =>
  seconds == null ? tr('未记录') : Number.isInteger(seconds) ? time(seconds) : seconds + ' s';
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
export const yearOf = (w: Work) => [...new Set(workStarts(w).filter(Boolean).map(s => s.slice(0, 4)))].join(' · ');
export const imageFormat = (im: ImageInfo) => im.path.endsWith('.webp') ? 'WebP' : 'PNG';
export const filename = (p: Photo) => p.id + '.' + imageFormat(p.im).toLowerCase();
export function statsOf(p: Photo) {
  if (isSolar(p.work)) {
    const sessions = p.work.videoSessions ?? [];
    if (!sessions.length) return subjectName(p.work);
    const duration = sessions.reduce((n,v) => n + (v.durationSeconds ?? 0), 0);
    return sessions.every(v => v.durationSeconds != null) ? tr('录像 {0}', videoTime(duration)) : tr('{0} 段录像', sessions.length);
  }
  return time(p.im.frames && p.im.seconds ? p.im.frames * p.im.seconds : sum(p.work.times));
}
export const workList = (db: Library) =>
  Object.entries(db.entities)
    .filter(([k]) => k.startsWith('works/'))
    .map(([, v]) => v as Work)
    .sort((a, b) => a.order - b.order);
export const targetKey = (db: Library, tag: string) => db.catalog[norm(tag)]?.[0] ?? norm(tag);
export const targets = (w: Work) => w.targets ?? (isSolar(w) ? [subjectName(w)] : [...new Set(w.times.map(t => t[6] || w.id))]);
// Use the original sky key for new entries. Legacy variants can have different
// keys for the same work-level patch, so link suggestions by work and patch ID.
export function suggestions(db: Library, work: Work) {
  if (isSolar(work)) return [];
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
  return workList(db).filter(w => !isSolar(w) && w.sky).map((w) => ({
    ...w,
    targets: targets(w),
    tags: workTags(db, w),
    url: url(db, w),
    variants: w.variants.map((v) => ({ ...v, url: url(db, v) })),
  }));
}

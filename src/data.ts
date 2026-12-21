import { convertFileSrc, invoke } from '@tauri-apps/api/core';
export type Session = [string, string, number, number, string, number, string, string];
export type ImageInfo = {
  src?: string;
  label?: string;
  frames?: number;
  size: [number, number];
  kind: string;
  path: string;
  bytes: number;
  sky: [number, number];
  solution: string;
  n?: number;
  rms?: number;
  range?: [number, number];
  grid?: [number, number];
  seconds: number;
};
export type Work = ImageInfo & {
  id: string;
  name: string;
  order: number;
  times: Session[];
  variants: ImageInfo[];
  patches?: { id: string; name: string; goal: number }[];
};
export type Mark = { favorite: boolean; note: string; id: string };
export type Photo = {
  id: string;
  width: number;
  height: number;
  work: Work;
  im: ImageInfo;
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
export type Capture = {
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
  observationIds: Record<string, string[]>;
  root: string;
  config: string;
  stats: { frames: number; images: number; sessions: number; seconds: number; works: number; grids: number };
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
export function devices(db: Library) {
  return Object.entries(db.entities).filter(([key]) => key.startsWith('devices/'))
    .map(([,v]) => v as Device).sort((a,b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}
export function observation(db: Library, w: Work, slot: number) {
  const t = w.times[slot];
  const id = db.observationIds[w.id][slot];
  const capture = db.entities['captures/' + id] as Capture | undefined;
  const device = capture?.deviceId ? db.entities['devices/' + capture.deviceId] as Device : undefined;
  return { id, w, t, capture, device };
}
export type Observation = ReturnType<typeof observation>;
export const load = () => invoke<Library>('library');
export const persist = (key: string, value: unknown) => invoke('save', { key, value });
export const queue = (db: Library) => (db.entities['plans/queue'] as { items: unknown[] })?.items ?? [];
export const url = (db: Library, im: ImageInfo) => convertFileSrc(db.root + '/' + im.path);
export const time = (v: number) =>
  [Math.floor(v / 3600) + 'h', (Math.floor(v / 60) % 60) + 'm', (v % 60) + 's']
    .filter((x) => !x.startsWith('0'))
    .join(' ') || '0s';
export const sum = (rows: Session[]) => rows.reduce((a, r) => a + r[5], 0);
export const label = (id: string) => id.replace(/^(M|NGC|IC)(\d)/, '$1 $2');
export const yearOf = (w: Work) => [...new Set(w.times.map((t) => t[0].slice(0, 4)))].join(' · ');
export const statsOf = (p: Photo) => time(p.im.frames ? p.im.frames * p.im.seconds : sum(p.work.times));
export const workList = (db: Library) =>
  Object.entries(db.entities)
    .filter(([k]) => k.startsWith('works/'))
    .map(([, v]) => v as Work)
    .sort((a, b) => a.order - b.order);
export const photos = (db: Library, w: Work): Photo[] =>
  [w, ...w.variants].map((im) => {
    const id = im.src || w.id;
    return {
      id,
      work: w,
      im,
      width: im.size[0],
      height: im.size[1],
      url: url(db, im),
      mark: (db.entities['marks/' + id] as Mark) || { id, favorite: false, note: '' },
    };
  });
export function astroView(db: Library) {
  return workList(db).map((w) => ({
    ...w,
    url: url(db, w),
    variants: w.variants.map((v) => ({ ...v, url: url(db, v) })),
  }));
}

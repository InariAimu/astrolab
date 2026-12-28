import { getLocale, tr } from './i18n.ts';
import { commonName, norm } from './i18n/targets.ts';
import {
  totals, workStarts, targetKey, targetLabel, targetTitle, workTags,
  type Library, type Observation, type Photo, type Work,
} from './data.ts';

export type Axis = 'work' | 'target' | 'date';
export type Depth = 'cover' | 'featured' | 'all';

// Compare whole caption components so custom titles containing an object name survive.
export function galleryCaption(tags: string[], name: string, version = '') {
  const targets = [...new Set(tags)];
  const title = targetLabel(targets);
  const shown = new Set(targets.flatMap(t => [t, commonName(t), targetTitle(t)]).map(norm));
  const extra = (text: string) => text.split(/\s+·\s+/).filter(part => !shown.has(norm(part))).join(' · ');
  return { title, name: extra(name), version: extra(version) };
}

// Treat post-midnight sessions as part of the preceding observing night (Beijing clock).
function night(start: string) {
  if (!start) return tr('日期未记录');
  const date = start.slice(0, 10);
  if (start.length < 13 || Number(start.slice(11, 13)) >= 12) return date;
  const midnight = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(midnight) ? new Date(midnight - 86400000).toISOString().slice(0, 10) : date;
}

type Entry = { start: string; items: Photo[] };
export function organize(db: Library, sets: { work: Work; visible: Photo[]; sessions: Observation[] }[],
  axis: Axis, depth: Depth) {
  const sections = new Map<string, Entry[]>();
  const observations = new Map<string, Observation>();
  for (const { work, visible, sessions } of sets) {
    // Only use sessions that passed the current filters. A work spanning several
    // nights has its own position on each night. All versions share that time.
    const latest = new Map<string, string>();
    const tags = axis === 'target' ? workTags(db, work) : [''];
    const starts = sessions.length ? sessions.map(row => row.video ? row.start : row.t[0]) : workStarts(work);
    for (const start of starts) {
      for (const key of axis === 'date' ? [night(start)] : tags) {
        if (!latest.has(key) || start > latest.get(key)!) latest.set(key, start);
      }
    }
    for (const [key, start] of latest) {
      let items = visible;
      if (axis === 'target') {
        const tagged = items.filter(p => p.im.targets.some(t => targetKey(db, t) === key));
        if (tagged.length) items = tagged;
        else if (depth !== 'cover') continue;
      }
      if (depth === 'featured') items = items.filter(p => p.im.role === 'featured');
      if (!items.length) continue;
      if (depth === 'cover') items = [items.find(p => p.im.role === 'featured') ?? items[0]];
      const section = sections.get(key) ?? [];
      section.push({ start, items });
      sections.set(key, section);
      for (const row of sessions) observations.set(row.id, row);
    }
  }
  // Stable ties keep the original work and version order.
  for (const entries of sections.values()) entries.sort((a, b) => b.start.localeCompare(a.start));
  const groups = [...sections]
    .sort(([a, left], [b, right]) => right[0].start.localeCompare(left[0].start)
      || a.localeCompare(b, getLocale(), { numeric: true }))
    .map(([key, entries]) => [key, entries.flatMap(e => e.items)] as const);
  const ids = [...new Set(groups.flatMap(([,list]) => list.map(p => p.id)))];
  return { groups, ids, ...totals([...observations.values()]) };
}

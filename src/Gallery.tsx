import { tr } from './i18n';
import { galleryCaption, type Axis, type organize } from './galleryModel';
import { useState } from 'react';
import { ArrowLeft, Heart, Layers } from 'lucide-react';
import PhotoWall, { type PreviewSize } from './PhotoWall';
import {
  isSolar, targetTitle, photos, roles, statsOf, sum, time, workTags, yearOf,
  type Library, type Photo, type Role, type Work,
} from './data';

export type VersionFilter = { role: Role | ''; group: string };
export const unfiltered: VersionFilter = { role: '', group: '' };
export const filtered = (list: Photo[], f: VersionFilter) =>
  list.filter(p => (!f.role || p.im.role === f.role) && (!f.group || p.im.group === f.group));

export function VersionFilters({ list, value, change }: {
  list: Photo[]; value: VersionFilter; change: (next: VersionFilter) => void;
}) {
  const groups = [...new Set(list.map(p => p.im.group).filter(Boolean))];
  const subset = filtered(list, { ...value, role: '' });
  return <div className="version-filters">
    {(['', ...Object.keys(roles)] as VersionFilter['role'][]).map(role => {
      const count = role ? subset.filter(p => p.im.role === role).length : subset.length;
      if (!count && role && !list.some(p => p.im.role === role)) return null;
      return <button type="button" key={role} disabled={!count} aria-pressed={role === value.role}
        onClick={() => change({ ...value, role })}>{role ? tr(roles[role]) : tr('全部')} <span>{count}</span></button>;
    })}
    {groups.length > 1 && <select aria-label={tr('版本分组')} value={value.group} onChange={e => {
      const next = { ...value, group: e.target.value };
      change(filtered(list, next).length ? next : { ...next, role: '' });
    }}>
      <option value="">{tr('全部分组')}</option>
      {groups.map(g => <option key={g} value={g}>{g}</option>)}
    </select>}
  </div>;
}

type Actions = { open: (id: string, ids: string[]) => void; favorite: (p: Photo) => void };

function Card({ photo: p, open, favorite, stack }: {
  photo: Photo; open: () => void; favorite: (p: Photo) => void; stack?: () => void;
}) {
  const w = p.work;
  const total = w.variants.length + 1;
  const count = (w.role && w.role !== 'featured' ? 0 : 1) + w.variants.filter(v => v.role === 'featured').length;
  const { title, name, version } = galleryCaption(p.im.targets, w.name, p.im.label);
  const caption = stack ? version || name : p.im.label || w.name;
  const tooltip = [...new Set([title, name, version, statsOf(p)].filter(Boolean))].join(' · ');
  return <article className={'asset-card ' + (p.mark.favorite ? 'has-favorite' : '')}>
    <button className="asset-main" title={tooltip} onClick={open}>
      <div className="asset-frame"><img src={p.url} alt={p.id} loading="lazy" /></div>
      <div className="asset-title">
        <strong>{stack ? title : tr(roles[p.im.role])}</strong>{caption && ' ' + caption}
        {stack && <small>{[yearOf(w), statsOf(p)].filter(Boolean).join(' · ')}</small>}
      </div>
    </button>
    {stack && total > 1 && <button className="version-badge" onClick={stack} aria-label={tr('查看全部 {0} 张 · {1}', total, w.name)} title={tr('查看全部 {0} 张 · {1}', total, w.name)}>
      <Layers />{count > 0 && <span>{tr('{0} 精选', count)} / </span>}{tr('共 {0} 张', total)}
    </button>}
    <button aria-label={tr('收藏 ') + p.id} title={tr('收藏')} className={'favorite-button ' + (p.mark.favorite ? 'is-favorite' : '')}
      onClick={() => favorite(p)}><Heart fill={p.mark.favorite ? 'currentColor' : 'none'} /></button>
  </article>;
}

export function Gallery({ gallery, axis, size, wall, stack, open, favorite }: Actions & {
  gallery: ReturnType<typeof organize>; axis: Axis; size: PreviewSize; wall: boolean; stack: (work: Work) => void;
}) {
  const render = (p: Photo) => <Card key={p.id} photo={p} favorite={favorite}
    open={() => open(p.id, gallery.ids)} stack={() => stack(p.work)} />;
  return gallery.groups.map(([key, list]) => <section className="gallery-section" key={key}>
    {key && <h2>{axis === 'target' ? targetTitle(key) : key}<small>{tr('{0} 组', new Set(list.map(p => p.work.id)).size)} · {tr('{0} 张图片', list.length)}</small></h2>}
    {wall ? <PhotoWall items={list} size={size} renderItem={render} /> :
      <div className={'cards ' + size}>{list.map(render)}</div>}
  </section>);
}

export function GroupView({ db, work, close, open, favorite }: Actions & { db: Library; work: Work; close: () => void }) {
  const [filter, change] = useState(unfiltered);
  const list = photos(db, work);
  const { title, name } = galleryCaption(workTags(db, work), work.name);
  const visible = filtered(list, filter);
  const groups = [...new Set(visible.map(p => p.im.group))];
  const sections = groups.map(g => ({ group: g, items: visible.filter(p => p.im.group === g) }));
  const ids = sections.flatMap(s => s.items.map(p => p.id));
  return <>
    <div className="page-header group-header">
      <button className="button ghost small" onClick={close}><ArrowLeft />{tr('返回作品库')}</button>
      <h1>{title}</h1>{name && <span>{name}</span>}
      <small>{isSolar(work) ? statsOf(list[0]) : tr('{0} 段观测', work.times.length) + ' · ' + time(sum(work.times))} · {tr('共 {0} 张', list.length)}</small>
    </div>
    <div className="scroll group-view">
      <VersionFilters list={list} value={filter} change={change} />
      {sections.map(({ group, items }) => <details className="group-section" key={group ?? ''} open>
        <summary>{group ?? tr('未分组')} <small>{tr('{0} 张图片', items.length)}</small></summary>
        <div className="cards">{items.map(p => <Card key={p.id} photo={p} favorite={favorite}
          open={() => open(p.id, ids)} />)}</div>
      </details>)}
    </div>
  </>;
}

import { createRoot } from 'react-dom/client';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Images,
  Orbit,
  CalendarDays,
  CalendarClock,
  Heart,
  Search,
  Folder,
  Minus,
  Maximize2,
  X,
  Settings2,
  Pencil,
  Telescope,
  Check,
  MapPin,
} from 'lucide-react';
import { type PreviewSize } from './PhotoWall';
import { Gallery, GroupView } from './Gallery';
import { organize, type Axis, type Depth } from './galleryModel';
import { Sites } from './Sites';
import { PatchSuggestions, Plans } from './Plans';
import Settings, { McpStatus, type SettingsTab } from './Settings';
import { CaptureEditor, Equipment } from './Equipment';
import Lightbox from './Lightbox';
import { SyncStatus, useGallerySync } from './Sync';
import {
  Library,
  Observation,
  PlanEdit,
  PlanItem,
  devices,
  displayTag,
  sites,
  workTags,
  targetKey,
  targetLabel,
  roles,
  norm,
  observation,
  Photo,
  isSolar,
  mountName,
  subjectName,
  totals,
  uniqueObservations,
  videoTime,
  workStarts,
  type VideoSession,
  type Selection,
  load,
  workList,
  photos,
  persist,
  queue,
  label,
  time,
  statsOf,
  filename,
} from './data';
import { errorText, tr, useLocale } from './i18n';
import { SkyAtlas, type AtlasSession, type PlanOrigin } from './atlas/SkyAtlas';
import './atlas/coordinate-fields.js';
import './studio.css';
import './style.css';
import './equipment.css';

type Page = 'library' | 'log' | 'sky' | 'plan' | 'sites' | 'devices' | 'settings';
type PageFocus = { target?: string | PlanItem; origin?: PlanOrigin };
type Viewer = { id: string; ids: string[]; index: number };
function viewerFor(id: string, list: string[]): Viewer {
  const ids = [...new Set(list)];
  const index = ids.indexOf(id);
  return index >= 0 ? { id, ids, index } : { id, ids: [id], index: 0 };
}

const win = getCurrentWindow();
function DatabaseWait() {
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    // SQLite sends a pulse on each delayed retry. Overlapping waits share one notice.
    let timer: number | undefined;
    const stop = listen('database-wait', () => {
      setWaiting(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setWaiting(false), 500);
    });
    return () => {
      window.clearTimeout(timer);
      void stop.then(unlisten => unlisten());
    };
  }, []);
  if (!waiting) return null;
  const modal = Array.from(document.querySelectorAll('dialog[open]')).at(-1);
  return createPortal(
    <div className="toast database-wait" role="status">{tr('其他任务正在使用本地数据库，请稍候。应用会自动重试。')}</div>,
    modal ?? document.body,
  );
}

function RecordingDetails({ video: v, selection: s }: { video: VideoSession; selection?: Selection }) {
  const source = [v.format, v.frameSize?.join(' × '), v.filter].filter(Boolean);
  const selection = [
    s?.globalFrames && tr('全局选帧 {0}', s.globalFrames),
    s?.regions && tr('{0} 个分区', s.regions),
    s?.framesPerRegion && tr('每区 {0} 帧', s.framesPerRegion),
    s?.unionFrames && tr('选片并集 {0} 帧', s.unionFrames),
  ].filter(Boolean);
  return <div className="recording-details">
    <p className="mono">{v.recordingId}</p>
    {v.start && <p>{v.start}{v.end && ' – ' + v.end}</p>}
    {!!source.length && <p>{source.join(' · ')}</p>}
    <p>{tr('录像时长')} {v.durationSeconds == null ? '—' : v.durationSeconds + ' s'}
      {v.frameIntervalUs != null && ' · ' + tr('帧周期') + ' ' + v.frameIntervalUs + ' μs'}</p>
    <p>{tr('单帧曝光')} {v.exposureSeconds == null ? tr('未记录') : v.exposureSeconds + ' s'}</p>
    <p>{tr('素材帧数')} {v.totalFrames ?? '—'}{v.qualifiedFrames != null && ' · ' + tr('初筛 {0} 帧', v.qualifiedFrames)}</p>
    {!!selection.length && <p>{selection.join(' · ')}</p>}
  </div>;
}

function summary(stats: ReturnType<typeof totals>) {
  return [
    (stats.seconds || !stats.recordings) ? time(stats.seconds) : '',
    stats.recordings ? tr('{0} 段录像', stats.recordings) : '',
    stats.videoSeconds != null ? videoTime(stats.videoSeconds) : '',
    stats.videoFrames != null ? tr('素材 {0} 帧', stats.videoFrames) : '',
  ].filter(Boolean).join(' · ');
}

function App() {
  const locale = useLocale();
  const [tab, setTab] = useState<SettingsTab>('general');
  const atlasSession = useRef<AtlasSession | undefined>(undefined);
  const [db, setDb] = useState<Library>();
  const [page, setPage] = useState<Page>('library');
  const [year, setYear] = useState('');
  const [search, setSearch] = useState('');
  const [wall, setWall] = useState(true);
  const [size, setSize] = useState<PreviewSize>('large');
  const [axis, setAxis] = useState<Axis>('work');
  const [depth, setDepth] = useState<Depth>('cover');
  const [stackId, setStackId] = useState('');
  const [siteFilter, setSiteFilter] = useState('');
  const [favs, setFavs] = useState(false);
  const [filter, setFilter] = useState('');
  const [mode, setMode] = useState('');
  const [deviceFilter, setDeviceFilter] = useState('');
  const [editing, setEditing] = useState<Observation>();
  const [viewer, setViewer] = useState<Viewer>();
  const [focus, setFocus] = useState<PageFocus>({});
  const [message, setMessage] = useState('');
  const [drafts, setDrafts] = useState(() => new Map<string, string>());
  const input = useRef<HTMLInputElement>(null);
  const counter = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++counter.current;
    const lib = await load();
    if (id === counter.current) setDb(lib);
  }, []);
  const report = (e: unknown) => setMessage(String(e));
  const editPlan = useCallback(async (change: PlanEdit) => {
    try {
      await persist('planEdit', change);
      await refresh();
      return true;
    } catch (error) {
      report(error);
      return false;
    }
  }, [refresh]);
  const sync = useGallerySync(db?.sync, refresh);
  useEffect(() => {
    void refresh().catch(report);
  }, [refresh]);
  useEffect(() => {
    if (!db) return;
    let active = true;
    const check = () => {
      if (document.hidden) return;
      void invoke<number | null>('capture_revision').then((v) => {
        if (active && v !== db.prefs.captureRevision) return refresh();
      }).catch(report);
    };
    const timer = window.setInterval(check, 3000);
    window.addEventListener('focus', check);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [db, refresh]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (viewer || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') setMessage('');
      if (e.ctrlKey && e.key === 'f') {
        input.current?.focus();
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [viewer]);
  function go(to: Page, yr = '', nextFocus: PageFocus = {}) {
    setPage(to);
    if (to === 'settings') setTab('general');
    setYear(yr);
    setViewer(undefined);
    setSearch('');
    setFavs(false);
    setFilter('');
    setDeviceFilter('');
    setMode('');
    setSiteFilter('');
    setStackId('');
    setFocus(nextFocus);
  }
  const works = db ? workList(db) : [];
  const years = [...new Set(works.flatMap(workStarts).filter(Boolean).map(s => s.slice(0, 4)))].sort().reverse();
  const places = db ? sites(db) : [];
  const equipment = db ? devices(db) : [];
  const observations = db ? works.flatMap(w => db.observationIds[w.id].map((_, slot) => observation(db, w, slot))) : [];
  const rows = observations.filter(({ start, filter: band, device, site, capture }) =>
    start.startsWith(year) && (!filter || band === filter) &&
    (!mode || (capture?.mountMode ?? '?') === mode) &&
    (!siteFilter || (siteFilter === '?' ? !site : site?.id === siteFilter)) &&
    (!deviceFilter || (deviceFilter === '?' ? !device : device?.id === deviceFilter)));
  const sessionText = ({ t, video, start, device, capture, site }: Observation) =>
    [t?.join(' '), start, video?.recordingId, video?.filter, video?.format, device?.name, device?.manufacturer,
      site?.name, capture?.note, capture?.mountMode, mountName(capture?.mountMode)].join(' ');
  const keyword = norm(search);
  const matches = (v: string) => norm(v).includes(keyword);
  const groupText = (w: (typeof works)[number]) =>
    [w.id, w.name, w.subjectType, subjectName(w), w.observedAt,
      w.subjectType === 'moon' ? '月球' : w.subjectType === 'sun' ? '太阳' : '深空', ...workTags(db!, w).flatMap(tag => db!.catalog[tag] ?? [tag])].join(' ');
  const group = page === 'library' && works.find(w => w.id === stackId);
  const sets = db && page === 'library' && !group ? works.flatMap(work => {
    const sessions = rows.filter(r => r.w.id === work.id);
    if (!sessions.length && (db.observationIds[work.id].length || deviceFilter || mode || siteFilter || filter ||
      !workStarts(work).some(s => s.startsWith(year)))) return [];
    const match = matches(groupText(work)) || sessions.some(r => matches(sessionText(r)));
    const visible = photos(db, work).filter(p => (!favs || p.mark.favorite) &&
      (match || matches([p.id, p.im.label, p.im.group, p.im.color, p.im.orientation, p.im.imagingMethod, p.im.kind, p.mark.note].join(' '))));
    return visible.length ? [{ work, sessions, visible }] : [];
  }) : [];
  const gallery = organize(db!, sets, axis, depth);
  const logs = uniqueObservations(rows.filter(r => matches(groupText(r.w) + ' ' + sessionText(r))))
    .sort((a, b) => b.start.localeCompare(a.start));
  const logIds = db && page === 'log'
    ? logs.map(({ w, target }) => {
        const versions = photos(db, w);
        return (versions.find(p => p.im.targets.length === 1 && targetKey(db, p.im.targets[0]) === targetKey(db, target)) ?? versions[0]).id;
      })
    : [];
  const selected = db && viewer && works.flatMap((w) => photos(db, w)).find((p) => p.id === viewer.id);
  const draft = selected ? drafts.get(selected.id) ?? selected.mark.note : '';

  async function mark(p: Photo, update: Partial<Photo['mark']>) {
    await persist('marks/' + p.id, { ...p.mark, ...update });
    await refresh();
    if (update.note !== undefined) {
      setDrafts((prev) => {
        if (prev.get(p.id) !== update.note) return prev;
        const next = new Map(prev);
        next.delete(p.id);
        return next;
      });
    }
  }
  const actions = {
    open: (id: string, ids: string[]) => setViewer(viewerFor(id, ids)),
    favorite: (p: Photo) => mark(p, { favorite: !p.mark.favorite }).catch(report),
  };
  const versions = selected && db ? photos(db, selected.work).filter(p => !group || viewer?.ids.includes(p.id)) : [];
  function choose(id: string) {
    if (viewer) setViewer(viewerFor(id, viewer.ids.includes(id) ? viewer.ids : versions.map(p => p.id)));
  }
  const nav = (id: Page, title: string, Icon: typeof Images, num?: number, yr = '') => (
    <button
      key={id + yr}
      className={'nav-item ' + (page === id && year === yr ? 'active' : '')}
      onClick={() => go(id, yr)}
    >
      <Icon />
      {title}
      <small>{num}</small>
    </button>
  );
  const pages: Page[] = ['library', 'log'];
  const log = page === 'log';
  const inSky = page === 'sky';
  function openSettings(tab: SettingsTab) {
    go('settings');
    setTab(tab);
  }
  return (
    <div className="app-shell">
      <header className="titlebar">
        <div className="titlebar-drag" data-tauri-drag-region>
          <img className="brand-mark" src="/zhipu-pixel.png" alt="" />
          <strong className="brand-name">AstroLab</strong>
        </div>
        {db && <McpStatus db={db} refresh={refresh} report={report} open={() => openSettings('mcp')} />}
        {db && <SyncStatus sync={sync} view={db.sync} openSettings={() => openSettings('sync')} />}
        <div className="window-controls">
          <button aria-label={tr('最小化')} onClick={() => win.minimize()}>
            <Minus />
          </button>
          <button aria-label={tr('最大化')} onClick={() => win.toggleMaximize()}>
            <Maximize2 />
          </button>
          <button aria-label={tr('关闭窗口')} className="window-close" onClick={() => win.close()}>
            <X />
          </button>
        </div>
      </header>
      {db ? (
        <>
          <aside className="sidebar" inert={!!selected}>
            <div className="sidebar-top">
              {nav('library', tr('作品库'), Images, db.stats.images)}
              {nav('sky', tr('星图'), Orbit)}
              {nav('log', tr('观测日志'), CalendarDays, db.stats.sessions + (db.stats.recordings ?? 0))}
              {nav('plan', tr('拍摄计划'), CalendarClock, queue(db).filter(q => !q.completed).length)}
              {nav('devices', tr('拍摄设备'), Telescope, equipment.length)}
              {nav('sites', tr('拍摄地点'), MapPin, places.length)}
              <div className="section-label">{tr('拍摄年份')}</div>
              {years.map((y) =>
                nav(
                  'library',
                  y,
                  Folder,
                  works.filter((w) => workStarts(w).some(s => s.startsWith(y))).length,
                  y,
                ),
              )}
            </div>
            <div className="sidebar-bottom">
              {nav('settings', tr('设置'), Settings2)}
              <div className="sidebar-status">
                <span>
                  <i className="status-dot" /> {tr('本地图库已就绪')}
                </span>
                <span>
                  {tr('{0} 帧', db.stats.frames)} · {time(db.stats.seconds)}
                </span>
                {!!db.stats.recordings && <span>{tr('{0} 段录像', db.stats.recordings)} · {videoTime(db.stats.videoSeconds)}</span>}
              </div>
            </div>
          </aside>
          <main inert={!!selected}>
            {group && <GroupView {...actions} db={db} work={group} close={() => setStackId('')} />}
            {pages.includes(page) && !group && (
              <>
                <div className="page-header">
                  <div className="bar">
                    <h1>{log ? tr('观测日志') : year || tr('作品库')}</h1>
                    <small>
                      {log
                        ? tr('{0} 段观测', logs.length) + ' · ' + summary(totals(logs))
                        : tr('{0} 张图片', gallery.ids.length) + ' · ' + summary(gallery) + ' · ' + tr('全库 {0} 张', db.stats.images)}
                    </small>
                  </div>
                  <button className="button primary" onClick={() => go('sky')}>
                    <Orbit />
                    {tr('打开星图')}
                  </button>
                </div>
                <div className="scroll">
                  <div className="gallery-toolbar">
                    <div className="search-input">
                      <Search />
                      <input
                        ref={input}
                        type="search"
                        aria-label={tr('搜索')}
                        value={search}
                        placeholder={tr('搜索天体、日期、滤镜或备注…')}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                      <kbd>Ctrl F</kbd>
                    </div>
                    <select className="device-filter" aria-label={tr('拍摄设备')} value={deviceFilter} onChange={(e) => setDeviceFilter(e.target.value)}>
                      <option value="">{tr('全部设备')}</option>
                      {equipment.map((d) => <option key={d.id} value={d.id}>{d.name}{d.active ? '' : tr('（已停用）')}</option>)}
                      <option value="?">{tr('未指定设备')}</option>
                    </select>
                    <select aria-label={tr('架台模式')} value={mode} onChange={e => setMode(e.target.value)}>
                      <option value="">{tr('全部架台')}</option>
                      <option value="altaz">{mountName('altaz')}</option>
                      <option value="equatorial">{mountName('equatorial')}</option>
                      <option value="?">{tr('未记录')}</option>
                    </select>
                    {log && <select className="device-filter" aria-label={tr('拍摄地点')} value={siteFilter} onChange={e => setSiteFilter(e.target.value)}>
                      <option value="">{tr('全部地点')}</option>
                      {places.map(s => <option key={s.id} value={s.id}>{s.name}{s.active ? '' : tr('（已停用）')}</option>)}
                      <option value="?">{tr('未指定地点')}</option>
                    </select>}
                    <select aria-label={tr('滤镜')} value={filter} onChange={(e) => setFilter(e.target.value)}>
                      <option value="">{tr('全部滤镜')}</option>
                      {[...new Set(observations.flatMap(o => o.filter ? [o.filter] : []))].map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                    {!log && (
                      <>
                        <select aria-label={tr('组织方式')} value={axis} onChange={e => setAxis(e.target.value as Axis)}>
                          <option value="work">{tr('按作品')}</option><option value="target">{tr('按目标')}</option><option value="date">{tr('按拍摄日期')}</option>
                        </select>
                        <select aria-label={tr('展示层级')} value={depth} onChange={e => setDepth(e.target.value as Depth)}>
                          <option value="cover">{tr('仅封面')}</option><option value="featured">{tr('精选成片')}</option><option value="all">{tr('全部图片')}</option>
                        </select>
                        <select
                          aria-label={tr('视图')}
                          value={wall ? 'wall' : 'cards'}
                          onChange={(e) => setWall(e.target.value === 'wall')}
                        >
                          <option value="wall">{tr('照片墙密铺')}</option>
                          <option value="cards">{tr('卡片视图')}</option>
                        </select>
                        <select
                          aria-label={tr('图片大小')}
                          value={size}
                          onChange={(e) => setSize(e.target.value as PreviewSize)}
                        >
                          <option value="normal">{tr('小')}</option>
                          <option value="large">{tr('中')}</option>
                          <option value="xlarge">{tr('大')}</option>
                        </select>
                        <div className="seg">
                          <button aria-pressed={!favs} onClick={() => setFavs(false)}>
                            {tr('全部')}
                          </button>
                          <button aria-pressed={favs} onClick={() => setFavs(true)}>
                            <Heart /> {tr('收藏')}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                  {!(log ? logs : gallery.ids).length ? (
                    <p className="empty">
                      {works.length
                        ? tr('未找到匹配的记录')
                        : tr('图库为空。可直接浏览星图，或在「设置 → 多设备同步」中获取已有作品。')}
                    </p>
                  ) : log ? (
                    <table>
                      <thead>
                        <tr>
                          {[tr('日期 · 北京时间'), tr('拍摄时段'), tr('目标'), tr('拍摄设备'), tr('地点'), tr('环境温度'), tr('滤镜'), tr('入选 / 收到'), tr('曝光或录像时长'), ''].map(
                            (h) => (
                              <th key={h}>{h}</th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {logs.map(({ id, start, end, target, t, video, filter, device, capture, site }, i) => (
                          <tr
                            key={id}
                            onClick={() => setViewer(viewerFor(logIds[i], logIds))}
                          >
                            <td>{start.slice(0, 10) || '—'}</td>
                            <td title={video?.start}>
                              {start.slice(11, 19) || '—'}{end && ' – ' + end.slice(11, 19)}
                              {end && start.slice(0, 10) !== end.slice(0, 10) ? ' +1' : ''}
                            </td>
                            <td>{label(displayTag(db, target))}</td>
                            <td><span className="device-name" title={device?.name}>{device?.name || '—'}</span>
                              <small className="log-mode">{mountName(capture?.mountMode)}</small></td>
                            <td><span className="device-name" title={site?.name}>{site?.name || '—'}</span></td>
                            <td>{capture?.ambientC != null ? capture.ambientC + ' °C' : '—'}</td>
                            <td>{filter || '—'}</td>
                            <td>{t ? t[2] + ' / ' + t[3] : video.totalFrames == null ? '—' : tr('素材 {0} 帧', video.totalFrames)}</td>
                            <td>{t ? time(t[5]) : tr('录像 {0}', videoTime(video.durationSeconds))}</td>
                            <td>
                              <button className="icon-button" title={tr('编辑拍摄参数')} aria-label={tr('编辑拍摄参数 ') + start}
                                onClick={(e) => { e.stopPropagation(); setEditing(logs[i]); }}><Pencil /></button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <Gallery {...actions} gallery={gallery} axis={axis} wall={wall} size={size} stack={w => setStackId(w.id)} />
                  )}
                </div>
              </>
            )}
            {inSky && (
              <SkyAtlas db={db} locale={locale} session={atlasSession} focus={focus}
                viewPhoto={actions.open} manageSites={() => go('sites')} managePlans={origin => go('plan', '', { origin })}
                editPlan={editPlan} save={(key, value) => void persist(key, value).then(refresh).catch(report)} />
            )}
            {page === 'plan' && <Plans db={db} origin={focus.origin} edit={editPlan} sky={target => go('sky', '', { target })}
              manageSites={() => go('sites')} view={id => actions.open(id, [id])}
              select={(siteId, windowId) => void persist('skySelection', { siteId, windowId }).then(refresh).catch(report)} />}
            {page === 'devices' && <Equipment db={db} rows={observations} refresh={refresh} report={report}
              viewLog={(id) => { go('log'); setDeviceFilter(id); }} />}
            {page === 'sites' && <Sites db={db} rows={observations} refresh={refresh} report={report}
              viewLog={id => { go('log'); setSiteFilter(id); }} />}
            {page === 'settings' && (
              <Settings tab={tab} onTab={setTab} sync={sync} db={db} refresh={refresh} report={report} />
            )}
          </main>
          {selected && viewer && (
            <Lightbox
              photo={selected}
              versions={versions}
              choose={choose}
              index={viewer.index}
              count={viewer.ids.length}
              initialDetails={!inSky}
              onClose={() => setViewer(undefined)}
              onStep={(step) => {
                const index = viewer.index + step;
                const id = viewer.ids[index];
                if (id) setViewer({ ...viewer, id, index });
              }}
            >
              <section className="metadata" key={selected.id}>
                <div className="bar version-info">
                  <span>{tr(roles[selected.im.role])}</span>
                  {selected.im.group && <small>{selected.im.group}</small>}
                  {versions.length > 1 && <select aria-label={tr('当前版本')} value={selected.id} onChange={e => choose(e.target.value)}>
                    {versions.map(p => <option key={p.id} value={p.id}>{p.im.label || tr('主图')}</option>)}
                  </select>}
                </div>
                <p>{targetLabel(selected.im.targets)}</p>
                <p className="mono">{filename(selected)}</p>
                <h1>{statsOf(selected)}</h1>
                <p>{selected.im.kind}</p>
                {isSolar(selected.work) ? <>
                  <p>{selected.width} × {selected.height}</p>
                  <p>{[selected.im.orientation, selected.im.imagingMethod, selected.im.color].filter(Boolean).join(' · ')}</p>
                  {selected.work.observedAt && <p>{selected.work.observedAt}</p>}
                </> : <>
                  <p>
                    {tr('{0} 帧', selected.im.frames ?? selected.work.times.reduce((n, r) => n + r[2], 0))} ×{' '}
                    {selected.im.seconds} s · {selected.width} × {selected.height}
                  </p>
                  {selected.im.range && (
                    <p>{tr('网格范围')} {selected.im.range.map((n) => time(n * selected.im.seconds!)).join(' – ')}</p>
                  )}
                  <h2>{tr('坐标解算')}</h2>
                  <p>{selected.im.solution} {selected.im.rms != null ? ' · RMS ' + selected.im.rms + ' px' : ''}</p>
                  <p>{tr('切平面中心')} {selected.im.sky?.map((n) => n.toFixed(5) + '°').join(' / ')}</p>
                </>}
                {!!db.observationIds[selected.work.id].length && <h2>{tr('全组拍摄记录 · 北京时间')}</h2>}
                {observations.filter((r) => r.w.id === selected.work.id).map((row) => {
                  const { t, video, start, target, capture, device, site } = row;
                  return <div key={row.id}>
                    {video && <RecordingDetails video={video} selection={selected.im.selections?.find(s => s.recordingId === video.recordingId)} />}
                    <button className="capture-row" onClick={() => setEditing(row)} title={tr('查看设备说明和编辑拍摄参数')}>
                      <span className="session">
                        <span>{[start.replace('T', ' ').slice(0, 16), row.filter, label(displayTag(db, target))].filter(Boolean).join(' · ')}</span>
                        <strong>{t ? time(t[5]) : videoTime(video.durationSeconds)}</strong>
                      </span>
                      <small><span className="device-name">{device?.name || tr('未指定设备')}</span>
                        <span>{mountName(capture?.mountMode)}</span>
                        {site && <span className="device-name">{site.name}</span>}
                        {capture?.ambientC != null && <span>{capture.ambientC} °C</span>}<Pencil /></small>
                    </button>
                  </div>;
                })}
                <PatchSuggestions db={db!} work={selected.work} edit={editPlan} open={() => go('plan')} />
                <div className="bar actions">
                  {!isSolar(selected.work) && <button className="button primary" onClick={() => go('sky', '', { target: selected.id })}>
                    <MapPin /> {tr('星图定位')}
                  </button>}
                  <button
                    className="button secondary"
                    onClick={() => mark(selected, { favorite: !selected.mark.favorite }).catch(report)}
                  >
                    <Heart fill={selected.mark.favorite ? 'currentColor' : 'none'} />
                    {selected.mark.favorite ? tr('已收藏') : tr('收藏')}
                  </button>
                </div>
                <h2>{tr('作品备注')}</h2>
                <textarea
                  maxLength={3000}
                  value={draft}
                  onChange={(e) => setDrafts(new Map(drafts).set(selected.id, e.target.value))}
                  placeholder={tr('记录拍摄条件、处理取舍或下次补拍想法')}
                />
                <button
                  className="button secondary small"
                  disabled={selected.mark.note === draft}
                  onClick={() => mark(selected, { note: draft }).catch(report)}
                >
                  <Check />
                  {tr('保存备注')}
                </button>
                <details>
                  <summary>SHA-256</summary>
                  <code>{selected.im.path.slice(7, 71)}</code>
                </details>
              </section>
            </Lightbox>
          )}
          {editing && <CaptureEditor db={db} row={editing} refresh={refresh} close={() => setEditing(undefined)} />}
        </>
      ) : (
        <p className="empty">{tr('正在打开本地数据库…')}</p>
      )}
      <DatabaseWait />
      {message && (
        <button className="toast" role="alert" onClick={() => setMessage('')}>
          {errorText(message)} <X />
        </button>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);

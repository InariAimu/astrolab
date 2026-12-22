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
  Cloud,
  Minus,
  Maximize2,
  X,
  Settings2,
  Terminal,
  Pencil,
  Telescope,
  Check,
  MapPin,
} from 'lucide-react';
import { type PreviewSize } from './PhotoWall';
import { Gallery, GroupView, organize, type Axis, type Depth } from './Gallery';
import { Sites } from './Sites';
import { PatchSuggestions, Plans } from './Plans';
import Settings, { McpStatus } from './Settings';
import { CaptureEditor, Equipment } from './Equipment';
import Lightbox from './Lightbox';
import { SyncStatus, useGallerySync } from './Sync';
import {
  Library,
  Observation,
  PlanEdit,
  PlanItem,
  devices,
  sites,
  workTags,
  targetKey,
  targetLabel,
  roles,
  norm,
  observation,
  Photo,
  Session,
  load,
  workList,
  photos,
  astroView,
  persist,
  queue,
  label,
  time,
  sum,
  statsOf,
  filename,
} from './data';
import './studio.css';
import './style.css';
import './equipment.css';

type Page = 'library' | 'log' | 'sky' | 'plan' | 'sites' | 'devices' | 'settings' | 'sync' | 'mcp';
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
    <div className="toast database-wait" role="status">其他任务正在使用本地数据库，请稍候。应用会自动重试。</div>,
    modal ?? document.body,
  );
}

function App() {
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
  const [deviceFilter, setDeviceFilter] = useState('');
  const [editing, setEditing] = useState<Observation>();
  const [viewer, setViewer] = useState<Viewer>();
  const [focus, setFocus] = useState<string | PlanItem | null>('');
  const [message, setMessage] = useState('');
  const [drafts, setDrafts] = useState(() => new Map<string, string>());
  const input = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const counter = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++counter.current;
    const lib = await load();
    if (id === counter.current) setDb(lib);
  }, []);
  const report = (e: unknown) => setMessage(String(e));
  const editPlan = useCallback((change: PlanEdit) => {
    void persist('planEdit', change).then(refresh).catch(report);
  }, [refresh]);
  useEffect(() => {
    // Refresh the live sky after a lightbox edit or remote sync without
    // remounting it and losing the selected field, time and temporary site.
    if (db) frame.current?.contentWindow?.postMessage({ type: 'plans', items: queue(db) }, location.origin);
  }, [db]);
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
    function receive(e: MessageEvent) {
      if (!frame.current || e.origin !== location.origin || e.source !== frame.current.contentWindow) return;
      if (e.data?.type === 'skyData' && e.ports[0]) {
        const port = e.ports[0];
        const { path, edge, refresh, work, id } = e.data;
        const result = e.data.grid
          ? invoke<ArrayBuffer>('sky_grid', { work, id, path })
          : invoke<ArrayBuffer>('sky_preview', { path, edge, refresh });
        void result.then(bytes => port.postMessage(bytes, [bytes]))
          .catch(error => port.postMessage(String(error)))
          .finally(() => port.close());
        return;
      }
      if (e.data?.type === 'viewPhoto') {
        const { id, ids } = e.data;
        if (typeof id === 'string' && Array.isArray(ids) && ids.every((v) => typeof v === 'string'))
          setViewer(viewerFor(id, ids));
        return;
      }
      if (e.data?.type === 'manageSites') return go('sites');
      if (e.data?.type === 'managePlans') return go('plan');
      if (e.data?.type === 'planEdit') return editPlan(e.data.change);
      if (e.data?.type !== 'setting') return;
      const { key, value } = e.data;
      if (!['layers', 'skySelection'].includes(key)) return;
      void persist(key, value).then(refresh).catch(report);
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [refresh, editPlan]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (viewer || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') setMessage('');
      if (e.ctrlKey && e.key === 'f') {
        input.current?.focus();
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [viewer]);
  function go(to: Page, yr = '', id: string | PlanItem | null = '') {
    setPage(to);
    setYear(yr);
    setViewer(undefined);
    setSearch('');
    setFavs(false);
    setFilter('');
    setDeviceFilter('');
    setSiteFilter('');
    setStackId('');
    setFocus(id);
  }
  const works = db ? workList(db) : [];
  const years = [...new Set(works.flatMap((w) => w.times.map((t) => t[0].slice(0, 4))))].sort().reverse();
  const places = db ? sites(db) : [];
  const equipment = db ? devices(db) : [];
  const defaultDevice = equipment.find((d) => d.active && d.id === db?.prefs.defaultDevice);
  const observations = db ? works.flatMap((w) => w.times.map((_, slot) => observation(db, w, slot))) : [];
  const rows = observations.filter(({ t, device, site }) =>
    t[0].startsWith(year) && (!filter || t[4] === filter) &&
    (!siteFilter || (siteFilter === '?' ? !site : site?.id === siteFilter)) &&
    (!deviceFilter || (deviceFilter === '?' ? !device : device?.id === deviceFilter)));
  const sessionText = ({ t, device, capture, site }: Observation) =>
    [t.join(' '), device?.name, device?.manufacturer, site?.name, capture?.note].join(' ');
  const keyword = norm(search);
  const matches = (v: string) => norm(v).includes(keyword);
  const groupText = (w: (typeof works)[number]) =>
    [w.id, w.name, ...workTags(db!, w).flatMap(tag => db!.catalog[tag] ?? [tag])].join(' ');
  const group = page === 'library' && works.find(w => w.id === stackId);
  const sets = db && page === 'library' && !group ? works.flatMap(work => {
    const sessions = rows.filter(r => r.w.id === work.id);
    if (!sessions.length) return [];
    const match = matches(groupText(work)) || sessions.some(r => matches(sessionText(r)));
    const visible = photos(db, work).filter(p => (!favs || p.mark.favorite) &&
      (match || matches([p.id, p.im.label, p.im.group, p.mark.note].join(' '))));
    return visible.length ? [{ work, sessions, visible }] : [];
  }) : [];
  const gallery = organize(db!, sets, axis, depth);
  const logs = rows
    .filter((r) => matches(groupText(r.w) + ' ' + sessionText(r)))
    .sort((a, b) => b.t[0].localeCompare(a.t[0]));
  const logIds = db && page === 'log'
    ? logs.map(({ w, t }) => {
        const versions = photos(db, w);
        return (versions.find(p => p.im.targets.length === 1 && targetKey(db, p.im.targets[0]) === targetKey(db, t[6])) ?? versions[0]).id;
      })
    : [];
  const selected = db && viewer && works.flatMap((w) => photos(db, w)).find((p) => p.id === viewer.id);
  const draft = selected ? drafts.get(selected.id) ?? selected.mark.note : '';
  const entries: Session[] = logs.map((r) => r.t);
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
  const push = () => {
    if (db)
      frame.current?.contentWindow?.postMessage(
        {
          type: 'init',
          works: astroView(db),
          sites: places.filter(s => s.active),
          catalog: db.catalog,
          prefs: { ...db.prefs, queue: queue(db) },
          focus,
          showQueue: focus === null,
        },
        location.origin,
      );
  };
  function locatePhoto(id: string) {
    if (!inSky) return go('sky', '', id);
    frame.current?.contentWindow?.postMessage({ type: 'locate', id }, location.origin);
    setViewer(undefined);
  }
  return (
    <div className="app-shell">
      <header className="titlebar">
        <div className="titlebar-drag" data-tauri-drag-region>
          <img className="brand-mark" src="/zhipu-pixel.png" alt="" />
          <strong className="brand-name">AstroLab</strong>
        </div>
        {db && <McpStatus db={db} refresh={refresh} report={report} open={() => go('mcp')} />}
        {db && <SyncStatus sync={sync} view={db.sync} openSettings={() => go('sync')} />}
        <div className="window-controls">
          <button aria-label="最小化" onClick={() => win.minimize()}>
            <Minus />
          </button>
          <button aria-label="最大化" onClick={() => win.toggleMaximize()}>
            <Maximize2 />
          </button>
          <button aria-label="关闭窗口" className="window-close" onClick={() => win.close()}>
            <X />
          </button>
        </div>
      </header>
      {db ? (
        <>
          <aside className="sidebar" inert={!!selected}>
            <div className="sidebar-top">
              {nav('library', '作品库', Images, db.stats.images)}
              {nav('sky', '星图', Orbit)}
              {nav('log', '观测日志', CalendarDays, db.stats.sessions)}
              {nav('plan', '拍摄计划', CalendarClock, queue(db).filter(q => !q.completed).length)}
              {nav('devices', '拍摄设备', Telescope, equipment.length)}
              {nav('sites', '拍摄地点', MapPin, places.length)}
              <div className="section-label">拍摄年份</div>
              {years.map((y) =>
                nav(
                  'library',
                  y,
                  Folder,
                  works.filter((w) => w.times.some((t) => t[0].startsWith(y))).length,
                  y,
                ),
              )}
              <div className="section-label">连接</div>
              {nav('mcp', 'Agent 访问', Terminal)}
              {nav('sync', '多设备同步', Cloud)}
            </div>
            <div className="sidebar-bottom">
              {nav('settings', '设置', Settings2)}
              <div className="sidebar-status">
                <span>
                  <i className="status-dot" /> 本地图库已就绪
                </span>
                <span>
                  {db.stats.frames.toLocaleString()} 帧 · {time(db.stats.seconds)}
                </span>
                {defaultDevice && <span className="device-name" title="默认拍摄设备">{defaultDevice.name}</span>}
              </div>
            </div>
          </aside>
          <main inert={!!selected}>
            {group && <GroupView {...actions} db={db} work={group} close={() => setStackId('')} />}
            {pages.includes(page) && !group && (
              <>
                <div className="page-header">
                  <div className="bar">
                    <h1>{log ? '观测日志' : year || '作品库'}</h1>
                    <small>
                      {log
                        ? logs.length + ' 段 · ' + time(sum(entries))
                        : gallery.ids.length + ' 张 · ' + time(gallery.seconds) + ' · 全库 ' + db.stats.images + ' 张'}
                    </small>
                  </div>
                  <button className="button primary" onClick={() => go('sky')}>
                    <Orbit />
                    打开星图
                  </button>
                </div>
                <div className="scroll">
                  <div className="gallery-toolbar">
                    <div className="search-input">
                      <Search />
                      <input
                        ref={input}
                        type="search"
                        aria-label="搜索"
                        value={search}
                        placeholder="搜索天体、日期、滤镜或备注…"
                        onChange={(e) => setSearch(e.target.value)}
                      />
                      <kbd>Ctrl F</kbd>
                    </div>
                    <select className="device-filter" aria-label="拍摄设备" value={deviceFilter} onChange={(e) => setDeviceFilter(e.target.value)}>
                      <option value="">全部设备</option>
                      {equipment.map((d) => <option key={d.id} value={d.id}>{d.name}{d.active ? '' : '（已停用）'}</option>)}
                      <option value="?">未指定设备</option>
                    </select>
                    {log && <select className="device-filter" aria-label="拍摄地点" value={siteFilter} onChange={e => setSiteFilter(e.target.value)}>
                      <option value="">全部地点</option>
                      {places.map(s => <option key={s.id} value={s.id}>{s.name}{s.active ? '' : '（已停用）'}</option>)}
                      <option value="?">未指定地点</option>
                    </select>}
                    <select aria-label="滤镜" value={filter} onChange={(e) => setFilter(e.target.value)}>
                      <option value="">全部滤镜</option>
                      {[...new Set(works.flatMap((w) => w.times.map((t) => t[4])))].map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                    {!log && (
                      <>
                        <select aria-label="组织方式" value={axis} onChange={e => setAxis(e.target.value as Axis)}>
                          <option value="work">按作品</option><option value="target">按目标</option><option value="date">按拍摄日期</option>
                        </select>
                        <select aria-label="展示层级" value={depth} onChange={e => setDepth(e.target.value as Depth)}>
                          <option value="cover">仅封面</option><option value="featured">精选成片</option><option value="all">全部图片</option>
                        </select>
                        <select
                          aria-label="视图"
                          value={wall ? 'wall' : 'cards'}
                          onChange={(e) => setWall(e.target.value === 'wall')}
                        >
                          <option value="wall">照片墙密铺</option>
                          <option value="cards">卡片视图</option>
                        </select>
                        <select
                          aria-label="图片大小"
                          value={size}
                          onChange={(e) => setSize(e.target.value as PreviewSize)}
                        >
                          <option value="normal">小</option>
                          <option value="large">中</option>
                          <option value="xlarge">大</option>
                        </select>
                        <div className="seg">
                          <button aria-pressed={!favs} onClick={() => setFavs(false)}>
                            全部
                          </button>
                          <button aria-pressed={favs} onClick={() => setFavs(true)}>
                            <Heart /> 收藏
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                  {!(log ? logs : gallery.ids).length ? (
                    <p className="empty">
                      {works.length
                        ? '未找到匹配的记录'
                        : '图库为空。可直接浏览星图，或在「多设备同步」中获取已有作品。'}
                    </p>
                  ) : log ? (
                    <table>
                      <thead>
                        <tr>
                          {['日期 · 北京时间', '拍摄时段', '目标', '拍摄设备', '拍摄地点', '环境温度', '滤镜', '入选 / 收到', '有效曝光', ''].map(
                            (h) => (
                              <th key={h}>{h}</th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {logs.map(({ id, t, device, capture, site }, i) => (
                          <tr
                            key={id}
                            onClick={() => setViewer(viewerFor(logIds[i], logIds))}
                          >
                            <td>{t[0].slice(0, 10)}</td>
                            <td>
                              {t[0].slice(11)} – {t[1].slice(11)}
                              {t[0].slice(0, 10) !== t[1].slice(0, 10) ? ' +1' : ''}
                            </td>
                            <td>{label(t[6])}</td>
                            <td><span className="device-name" title={device?.name}>{device?.name || '—'}</span></td>
                            <td><span className="device-name" title={site?.name}>{site?.name || '—'}</span></td>
                            <td>{capture?.ambientC != null ? capture.ambientC + ' °C' : '—'}</td>
                            <td>{t[4]}</td>
                            <td>
                              {t[2]} / {t[3]}
                            </td>
                            <td>{time(t[5])}</td>
                            <td>
                              <button className="icon-button" title="编辑拍摄参数" aria-label={'编辑拍摄参数 ' + t[0]}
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
              <iframe title="星图" ref={frame} key={[sync.skyRevision, db.prefs.worksRevision, db.prefs.sitesRevision].join(':')} onLoad={push} src="/atlas/index.html" />
            )}
            {page === 'plan' && <Plans db={db} edit={editPlan} sky={item => go('sky', '', item)}
              preview={() => go('sky', '', null)} view={id => actions.open(id, [id])} />}
            {page === 'devices' && <Equipment db={db} rows={observations} refresh={refresh} report={report}
              viewLog={(id) => { go('log'); setDeviceFilter(id); }} />}
            {page === 'sites' && <Sites db={db} rows={observations} refresh={refresh} report={report}
              viewLog={id => { go('log'); setSiteFilter(id); }} />}
            {!inSky && page !== 'plan' && page !== 'sites' && page !== 'devices' && !pages.includes(page) && (
              <Settings key={page} mode={page} sync={sync} db={db} refresh={refresh} report={report} />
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
                  <span>{roles[selected.im.role]}</span>
                  {selected.im.group && <small>{selected.im.group}</small>}
                  {versions.length > 1 && <select aria-label="当前版本" value={selected.id} onChange={e => choose(e.target.value)}>
                    {versions.map(p => <option key={p.id} value={p.id}>{p.im.label || '主图'}</option>)}
                  </select>}
                </div>
                <p>{targetLabel(selected.im.targets)}</p>
                <p className="mono">{filename(selected)}</p>
                <h1>{statsOf(selected)}</h1>
                <p>
                  {selected.im.frames ?? selected.work.times.reduce((n, r) => n + r[2], 0)} 帧 ×{' '}
                  {selected.im.seconds} s · {selected.width} × {selected.height}
                </p>
                <p>{selected.im.kind}</p>
                {selected.im.range && (
                  <p>网格范围 {selected.im.range.map((n) => time(n * selected.im.seconds)).join(' – ')}</p>
                )}
                <h2>坐标解算</h2>
                <p>
                  {selected.im.solution} {selected.im.rms != null ? ' · RMS ' + selected.im.rms + ' px' : ''}
                </p>
                <p>切平面中心 {selected.im.sky.map((n) => n.toFixed(5) + '°').join(' / ')}</p>
                <h2>全组拍摄记录 · 北京时间</h2>
                {observations.filter((r) => r.w.id === selected.work.id).map((row) => {
                  const { t, capture, device, site } = row;
                  return (
                    <button className="capture-row" key={row.id} onClick={() => setEditing(row)} title="查看设备说明和编辑拍摄参数">
                      <span className="session">
                        <span>{t[0].replace('T', ' ').slice(0, 16)} · {t[4]} · {label(t[6])}</span>
                        <strong>{time(t[5])}</strong>
                      </span>
                      <small><span className="device-name">{device?.name || '未指定设备'}</span>
                        {site && <span className="device-name">{site.name}</span>}
                        {capture?.ambientC != null && <span>{capture.ambientC} °C</span>}<Pencil /></small>
                    </button>
                  );
                })}
                <PatchSuggestions db={db!} work={selected.work} edit={editPlan} open={() => go('plan')} />
                <div className="bar actions">
                  <button className="button primary" onClick={() => locatePhoto(selected.id)}>
                    <MapPin /> 星图定位
                  </button>
                  <button
                    className="button secondary"
                    onClick={() => mark(selected, { favorite: !selected.mark.favorite }).catch(report)}
                  >
                    <Heart fill={selected.mark.favorite ? 'currentColor' : 'none'} />
                    {selected.mark.favorite ? '已收藏' : '收藏'}
                  </button>
                </div>
                <h2>作品备注</h2>
                <textarea
                  maxLength={3000}
                  value={draft}
                  onChange={(e) => setDrafts(new Map(drafts).set(selected.id, e.target.value))}
                  placeholder="记录拍摄条件、处理取舍或下次补拍想法"
                />
                <button
                  className="button secondary small"
                  disabled={selected.mark.note === draft}
                  onClick={() => mark(selected, { note: draft }).catch(report)}
                >
                  <Check />
                  保存备注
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
        <p className="empty">正在打开本地数据库…</p>
      )}
      <DatabaseWait />
      {message && (
        <button className="toast" role="alert" onClick={() => setMessage('')}>
          {message} <X />
        </button>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);

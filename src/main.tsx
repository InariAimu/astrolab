import { createRoot } from 'react-dom/client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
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
  Layers,
  Columns3,
  Settings2,
  FolderInput,
  Terminal,
  ChevronRight,
  ChevronLeft,
  ZoomIn,
  ZoomOut,
  Check,
  MapPin,
} from 'lucide-react';
import PhotoWall, { PreviewSize } from './PhotoWall';
import Settings from './Settings';
import {
  Library,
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
  yearOf,
} from './data';
import './studio.css';
import './style.css';

type Page = 'library' | 'log' | 'sky' | 'plan' | 'settings' | 'sync' | 'mcp';
const norm = (str: string) => str.toUpperCase().replace(/\s/g, '');
const win = getCurrentWindow();
function App() {
  const [db, setDb] = useState<Library>();
  const [page, setPage] = useState<Page>('library');
  const [year, setYear] = useState('');
  const [search, setSearch] = useState('');
  const [wall, setWall] = useState(true);
  const [size, setSize] = useState<PreviewSize>('large');
  const [stack, setStack] = useState(true);
  const [favs, setFavs] = useState(false);
  const [filter, setFilter] = useState('');
  const [current, setCurrent] = useState('');
  const [focus, setFocus] = useState('');
  const [message, setMessage] = useState('');
  const [importing, setImporting] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [draft, setDraft] = useState('');
  const drafts = useRef(new Map<string, string>());
  const input = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const counter = useRef(0);
  const refresh = useCallback(async () => {
    const id = ++counter.current;
    const lib = await load();
    if (id === counter.current) setDb(lib);
  }, []);
  const report = (e: unknown) => setMessage(String(e));
  useEffect(() => {
    void refresh().catch(report);
  }, [refresh]);
  useEffect(() => {
    function receive(e: MessageEvent) {
      if (
        !frame.current ||
        e.origin !== location.origin ||
        e.source !== frame.current.contentWindow ||
        e.data?.type !== 'setting'
      )
        return;
      const { key, value } = e.data;
      if (!['layers', 'mode', 'site', 'queue'].includes(key)) return;
      void (key === 'queue' ? persist('plans/queue', { id: 'queue', items: value }) : persist(key, value))
        .then(refresh)
        .catch(report);
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [refresh]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zoom) setZoom(false);
        else if (current) setCurrent('');
        else setMessage('');
      }
      if (e.ctrlKey && e.key === 'f') {
        input.current?.focus();
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [zoom, current]);
  async function ingest() {
    const path = await open({ directory: true, title: '选择含 WORKS.js、两份 CSV 和 images 的星野档案目录' });
    if (typeof path !== 'string') return;
    setImporting(true);
    try {
      const r = await invoke<{ added: number; unchanged: number }>('import_atlas', { path });
      await refresh();
      setMessage('已新增 ' + r.added + ' 组，已有 ' + r.unchanged + ' 组内容一致。');
      setPage('library');
    } finally {
      setImporting(false);
    }
  }
  function go(to: Page, yr = '', id = '') {
    setPage(to);
    setYear(yr);
    setCurrent('');
    setSearch('');
    setFavs(false);
    setFilter('');
    setFocus(id);
  }
  const works = db ? workList(db) : [];
  const years = [...new Set(works.flatMap((w) => w.times.map((t) => t[0].slice(0, 4))))].sort().reverse();
  const rows = works
    .flatMap((w) => w.times.map((t) => ({ w, t })))
    .filter(({ t }) => t[0].startsWith(year) && (!filter || t[4] === filter));
  const keyword = norm(search);
  const matches = (v: string) => norm(v).includes(keyword);
  const groupText = (w: (typeof works)[number]) =>
    [
      w.id,
      w.name,
      w.id === 'M52'
        ? 'NGC7635 气泡星云'
        : w.id === 'NGC281'
          ? 'NGC281W'
          : w.id === 'V743'
            ? 'V743 Cassiopeiae'
            : '',
    ].join(' ');
  const gallery = db
    ? works.flatMap((w) => {
        const sessions = rows.filter((r) => r.w.id === w.id);
        if (!sessions.length) return [];
        const groupMatch = matches(groupText(w)) || sessions.some(({ t }) => matches(t.join(' ')));
        const visible = photos(db, w).filter(
          (p) =>
            (!favs || p.mark.favorite) &&
            (groupMatch || matches([p.id, p.im.label, p.mark.note].join(' '))) &&
            (!year || !p.im.src || p.id.includes(year)) &&
            (!filter || p.id !== 'NGC7635_20231114' || filter === 'LP'),
        );
        return stack ? visible.slice(0, 1) : visible;
      })
    : [];
  const logs = rows
    .filter(({ w, t }) => matches(groupText(w) + ' ' + t.join(' ')))
    .sort((a, b) => b.t[0].localeCompare(a.t[0]));
  const selected = db && works.flatMap((w) => photos(db, w)).find((p) => p.id === current);
  const entries: Session[] = logs.map((r) => r.t);
  function inspect(p: Photo) {
    setCurrent(p.id);
    setDraft(drafts.current.get(p.id) ?? p.mark.note);
    setZoom(false);
  }
  async function mark(p: Photo, update: Partial<Photo['mark']>) {
    await persist('marks/' + p.id, { ...p.mark, ...update });
    if (update.note !== undefined) drafts.current.delete(p.id);
    await refresh();
  }
  function render(p: Photo) {
    const w = p.work;
    const badge = w.variants.length && stack;
    return (
      <article className={'asset-card ' + (p.mark.favorite ? 'has-favorite' : '')} key={p.id}>
        <button
          className="asset-main"
          title={label(p.id) + ' · ' + w.name + ' · ' + statsOf(p)}
          onClick={() => inspect(p)}
        >
          <div className="asset-frame">
            <img src={p.url} alt={p.id} />
          </div>
          <div className="asset-title">
            <strong>{label(p.im.src?.startsWith('NGC7635') ? 'NGC7635' : w.id)}</strong>{' '}
            {p.im.label || w.name}
            {!wall && (
              <small>
                {yearOf(w)} · {statsOf(p)}
              </small>
            )}
          </div>
        </button>
        {!!badge && (
          <span className="version-badge">
            <Layers />
            {w.variants.length + 1}
          </span>
        )}
        <button
          aria-label={'收藏 ' + p.id}
          title="收藏"
          className={'favorite-button ' + (p.mark.favorite ? 'is-favorite' : '')}
          onClick={() => mark(p, { favorite: !p.mark.favorite }).catch(report)}
        >
          <Heart fill={p.mark.favorite ? 'currentColor' : 'none'} />
        </button>
      </article>
    );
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
  const inSky = page === 'sky' || page === 'plan';
  const push = () => {
    if (db)
      frame.current?.contentWindow?.postMessage(
        {
          type: 'init',
          works: astroView(db),
          prefs: { ...db.prefs, queue: queue(db) },
          focus,
          showQueue: page === 'plan',
        },
        location.origin,
      );
  };
  function adjacent(step: number) {
    if (!selected || !gallery.length) return;
    const i = gallery.findIndex((p) => p.id === current || (stack && p.work.id === selected.work.id));
    inspect(gallery[(i + step + gallery.length) % gallery.length]);
  }
  return (
    <div className="app-shell">
      <header className="titlebar">
        <div className="titlebar-drag" data-tauri-drag-region>
          <img className="brand-mark" src="/zhipu-pixel.png" alt="" />
          <strong className="brand-name">AstroLab</strong>
        </div>
        <button className="sync-indicator" onClick={() => go('mcp')}>
          <Terminal />
          MCP {db?.prefs.mcp === false ? '关闭' : '只读'}
        </button>
        <button className="sync-indicator" onClick={() => go('sync')}>
          <Cloud />
          {db?.sync.conflicts.length
            ? db.sync.conflicts.length + ' 项冲突'
            : db?.sync.last
              ? db.sync.pending
                ? db.sync.pending + ' 条待同步'
                : '已同步'
              : '未配置同步'}
        </button>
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
          <aside className="sidebar">
            <div className="sidebar-top">
              {nav('library', '作品库', Images, db.stats.images)}
              {nav('sky', '星图', Orbit)}
              {nav('log', '观测日志', CalendarDays, db.stats.sessions)}
              {nav('plan', '补拍计划', CalendarClock, queue(db).length)}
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
                <span>Seestar S50</span>
              </div>
            </div>
          </aside>
          <main>
            {pages.includes(page) && (
              <>
                <div className="page-header">
                  <div className="bar">
                    <h1>{log ? '观测日志' : year || '作品库'}</h1>
                    <small>
                      {log
                        ? logs.length + ' 段 · ' + time(sum(entries))
                        : gallery.length + (stack ? ' 组' : ' 张') + ' · 共 ' + db.stats.images + ' 张图片'}
                    </small>
                  </div>
                  <div className="bar">
                    {!log && (
                      <button
                        className="button secondary"
                        disabled={importing}
                        onClick={() => ingest().catch(report)}
                      >
                        <FolderInput />
                        {importing ? '校验中…' : '导入星野档案'}
                      </button>
                    )}
                    <button className="button primary" disabled={!works.length} onClick={() => go('sky')}>
                      <Orbit />
                      打开星图
                    </button>
                  </div>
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
                    <select aria-label="滤镜" value={filter} onChange={(e) => setFilter(e.target.value)}>
                      <option value="">全部滤镜</option>
                      {[...new Set(works.flatMap((w) => w.times.map((t) => t[4])))].map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                    {!log && (
                      <>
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
                          <button
                            aria-label="展开版本"
                            title="展开全部版本"
                            aria-pressed={!stack}
                            onClick={() => setStack(false)}
                          >
                            <Columns3 />
                          </button>
                          <button
                            aria-label="合并版本"
                            title="同一目标合并显示"
                            aria-pressed={stack}
                            onClick={() => setStack(true)}
                          >
                            <Layers />
                          </button>
                        </div>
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
                  {!(log ? logs : gallery).length ? (
                    <p className="empty">
                      {works.length
                        ? '未找到匹配的记录'
                        : '选择「导入星野档案」读取本地 SkyAtlas 目录，或在多设备同步中连接自己的服务。'}
                    </p>
                  ) : log ? (
                    <table>
                      <thead>
                        <tr>
                          {['日期 · 北京时间', '拍摄时段', '目标', '滤镜', '入选 / 收到', '有效曝光', ''].map(
                            (h) => (
                              <th key={h}>{h}</th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {logs.map(({ w, t }) => (
                          <tr
                            key={w.id + t[0]}
                            onClick={() =>
                              inspect(
                                photos(db, w).find(
                                  (p) => p.id.startsWith(t[6] + '_') && p.id.includes(t[0].slice(0, 4)),
                                ) || photos(db, w)[0],
                              )
                            }
                          >
                            <td>{t[0].slice(0, 10)}</td>
                            <td>
                              {t[0].slice(11)} – {t[1].slice(11)}
                              {t[0].slice(0, 10) !== t[1].slice(0, 10) ? ' +1' : ''}
                            </td>
                            <td>{label(t[6])}</td>
                            <td>{t[4]}</td>
                            <td>
                              {t[2]} / {t[3]}
                            </td>
                            <td>{time(t[5])}</td>
                            <td>
                              <ChevronRight />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : wall ? (
                    <PhotoWall items={gallery} size={size} renderItem={render} />
                  ) : (
                    <div className={'cards ' + size}>{gallery.map(render)}</div>
                  )}
                </div>
              </>
            )}
            {inSky &&
              (works.length ? (
                <iframe title="星图" ref={frame} key={page + focus} onLoad={push} src="/atlas/index.html" />
              ) : (
                <p className="empty">请先导入星野档案。</p>
              ))}
            {!inSky && !pages.includes(page) && (
              <Settings key={page} mode={page} db={db} refresh={refresh} report={report} />
            )}
          </main>
          {selected && (
            <div className="shade" role="dialog" aria-label="作品详情">
              <div className="preview">
                <div className={'viewer ' + (zoom ? 'zoomed' : '')}>
                  <img src={selected.url} alt={selected.id} onClick={() => setZoom(!zoom)} />
                </div>
                {!log && gallery.length > 1 && (
                  <>
                    <button className="previous" title="上一张" onClick={() => adjacent(-1)}>
                      <ChevronLeft />
                    </button>
                    <button className="next" title="下一张" onClick={() => adjacent(1)}>
                      <ChevronRight />
                    </button>
                  </>
                )}
                <button className="zoom" title="缩放" onClick={() => setZoom(!zoom)}>
                  {zoom ? <ZoomOut /> : <ZoomIn />}
                </button>
              </div>
              <section className="metadata">
                <div className="bar">
                  <h1>
                    {label(selected.work.id)} · {selected.work.name}
                  </h1>
                  <button className="icon-button close" aria-label="关闭详情" onClick={() => setCurrent('')}>
                    <X />
                  </button>
                </div>
                <div className="versions">
                  {photos(db, selected.work).map((p) => (
                    <button key={p.id} aria-pressed={p.id === current} onClick={() => inspect(p)}>
                      {p.im.label || '主图'}
                    </button>
                  ))}
                </div>
                <p className="mono">{current}.png</p>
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
                {selected.work.times.map((t) => (
                  <div className="session" key={t[0]}>
                    <span>
                      {t[0].replace('T', ' ').slice(0, 16)} · {t[4]}
                      {selected.work.id === 'M52' ? ' ' + t[6] : ''}
                    </span>
                    <strong>{time(t[5])}</strong>
                  </div>
                ))}
                {selected.work.patches && (
                  <>
                    <h2>建议补拍</h2>
                    {selected.work.patches.map((p) => (
                      <div className="session" key={p.id}>
                        <span>
                          {p.id} · {p.name}
                        </span>
                        <strong>{time(p.goal)}</strong>
                      </div>
                    ))}
                  </>
                )}
                <div className="bar actions">
                  <button className="button primary" onClick={() => go('sky', '', current)}>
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
                  onChange={(e) => {
                    setDraft(e.target.value);
                    drafts.current.set(selected.id, e.target.value);
                  }}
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
                  <code>{selected.im.path.slice(7, -4)}</code>
                </details>
              </section>
            </div>
          )}
        </>
      ) : (
        <p className="empty">正在打开本地数据库…</p>
      )}
      {message && (
        <button className="toast" role="alert" onClick={() => setMessage('')}>
          {message} <X />
        </button>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);

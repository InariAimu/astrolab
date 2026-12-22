import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronDown, CircleAlert, Cloud, CloudCheck, FileUp, LoaderCircle, RefreshCw, Save, Settings2 } from 'lucide-react';
import type { Library, SyncConfig, SyncResult } from './data';
import './sync.css';

type View = Library['sync'];
type Connection = { config: SyncConfig; token: string };
export type GallerySync = ReturnType<typeof useGallerySync>;

export function useGallerySync(view: View | undefined, refresh: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [skyRevision, setSkyRevision] = useState(0);
  const running = useRef(false);

  async function perform(action: () => Promise<void>) {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      await refresh();
      return true;
    } catch (err) {
      setError(String(err));
      return false;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function save(connection: Connection) {
    return perform(() => invoke<void>('save_sync_config', { ...connection }));
  }

  function synchronize(connection?: Connection) {
    return perform(async () => {
      const config = connection?.config ?? view?.config;
      if (!config?.url || !config.deviceId) throw Error('请先设置同步连接');
      const result = await invoke<SyncResult>('sync_now', {
        url: config.url, device: config.deviceId, token: connection?.token.trim() ?? '', remember: false,
      });
      if (result.skyChanged) setSkyRevision((v) => v + 1);
    });
  }

  const auto = !!view?.config.enabled && !!view.hasToken;
  const tick = useEffectEvent(() => {
    if (auto && !view?.conflicts.length) void synchronize();
  });
  useEffect(() => {
    if (!auto) return;
    const timer = window.setInterval(tick, 300_000);
    return () => window.clearInterval(timer);
  }, [auto, view?.config.url, view?.config.deviceId]);

  return { save, synchronize, busy, error, skyRevision, auto };
}

function latest(view: View) {
  return view.last && view.last.url === view.config.url && view.last.device === view.config.deviceId
    ? view.last : undefined;
}

function Summary({ view, sync }: { view: View; sync: GallerySync }) {
  const last = latest(view);
  return <div className="sync-summary" aria-live="polite">
    <p>{sync.busy ? '正在处理同步请求…' : last ? '上次成功　' + new Date(last.time).toLocaleString() : '尚未完成同步'}</p>
    <p>待上传 {view.pending} 条记录{last && '　·　上传 ' + last.uploaded + ' 张　下载 ' + last.downloaded + ' 张'}</p>
    {!!view.conflicts.length && <p className="sync-problem">有 {view.conflicts.length} 项冲突，自动同步暂停，请在设置中处理。</p>}
    {view.config.url && !view.hasToken && <p className="sync-problem">本机未保存此连接的令牌。</p>}
    {sync.error && <p className="sync-problem" role="alert">{sync.error}</p>}
  </div>;
}

export function SyncStatus({ view, sync, openSettings }: { view: View; sync: GallerySync; openSettings: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const configured = !!view.config.url && view.hasToken;
  const problem = !!sync.error || !!view.conflicts.length;
  const last = latest(view);
  const Icon = sync.busy ? LoaderCircle : problem ? CircleAlert : last && !view.pending ? CloudCheck : Cloud;
  const text = sync.busy ? '正在同步' : view.conflicts.length ? view.conflicts.length + ' 项冲突'
    : sync.error ? '同步失败' : !configured ? '未配置同步' : view.pending ? view.pending + ' 条待同步'
    : last ? '已同步' : '等待同步';
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const syncNow = () => { setOpen(true); void sync.synchronize(); };
  return <div className="titlebar-sync" ref={root}>
    <button ref={trigger} className={'sync-indicator' + (problem ? ' has-error' : '')}
      aria-expanded={open} aria-label={'同步状态 ' + text} onClick={() => setOpen(!open)}>
      <Icon className={sync.busy ? 'sync-spin' : ''} />{text}<ChevronDown className="sync-chevron" />
    </button>
    <button className="sync-now" title="立即同步" aria-label="立即同步" disabled={!configured || sync.busy} onClick={syncNow}>
      <RefreshCw className={sync.busy ? 'sync-spin' : ''} />
    </button>
    {open && <section className="sync-popover" aria-label="多设备同步状态">
      <div className="bar"><strong>多设备同步</strong><small>{sync.auto ? '每 5 分钟' : '手动同步'}</small></div>
      <p>{view.config.url || '配置连接，跨电脑同步天文作品与观测日志。'}</p>
      <Summary sync={sync} view={view} />
      <div className="bar">
        <button className="button secondary small" onClick={() => { setOpen(false); openSettings(); }}><Settings2 />同步设置</button>
        <button className="button primary small" onClick={syncNow} disabled={!configured || sync.busy}><RefreshCw />立即同步</button>
      </div>
    </section>}
  </div>;
}

export function SyncSettings({ view, sync }: { view: View; sync: GallerySync }) {
  const [config, setConfig] = useState(view.config);
  const [token, setToken] = useState('');
  const [notice, setNotice] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const same = config.url === view.config.url && config.deviceId === view.config.deviceId;
  const dirty = !same || config.enabled !== view.config.enabled || !!token;
  const ready = !!config.url.trim() && !!config.deviceId.trim();
  async function save() {
    setNotice('');
    const normalized = { ...config, url: config.url.trim().replace(/\/+$/, ''), deviceId: config.deviceId.trim() };
    if (await sync.save({ config: normalized, token })) {
      setConfig(normalized);
      setToken('');
      setNotice('已保存连接设置');
    }
  }
  async function importFile(f: File) {
    try {
      if (f.size > 16384) throw Error();
      const v = JSON.parse((await f.text()).replace(/^\uFEFF/, ''));
      const c = v?.config;
      if (typeof c?.url !== 'string' || typeof c.deviceId !== 'string' ||
          typeof v.token !== 'string' || v.token.length < 32) throw Error();
      setConfig({ url: c.url, deviceId: c.deviceId, enabled: c.enabled === true });
      setToken(v.token);
      setNotice('已读取连接文件，请核对服务地址与设备 ID 后保存。');
    } catch {
      setNotice('无法读取，请选择有效的 AstroLab 连接 JSON 文件。');
    }
  }
  return <>
    <h2><Cloud /> AstroLab Sync</h2>
    <p>同步作品原图、解算、拍摄设备、地点（含私密坐标与窗口）、观测参数、收藏、备注、补拍建议及拍摄计划（含目标曝光和完成状态）。默认地点、窗口选择、MCP 权限和连接凭据只保留在本机。</p>
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} onChange={() => setNotice('')}>
      <label><input type="checkbox" checked={config.enabled} disabled={sync.busy}
        onChange={(e) => setConfig({ ...config, enabled: e.target.checked })} /> 应用运行时每 5 分钟自动同步</label>
      <label>服务地址<input type="url" required value={config.url} spellCheck={false}
        disabled={sync.busy} placeholder="https://sync.example.com/astrolab"
        onChange={(e) => { setConfig({ ...config, url: e.target.value }); setToken(''); }} /></label>
      <label>同步设备 ID<input required value={config.deviceId} disabled={sync.busy}
        placeholder="每台电脑使用独立的设备 ID" spellCheck={false}
        onChange={(e) => { setConfig({ ...config, deviceId: e.target.value }); setToken(''); }} /></label>
      <label>设备令牌<input type="password" autoComplete="new-password" value={token} disabled={sync.busy}
        placeholder={same && view.hasToken ? '已保存，留空保持不变' : '输入本机令牌或导入连接文件'}
        onChange={(e) => setToken(e.target.value)} /></label>
      <p>保存后，令牌将存入 Windows 凭据管理器。关闭自动同步仍可通过标题栏手动同步。</p>
      <div className="bar">
        <button className="button primary" disabled={sync.busy || !ready || !dirty}><Save />保存设置</button>
        <button type="button" className="button secondary" disabled={sync.busy || !ready || config.enabled !== view.config.enabled || (!token && (!same || !view.hasToken))}
          onClick={() => { setNotice(''); void sync.synchronize({ config, token }); }}><RefreshCw />立即同步</button>
        <button type="button" className="button secondary" disabled={sync.busy} onClick={() => file.current?.click()}><FileUp />导入连接文件</button>
        <input ref={file} hidden type="file" accept=".json" onChange={(e) => {
          const selected = e.target.files?.[0];
          e.target.value = '';
          if (selected) void importFile(selected);
        }} />
      </div>
    </form>
    {notice && <p role="status">{notice}</p>}
    <Summary sync={sync} view={view} />
  </>;
}

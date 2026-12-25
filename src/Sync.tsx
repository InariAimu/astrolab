import { dateTime, errorText, tr } from './i18n';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { CircleAlert, Cloud, CloudCheck, FileUp, LoaderCircle, RefreshCw, Save } from 'lucide-react';
import type { Library, SyncConfig, SyncResult } from './data';
import './sync.css';

type View = Library['sync'];
type Connection = { config: SyncConfig; token: string };
export type GallerySync = ReturnType<typeof useGallerySync>;

export function useGallerySync(view: View | undefined, refresh: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
      if (!config?.url || !config.deviceId) throw Error(tr('请先设置同步连接'));
      await invoke<SyncResult>('sync_now', {
        url: config.url, device: config.deviceId, token: connection?.token.trim() ?? '', remember: false,
      });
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

  return { save, synchronize, busy, error, auto };
}

function latest(view: View) {
  return view.last && view.last.url === view.config.url && view.last.device === view.config.deviceId
    ? view.last : undefined;
}

function Summary({ view, sync }: { view: View; sync: GallerySync }) {
  const last = latest(view);
  return <div className="sync-summary" aria-live="polite">
    <p>{sync.busy ? tr('正在处理同步请求…') : last ? tr('上次成功　') + dateTime(last.time) : tr('尚未完成同步')}</p>
    <p>{tr('待上传 {0} 条记录', view.pending)}{last && ' · ' + tr('上传 {0} 张 · 下载 {1} 张', last.uploaded, last.downloaded)}</p>
    {!!view.conflicts.length && <p className="sync-problem">{tr('有 {0} 项冲突，自动同步暂停，请在设置中处理。', view.conflicts.length)}</p>}
    {view.config.url && !view.hasToken && <p className="sync-problem">{tr('本机未保存此连接的令牌。')}</p>}
    {sync.error && <p className="sync-problem" role="alert">{errorText(sync.error)}</p>}
  </div>;
}

export function SyncStatus({ view, sync, openSettings }: { view: View; sync: GallerySync; openSettings: () => void }) {
  const configured = !!view.config.url && view.hasToken;
  const problem = !!sync.error || !!view.conflicts.length;
  const last = latest(view);
  const Icon = sync.busy ? LoaderCircle : problem ? CircleAlert : last && !view.pending ? CloudCheck : Cloud;
  const text = sync.busy ? tr('正在同步') : view.conflicts.length ? tr('{0} 项冲突', view.conflicts.length)
    : sync.error ? tr('同步失败') : !configured ? tr('未配置同步') : view.pending ? tr('{0} 条待同步', view.pending)
    : last ? tr('已同步') : tr('等待同步');
  return <div className="titlebar-sync">
    <button className={'sync-indicator' + (problem ? ' has-error' : '')}
      title={tr('打开同步设置')} aria-label={tr('同步状态 ') + text} onClick={openSettings}>
      <Icon className={sync.busy ? 'sync-spin' : ''} />{text}
    </button>
    <button className="sync-now" title={tr('立即同步')} aria-label={tr('立即同步')} disabled={!configured || sync.busy}
      onClick={() => void sync.synchronize()}>
      <RefreshCw className={sync.busy ? 'sync-spin' : ''} />
    </button>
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
    <p>{tr('同步作品原图、解算、拍摄设备、地点（含私密坐标与窗口）、观测参数、收藏、备注、补拍建议及拍摄计划（含目标曝光和完成状态）。默认地点、窗口选择、MCP 权限和连接凭据只保留在本机。')}</p>
    <Summary sync={sync} view={view} />
    <form onSubmit={(e) => { e.preventDefault(); void save(); }} onChange={() => setNotice('')}>
      <label><input type="checkbox" checked={config.enabled} disabled={sync.busy}
        onChange={(e) => setConfig({ ...config, enabled: e.target.checked })} /> {tr('应用运行时每 5 分钟自动同步')}</label>
      <label>{tr('服务地址')}<input type="url" required value={config.url} spellCheck={false}
        disabled={sync.busy} placeholder="https://sync.example.com/astrolab"
        onChange={(e) => { setConfig({ ...config, url: e.target.value }); setToken(''); }} /></label>
      <label>{tr('同步设备 ID')}<input required value={config.deviceId} disabled={sync.busy}
        placeholder={tr('每台电脑使用独立的设备 ID')} spellCheck={false}
        onChange={(e) => { setConfig({ ...config, deviceId: e.target.value }); setToken(''); }} /></label>
      <label>{tr('设备令牌')}<input type="password" autoComplete="new-password" value={token} disabled={sync.busy}
        placeholder={same && view.hasToken ? tr('已保存，留空保持不变') : tr('输入本机令牌或导入连接文件')}
        onChange={(e) => setToken(e.target.value)} /></label>
      <p>{tr('保存后，令牌将存入 Windows 凭据管理器。关闭自动同步仍可通过标题栏手动同步。')}</p>
      <div className="bar">
        <button className="button primary" disabled={sync.busy || !ready || !dirty}><Save />{tr('保存设置')}</button>
        <button type="button" className="button secondary" disabled={sync.busy || !ready || config.enabled !== view.config.enabled || (!token && (!same || !view.hasToken))}
          onClick={() => { setNotice(''); void sync.synchronize({ config, token }); }}><RefreshCw />{tr('立即同步')}</button>
        <button type="button" className="button secondary" disabled={sync.busy} onClick={() => file.current?.click()}><FileUp />{tr('导入连接文件')}</button>
        <input ref={file} hidden type="file" accept=".json" onChange={(e) => {
          const selected = e.target.files?.[0];
          e.target.value = '';
          if (selected) void importFile(selected);
        }} />
      </div>
    </form>
    {notice && <p role="status">{tr(notice)}</p>}
  </>;
}

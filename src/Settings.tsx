import { tr, errorText, languagePreference, setLanguage, type LanguagePreference } from './i18n';
import { version } from '../package.json';
import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Cloud, Copy, Database, Info, Languages, SlidersHorizontal, Terminal } from 'lucide-react';
import { Library, persist, videoTime } from './data';
import { SyncSettings, type GallerySync } from './Sync';

const tabs = [
  ['general', '通用', SlidersHorizontal],
  ['sync', '多设备同步', Cloud],
  ['mcp', 'Agent 访问', Terminal],
  ['about', '关于', Info],
] as const;
export type SettingsTab = typeof tabs[number][0];
type Props = { db: Library; refresh: () => Promise<void>; report: (e: unknown) => void };
export function McpStatus({ db, refresh, report, open }: Props & { open: () => void }) {
  const [busy, setBusy] = useState(false);
  const enabled = db.prefs.mcp !== false;
  const state = !enabled ? tr('已关闭') : db.prefs.mcpWrite ? tr('读写') : tr('只读');
  return <div className="titlebar-mcp">
    <button className="mcp-indicator" title={tr('打开 Agent 访问设置')} onClick={open}>
      <span className={'mcp-dot' + (enabled ? ' listening' : '')} />MCP {state}
    </button>
    <button className="mcp-switch" role="switch" aria-label={tr('本机 MCP')} aria-checked={enabled}
      title={enabled ? tr('关闭本机 MCP') : tr('开启本机 MCP')} disabled={busy}
      onClick={() => {
        setBusy(true);
        void persist('mcp', !enabled).then(refresh).catch(report).finally(() => setBusy(false));
      }} />
  </div>;
}

export default function Settings({ tab, onTab, ...props }: Props & {
  sync: GallerySync; tab: SettingsTab; onTab: (tab: SettingsTab) => void;
}) {
  return <>
    <div className="page-header"><h1>{tr('设置')}</h1></div>
    <div className="settings-layout">
      <nav aria-label={tr('设置')}>
        {tabs.map(([id, text, Icon]) => (
          <button className={'nav-item' + (tab === id ? ' active' : '')} key={id}
            aria-current={tab === id ? 'page' : undefined} onClick={() => onTab(id)}>
            <Icon />{tr(text)}
          </button>
        ))}
      </nav>
      <div className="scroll" key={tab}><Panel {...props} mode={tab} /></div>
    </div>
  </>;
}

type Check = { checked: number; issues: string[] };

function Panel({ db, refresh, report, mode, sync }: Props & { sync: GallerySync; mode: SettingsTab }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | Check>('');
  const [diff, setDiff] = useState<{ key: string; local: unknown; remote: unknown }>();
  async function run(fn: () => Promise<string | Check>) {
    setBusy(true);
    setResult('');
    try {
      setResult(await fn());
      await refresh();
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  }
  const change = (key: string, value: unknown) => persist(key, value).then(refresh).catch(report);
  return (
    <div className="settings">
      {mode === 'general' && (
        <>
          <div className="language-row">
            <h2><Languages /><label htmlFor="language">{tr('界面语言')}</label></h2>
            <select id="language" value={languagePreference()} onChange={event => setLanguage(event.target.value as LanguagePreference)}>
              <option value="system">{tr('跟随系统')}</option>
              <option value="zh-CN">{'简体中文'}</option>
              <option value="en">English</option>
            </select>
          </div>
          <h2>
            <Database /> {tr('本地图库')}
          </h2>
          <p>
            {tr('数据库和按 SHA-256 归档的图片保存在程序旁。退出应用后，可复制整个便携目录。请保管好其中的作品及机位信息。')}
          </p>
          <code>{db.root}</code>
          <div className="library-stats">
            {[
              ['录像段数', db.stats.recordings ?? 0], ['已知录像时长', videoTime(db.stats.videoSeconds)],
              ['已知素材帧数', db.stats.videoFrames ?? '—'], ['深空入选帧数', db.stats.frames],
              ['作品组', db.stats.works], ['图片', db.stats.images],
              ['含网格的作品组', db.stats.gridWorks], ['含网格的图片', db.stats.gridImages],
            ].map(([title, count]) => <div key={title}><small>{tr(String(title))}</small><strong>{count}</strong></div>)}
          </div>
          <button className="button secondary" disabled={busy}
            onClick={() => run(() => invoke<Check>('check_library'))}>
            {busy ? tr('校验中…') : tr('验证数据库和图片')}
          </button>
        </>
      )}
      {mode === 'about' && (
        <>
          <h2><Info />AstroLab · v{version}</h2>
          <p>
            {tr('星图沿用 S50 星野档案。图库、同步与 MCP 基于 GPT Image Studio。星表来自 HYG、OpenNGC、Gaia DR3 和 D3-Celestial，星历采用 Astronomy Engine。观测时段按北京时间显示。')}
          </p>
        </>
      )}
      {mode === 'mcp' && (
        <>
          <h2>
            <Terminal /> {tr('本机 MCP')}
          </h2>
          <label>
            <input
              type="checkbox"
              checked={db.prefs.mcp !== false}
              onChange={(e) => change('mcp', e.target.checked)}
            />{' '}
            {tr('允许本机 Agent 查询图库、拍摄设备、地点、观测、备注和计划')}
          </label>
          <label>
            <input type="checkbox" disabled={db.prefs.mcp === false} checked={db.prefs.mcpWrite === true}
              onChange={(e) => change('mcpWrite', e.target.checked)} />{' '}
            {tr('允许写入拍摄设备、地点和观测参数')}
          </label>
          <span className="mcp-help">{tr('可创建或更新设备与地点，或为已有观测补录设备、温度、湿度、增益及备注。不会覆盖图片、解算和曝光统计。此权限仅保存在本机。')}</span>
          <label>
            <input
              type="checkbox"
              disabled={db.prefs.mcp === false}
              checked={!!db.prefs.thumbnails}
              onChange={(e) => change('thumbnails', e.target.checked)}
            />{' '}
            {tr('允许读取最多 384 像素的缩略图')}
          </label>
          <p>
            {tr('由 Agent 通过 stdio 启动，退出桌面程序后仍可使用。工具隐藏私密地点坐标、海拔和点集。公开地点的完整信息、私密地点的名称与说明可见。返回内容可能进入 Agent 上下文，请仅连接信任的客户端。')}
          </p>
          <h2>{tr('Codex 配置')}</h2>
          <pre>{db.config}</pre>
          <button
            className="button secondary"
            onClick={() =>
              navigator.clipboard
                .writeText(db.config)
                .then(() => setResult('已复制配置'))
                .catch(report)
            }
          >
            <Copy /> {tr('复制配置')}
          </button>
          <p>{tr('移动便携目录后，请重新复制新路径。此处的开关仅控制 AstroLab MCP 工具。')}</p>
          <code>
            library_stats · search_works · get_work · list_observations · list_plans · get_thumbnail · list_devices · list_sites · save_device · save_site · update_observation
          </code>
          <h2>{tr('写入拍摄参数')}</h2>
          <p>{tr('先用 list_devices 获取设备编号，或使用 save_device 添加设备。用 list_sites 查询地点或用 save_site 新增。再用 list_observations 查询拍摄时段，取 observationId 作为 update_observation 的 id。仅填写要更新的字段。')}</p>
          <code>
            {JSON.stringify({ id: tr('观测时段的 observationId'), changes: { deviceId: 'seestar-s50', ambientC: 8.5, humidity: 65 } }, null, 2)}
          </code>
        </>
      )}
      {mode === 'sync' && (
        <>
          <SyncSettings sync={sync} view={db.sync} />
          {db.sync.conflicts.map((k) => (
            <button
              key={k}
              className="button secondary"
              disabled={sync.busy || busy}
              onClick={() =>
                invoke<{ local: unknown; remote: unknown }>('compare_conflict', { key: k })
                  .then((d) => setDiff({ ...d, key: k }))
                  .catch(report)
              }
            >
              {tr('对比冲突')} {k}
            </button>
          ))}
          {diff && (
            <>
              <div className="comparison">
                {[diff.local, diff.remote].map((d, i) => (
                  <div key={i}>
                    <b>{i ? tr('服务端') : tr('本机')}</b>
                    <pre>{JSON.stringify(d, null, 2)}</pre>
                    <button
                      className="button secondary"
                      disabled={busy || sync.busy || !db.sync.conflicts.includes(diff.key)}
                      onClick={() =>
                        run(async () => {
                          await invoke('resolve_conflict', { key: diff.key, remote: !!i });
                          setDiff(undefined);
                          return i ? '已采用服务端版本' : '已保留本机版本，请再次同步。';
                        })
                      }
                    >
                      {i ? tr('采用服务端版本') : tr('保留本机版本')}
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
      {result && <p role="status">{typeof result === 'string' ? tr(result) :
        [tr('已检查 {0} 张图片，发现 {1} 项异常。', result.checked + result.issues.length, result.issues.length), ...result.issues.map(errorText)].join('\n')}</p>}
    </div>
  );
}

import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Copy, Database, Terminal } from 'lucide-react';
import { Library, persist } from './data';
import { SyncSettings, type GallerySync } from './Sync';

type Props = { db: Library; refresh: () => Promise<void>; report: (e: unknown) => void; mode: string };
export function McpStatus({ db, refresh, report, open }: Omit<Props,'mode'> & { open: () => void }) {
  const [busy, setBusy] = useState(false);
  const enabled = db.prefs.mcp !== false;
  const state = !enabled ? '关闭' : db.prefs.mcpWrite ? '读写' : '只读';
  return <div className="titlebar-mcp">
    <button className="mcp-indicator" title="打开 Agent 访问设置" onClick={open}>
      <span className={'mcp-dot' + (enabled ? ' listening' : '')} />MCP {state}
    </button>
    <button className="mcp-switch" role="switch" aria-label="本机 MCP" aria-checked={enabled}
      title={enabled ? '关闭本机 MCP' : '开启本机 MCP'} disabled={busy}
      onClick={() => {
        setBusy(true);
        void persist('mcp', !enabled).then(refresh).catch(report).finally(() => setBusy(false));
      }} />
  </div>;
}

export default function Settings({ db, refresh, report, mode, sync }: Props & { sync: GallerySync }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [diff, setDiff] = useState<{ key: string; local: unknown; remote: unknown }>();
  async function run(fn: () => Promise<string>) {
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
  const title = mode === 'mcp' ? 'Agent 访问' : mode === 'sync' ? '多设备同步' : '设置';
  return (
    <>
      <div className="page-header">
        <h1>{title}</h1>
      </div>
      <div className="scroll">
        <div className="settings">
          {mode === 'settings' && (
            <>
              <h2>
                <Database /> 本地图库
              </h2>
              <p>
                数据库和按 SHA-256
                归档的图片保存在程序旁。退出应用后，可复制整个便携目录。请保管好其中的作品及机位信息。
              </p>
              <code>{db.root}</code>
              <p>
                {db.stats.works} 组作品 · {db.stats.images} 张图片<br />
                有曝光网格的作品 {db.stats.gridWorks} 组 · 有曝光网格的图片 {db.stats.gridImages} 张
              </p>
              <button
                className="button secondary"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    const r = await invoke<{ checked: number; issues: string[] }>('check_library');
                    return (
                      '通过校验 ' + r.checked + ' 张，异常 ' + r.issues.length + ' 张。' + r.issues.join('\n')
                    );
                  })
                }
              >
                {busy ? '校验中…' : '验证数据库和图片'}
              </button>
              <h2>关于 AstroLab · v0.1</h2>
              <p>
                星图沿用 S50 星野档案。图库、同步与 MCP 基于 GPT Image Studio。星表来自 HYG、OpenNGC、Gaia DR3
                和 D3-Celestial，星历采用 Astronomy Engine。观测时段按北京时间显示。
              </p>
            </>
          )}
          {mode === 'mcp' && (
            <>
              <h2>
                <Terminal /> 本机 MCP
              </h2>
              <label>
                <input
                  type="checkbox"
                  checked={db.prefs.mcp !== false}
                  onChange={(e) => change('mcp', e.target.checked)}
                />{' '}
                允许本机 Agent 查询图库、拍摄设备、地点、观测、备注和计划
              </label>
              <label>
                <input type="checkbox" disabled={db.prefs.mcp === false} checked={db.prefs.mcpWrite === true}
                  onChange={(e) => change('mcpWrite', e.target.checked)} />{' '}
                允许写入拍摄设备、地点和观测参数
              </label>
              <span className="mcp-help">可创建或更新设备与地点，或为已有观测补录设备、温度、湿度、增益及备注。不会覆盖图片、解算和曝光统计。此权限仅保存在本机。</span>
              <label>
                <input
                  type="checkbox"
                  disabled={db.prefs.mcp === false}
                  checked={!!db.prefs.thumbnails}
                  onChange={(e) => change('thumbnails', e.target.checked)}
                />{' '}
                允许读取最多 384 像素的缩略图
              </label>
              <p>
                由 Agent 通过 stdio 启动，退出桌面程序后仍可使用。工具隐藏私密地点坐标、海拔和点集。公开地点的完整信息、私密地点的名称与说明可见。返回内容可能进入
                Agent 上下文，请仅连接信任的客户端。
              </p>
              <h2>Codex 配置</h2>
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
                <Copy /> 复制配置
              </button>
              <p>移动便携目录后，请重新复制新路径。此处的开关仅控制 AstroLab MCP 工具。</p>
              <code>
                library_stats · search_works · get_work · list_observations · list_plans · get_thumbnail · list_devices
              </code>
              <h2>写入拍摄参数</h2>
              <p>先用 list_devices 获取设备编号，或使用 save_device 添加设备。用 list_sites 查询地点或用 save_site 新增。再用 list_observations 查询拍摄时段，取 observationId 作为 update_observation 的 id。仅填写要更新的字段。</p>
              <code>
                {JSON.stringify({ id: '观测时段的 observationId', changes: { deviceId: 'seestar-s50', ambientC: 8.5, humidity: 65 } }, null, 2)}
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
                  对比冲突 {k}
                </button>
              ))}
              {diff && (
                <>
                  <div className="comparison">
                    {[diff.local, diff.remote].map((d, i) => (
                      <div key={i}>
                        <b>{i ? '服务端' : '本机'}</b>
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
                          {i ? '采用服务端版本' : '保留本机版本'}
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </>
          )}
          {result && <p role="status">{result}</p>}
        </div>
      </div>
    </>
  );
}

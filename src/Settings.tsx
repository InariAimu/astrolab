import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Cloud, Copy, Database, RefreshCw, Terminal } from 'lucide-react';
import { Library, persist } from './data';

type Props = { db: Library; refresh: () => Promise<void>; report: (e: unknown) => void; mode: string };
export default function Settings({ db, refresh, report, mode }: Props) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [diff, setDiff] = useState<{ key: string; local: unknown; remote: unknown }>();
  const [url, setUrl] = useState(db.sync.last?.url || '');
  const [device, setDevice] = useState(db.sync.last?.device || '');
  const [token, setToken] = useState('');
  const [remember, setRemember] = useState(false);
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
                {db.stats.works} 组作品 · {db.stats.images} 张图片 · {db.stats.grids} 份覆盖网格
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
                允许本机 Agent 只读查询图库、观测、备注和计划
              </label>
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
                由 Agent 通过 stdio 启动，退出桌面程序后仍可使用。工具不会提供机位或令牌。返回内容可能进入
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
                library_stats · search_works · get_work · list_observations · list_plans · get_thumbnail
              </code>
            </>
          )}
          {mode === 'sync' && (
            <>
              <h2>
                <Cloud /> 自托管 AstroLab Sync
              </h2>
              <p>
                仅点击下方按钮才连接服务。将双向传输全部入库
                PNG、观测与解算数据、收藏、备注和补拍计划。机位、界面设置和密钥留在本机。请勿填写 GPT Image
                Studio 服务地址。
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    const r = await invoke<{ uploaded: number; downloaded: number; conflicts: number }>(
                      'sync_now',
                      { url, device, token, remember },
                    );
                    setToken('');
                    return (
                      '上传 ' + r.uploaded + ' 张 · 下载 ' + r.downloaded + ' 张 · ' + r.conflicts + ' 项冲突'
                    );
                  });
                }}
              >
                <label>
                  服务地址
                  <input
                    type="url"
                    required
                    placeholder="https://sync.example.com/astrolab"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                  />
                </label>
                <label>
                  设备 ID
                  <input
                    required
                    placeholder="设备令牌对应的唯一名称"
                    value={device}
                    onChange={(e) => setDevice(e.target.value)}
                  />
                </label>
                <label>
                  设备令牌
                  <input
                    type="password"
                    autoComplete="off"
                    placeholder="留空时尝试读取系统凭据"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                  />
                </label>
                <label>
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />{' '}
                  同步成功后记入 Windows 凭据管理器
                </label>
                <div className="bar">
                  <button disabled={busy || !url || !device} className="button primary">
                    <RefreshCw />
                    {busy ? '同步中…' : '立即同步'}
                  </button>
                  <small>
                    {db.sync.pending} 条待同步 · {db.sync.conflicts.length} 项冲突
                  </small>
                </div>
              </form>
              {db.sync.last && <p>上次同步 {new Date(db.sync.last.time).toLocaleString()}</p>}
              {db.sync.conflicts.map((k) => (
                <button
                  key={k}
                  className="button secondary"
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
                          disabled={busy}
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

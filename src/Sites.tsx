import { tr } from './i18n';
import { createElement, useRef, useState } from 'react';
import { MapPin, Pencil, Plus, Star, Trash2, Upload } from 'lucide-react';
import { persist, sites, type Observation, type Site, type SkyWindow } from './data';
import { Editor, fields, type Props } from './Editor';
import { CaptureStats } from './CaptureStats';

const kinds = { open: '开阔地', horizon: '地平线剖面', polygon: '局部天窗多边形' };
type Draft = Pick<SkyWindow, 'id' | 'kind' | 'name'> & { altitude: string; text: string };
function parse(w: Draft): SkyWindow {
  const { id, kind } = w;
  const name = w.name.trim();
  if (!name || /[\x00-\x1f\x7f]/.test(name)) throw Error(tr('请填写有效的窗口名称'));
  if (kind === 'open') {
    const min = Number(w.altitude);
    if (!(min >= 0 && min <= 89)) throw Error(tr('最低高度应为 0 至 89°'));
    return w.altitude ? { id, name, kind, minAltitude: min } : { id, name, kind };
  }
  const polygon = kind === 'polygon';
  const points: [number, number][] = [];
  const azimuths = new Map<number, number>();
  w.text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.split(/#|;|\/\//)[0].trim();
    if (!line || (!points.length && /^(az(imuth)?|方位角?)[,\s，]/i.test(line))) return;
    const pair = line.split(/\s*[,，]\s*|\s+/);
    const [az, alt] = pair.map(Number);
    const lineNumber = i + 1;
    if (pair.length !== 2 || pair.some(v => !v || !Number.isFinite(Number(v)))) throw Error(tr('第 {0} 行需要两个数值', lineNumber));
    if (az < (polygon ? -180 : 0) || az > 360 || alt < 0 || alt > (polygon ? 90 : 89))
      throw Error(tr('第 {0} 行的方位或高度超出范围', lineNumber));
    if (!polygon) {
      if (azimuths.has(az)) throw Error(tr('第 {0} 行方位重复', lineNumber));
      azimuths.set(az, alt);
      if (azimuths.has(0) && azimuths.has(360) && azimuths.get(0) !== azimuths.get(360))
        throw Error(tr('0° 与 360° 的高度应相同'));
    }
    points.push([az, alt]);
  });
  if (polygon ? points.length < 3 || points.length > 128 : points.length < 2 || points.length > 360)
    throw Error(polygon ? tr('请提供 3 至 128 个顶点') : tr('请提供 2 至 360 个采样点'));
  return { id, kind, name, points };
}

function Windows({ windows, set }: { windows: Draft[]; set: (ws: Draft[]) => void }) {
  const [selected, select] = useState(windows[0]?.id);
  const w = windows.find(v => v.id === selected) ?? windows[0];
  const [fileError, setFileError] = useState('');
  function patch(update: Partial<Draft>) {
    setFileError('');
    set(windows.map(v => v.id === w.id ? { ...v, ...update } : v));
  }
  function add() {
    const id = crypto.randomUUID();
    set([...windows, { id, name: tr('窗口 ') + (windows.length + 1), kind: 'open', text: '', altitude: '' }]);
    select(id);
  }
  const polygon = w?.kind === 'polygon';
  let error = '', count = 0;
  if (w) {
    try { count = parse(w).points?.length ?? 0; } catch (e) { error = (e as Error).message; }
  }
  return <div className="window-editor">
    <div className="bar"><h2>{tr('观测窗口')}</h2><small>{windows.length} / 16</small>
      <button type="button" className="button secondary small" disabled={windows.length >= 16} onClick={add}><Plus />{tr('添加窗口')}</button>
    </div>
    {!w ? <p>{tr('未配置时，星图使用本站最低高度生成开阔地窗口。')}</p> : <>
      <div className="window-tabs">
        {windows.map(v => <button type="button" key={v.id} aria-pressed={w.id === v.id}
          onClick={() => { select(v.id); setFileError(''); }}>{v.name || tr('未命名')}</button>)}
      </div>
      <div className="bar">
        <label className="device-choice">{tr('窗口名称')}<input maxLength={100} required value={w.name} onChange={e => patch({ name: e.target.value })} /></label>
        <button type="button" className="icon-button" title={tr('删除窗口')} onClick={() => set(windows.filter(v => v !== w))}><Trash2 /></button>
      </div>
      <label>{tr('窗口类型')}<select value={w.kind} onChange={e => patch({ kind: e.target.value as Draft['kind'] })}>
        {Object.entries(kinds).map(([key, text]) => <option key={key} value={key}>{tr(text)}</option>)}
      </select></label>
      {w.kind === 'open' ?
        <label>{tr('最低高度（°）')}<input type="number" step="any" min="0" max="89" value={w.altitude} placeholder={tr('沿用本站最低高度')}
          onChange={e => patch({ altitude: e.target.value })} /></label> :
        <>
          <label>{tr('方位角与高度角（°）')}
            <small>{polygon ? tr('方位 −180 至 360，高度 0 至 90。按边界顺序输入，自动闭合。') :
              tr('方位 0 至 360，高度 0 至 89。正北为 0°，向东递增。')}</small>
            <textarea spellCheck={false} value={w.text} onChange={e => patch({ text: e.target.value })}
              placeholder={tr('每行一组方位与高度，以空格或逗号分隔')} />
          </label>
          <div className="bar">
            <label className="button secondary small"><Upload />{tr('导入 .hrz / CSV')}
              <input type="file" hidden accept=".hrz,.txt,.csv" onChange={async e => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                try {
                  if (file.size > 256 * 1024) throw Error(tr('文件超过 256 KiB'));
                  patch({ text: await file.text() });
                } catch (err) { setFileError(String(err)); }
              }} />
            </label>
            <button type="button" className="button ghost small" onClick={() =>
              patch({ text: polygon ? '-20 52\n-10 50\n15 54\n22 65\n0 70\n-20 65' : '0 18\n90 24\n165 36\n270 12' })}>{tr('填入示例')}</button>
          </div>
        </>}
      {fileError || error ? <small role="alert">{fileError || error}</small> :
        <small className="valid">{count ? tr('{0} 个点', count) + ' · ' + (polygon ? tr('自动闭合') : tr('360° 循环插值')) : tr('使用最低高度圈')}</small>}
    </>}
  </div>;
}

export function SiteEditor({ db, refresh, site, close, onCreated }: Props & {
  site?: Site; close: () => void; onCreated?: (id: string) => void;
}) {
  const [active, setActive] = useState(site?.active ?? true);
  const coords = useRef<HTMLElement & { value: Pick<Site, 'lat' | 'lon'> }>(null);
  const [windows, setWindows] = useState<Draft[]>(() => (site?.windows ?? []).map(w => ({
    ...w, altitude: String(w.minAltitude ?? ''), text: w.points?.map(p => p.join(' ')).join('\n') ?? '',
  })));
  const numeric = (key: keyof Site, title: string, min: number, max: number, fallback?: number, required = true) =>
    <label>{title}<input name={key} type="number" step={key === 'bortle' ? 1 : 'any'} min={min} max={max}
      required={required} defaultValue={site?.[key] as number | undefined ?? fallback} /></label>;
  return <Editor title={site ? tr('编辑拍摄地点') : tr('添加拍摄地点')} close={close} save={async form => {
    const id = site?.id ?? crypto.randomUUID();
    const values = fields(form, ['name', 'kind', 'timeZone', 'description'], ['elevationM', 'bortle', 'minAltitude', 'twilight', 'efficiency']);
    if (!values.name) throw Error(tr('请填写地点名称'));
    const definitions = windows.map((w, i) => {
      try { return parse(w); } catch (err) { throw Error(tr('窗口 ') + (i + 1) + ' · ' + (err as Error).message); }
    });
    await persist('sites/' + id, { expected: site ?? null,
      changes: { ...values, ...coords.current!.value, active, private: form.has('private'), windows: definitions },
      makeDefault: active && form.has('default') });
    await refresh();
    if (!site) onCreated?.(id);
  }}>
    <div className="site-fields">
      <label>{tr('地点名称')}<input name="name" required maxLength={100} defaultValue={site?.name} placeholder={tr('例如 北侧露台')} /></label>
      <label>{tr('类型')}<input name="kind" maxLength={100} defaultValue={site?.kind} placeholder={tr('阳台、固定台、远程台…')} /></label>
      {createElement('site-coordinates', { ref: coords, class: 'wide', lat: site?.lat, lon: site?.lon })}
      {numeric('elevationM', tr('海拔（m）'), -500, 9000, undefined, false)}
      {numeric('bortle', tr('Bortle 等级'), 1, 9, undefined, false)}
      <label>{tr('时区')}<input name="timeZone" maxLength={100} defaultValue={site?.timeZone} placeholder="Asia/Shanghai" /></label>
      {numeric('minAltitude', tr('最低高度（°）'), 0, 89, 30)}
      {numeric('twilight', tr('太阳高度上限（°）'), -24, 0, -18)}
      {numeric('efficiency', tr('有效帧率（%）'), 1, 100, 70)}
      <label className="wide">{tr('地点说明')}<textarea name="description" maxLength={3000} defaultValue={site?.description} placeholder={tr('记录遮挡、架设条件等')} /></label>
      <div className="bar wide">
        <label className="check"><input type="checkbox" name="private" defaultChecked={site?.private ?? true} />{tr('私密')}</label>
        <label className="check"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} />{tr('启用')}</label>
        {active && <label className="check"><input type="checkbox" name="default" defaultChecked={site ? site.id === db.prefs.defaultSite : !sites(db).some(s => s.active)} />{tr('本机默认地点')}</label>}
      </div>
      <small className="wide">{tr('私密地点仍完整同步到自托管服务。MCP 隐藏坐标与窗口点集，打包时跳过私密地点。名称和说明请勿填写地址。')}</small>
    </div>
    <Windows windows={windows} set={setWindows} />
  </Editor>;
}

export function Sites({ db, refresh, rows, report, viewLog }: Props & {
  rows: Observation[]; report: (error: unknown) => void; viewLog: (site: string) => void;
}) {
  const [edit, setEdit] = useState<{ site?: Site }>();
  const list = sites(db);
  return <>
    <div className="page-header">
      <div className="bar"><h1>{tr('拍摄地点')}</h1><small>{list.filter(s => s.active).length} {tr('处启用')}</small></div>
      <button className="button primary" onClick={() => setEdit({})}><Plus />{tr('添加地点')}</button>
    </div>
    <div className="scroll"><div className="equipment-list">
      {list.map(s => {
        const records = rows.filter(r => r.site?.id === s.id);
        const isDefault = s.active && db.prefs.defaultSite === s.id;
        return <article key={s.id} className="equipment-card">
          <header><span className="equipment-icon"><MapPin /></span>
            <div><h2>{s.name} {isDefault && <small>{tr('默认')}</small>}{s.private && <small>{tr('私密')}</small>}{!s.active && <small>{tr('已停用')}</small>}</h2>
              <p>{[s.kind, s.bortle && 'Bortle ' + s.bortle, s.lat.toFixed(2) + '°, ' + s.lon.toFixed(2) + '°',
                s.windows?.length ? tr('{0} 个窗口', s.windows.length) : tr('默认开阔地')].filter(Boolean).join(' · ')}</p>
            </div>
            <button className="button secondary small" onClick={() => setEdit({ site: s })}><Pencil />{tr('编辑')}</button>
          </header>
          {s.description && <p className="equipment-note">{s.description}</p>}
          <div className="window-tabs">{s.windows?.map(w => <small key={w.id}>{w.name} · {tr(kinds[w.kind])}</small>)}</div>
          <CaptureStats records={records} />
          <footer>
            <button className="button ghost small" disabled={!records.length} onClick={() => viewLog(s.id)}>{tr('查看观测日志')}</button>
            {s.active && !isDefault && <button className="button ghost small" onClick={() =>
              persist('defaultSite', s.id).then(refresh).catch(report)}><Star />{tr('设为默认')}</button>}
          </footer>
        </article>;
      })}
    </div>
    {!list.length && <p className="empty">{tr('添加拍摄地点，在星图预演可拍窗口，或为观测日志关联地点。')}</p>}</div>
    {edit && <SiteEditor db={db} refresh={refresh} site={edit.site} close={() => setEdit(undefined)} />}
  </>;
}

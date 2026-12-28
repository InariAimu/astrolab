import { tr } from './i18n';
import { useState } from 'react';
import { Pencil, Plus, Star, Telescope } from 'lucide-react';
import { devices, sites, displayTag, label, persist, time, mountModes, mountName, videoTime, type MountMode, type Device, type Observation } from './data';
import { Editor, fields, type Props } from './Editor';
import { CaptureStats } from './CaptureStats';
import { SiteEditor } from './Sites';

function specs(d: Device) {
  return [d.manufacturer, d.kind === '智能望远镜' ? tr('智能望远镜') : d.kind, d.apertureMm && tr('口径 ') + d.apertureMm + ' mm',
    d.focalLengthMm && tr('焦距 ') + d.focalLengthMm + ' mm', d.sensor, ...d.supportedMountModes?.map(mountName) ?? []].filter(Boolean).join(' · ');
}

function DeviceEditor({ db, refresh, device, close, onCreated }: Props & {
  device?: Device; close: () => void; onCreated?: (id: string) => void;
}) {
  const [active, setActive] = useState(device?.active ?? true);
  const isDefault = device && device.id === db.prefs.defaultDevice && device.active;
  return (
    <Editor title={device ? tr('编辑拍摄设备') : tr('添加拍摄设备')} close={close} save={async (form) => {
      const id = device?.id ?? crypto.randomUUID();
      const values = fields(form, ['name', 'manufacturer', 'kind', 'sensor', 'description'], ['apertureMm', 'focalLengthMm']);
      if (!values.name) throw Error(tr('请填写设备名称'));
      const modes = form.getAll('supportedMountModes');
      await persist('devices/' + id, {
        expected: device ?? null, changes: { ...values, active, supportedMountModes: modes.length ? modes : null }, makeDefault: active && form.has('default'),
      });
      await refresh();
      if (!device) onCreated?.(id);
    }}>
      <label className="wide">{tr('设备名称')}<input required maxLength={100} name="name" defaultValue={device?.name} placeholder={tr('例如 Seestar S50')} /></label>
      <label>{tr('制造商')}<input maxLength={100} name="manufacturer" defaultValue={device?.manufacturer} /></label>
      <label>{tr('设备类型')}<input maxLength={100} name="kind" defaultValue={device?.kind} placeholder={tr('智能望远镜、相机等')} /></label>
      <label>{tr('口径（mm）')}<input type="number" min="0.01" max="1000000" step="any" name="apertureMm" defaultValue={device?.apertureMm} /></label>
      <label>{tr('焦距（mm）')}<input type="number" min="0.01" max="1000000" step="any" name="focalLengthMm" defaultValue={device?.focalLengthMm} /></label>
      <label className="wide">{tr('传感器')}<input maxLength={100} name="sensor" defaultValue={device?.sensor} /></label>
      <div className="bar wide">
        <small>{tr('支持的架台模式')}</small>
        {(Object.keys(mountModes) as MountMode[]).map(mode =>
          <label className="check" key={mode}><input type="checkbox" name="supportedMountModes" value={mode}
            defaultChecked={device?.supportedMountModes?.includes(mode)} />{mountName(mode)}</label>)}
      </div>
      <label className="wide">{tr('设备说明')}<textarea maxLength={3000} name="description" defaultValue={device?.description} placeholder={tr('记录配件、改装、使用经验等')} /></label>
      {device && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />{tr('启用设备')}</label>}
      {active && <label className="check"><input type="checkbox" name="default" disabled={!!isDefault}
        defaultChecked={isDefault || !devices(db).some((d) => d.active)} />{tr('本机默认设备')}</label>}
      {!active && <small>{tr('停用后保留已有拍摄记录')}</small>}
    </Editor>
  );
}

export function Equipment({ db, refresh, rows, report, viewLog }: Props & {
  rows: Observation[]; report: (error: unknown) => void; viewLog: (device: string) => void;
}) {
  const [edit, setEdit] = useState<{ device?: Device }>();
  const list = devices(db);
  return <>
    <div className="page-header">
      <div className="bar"><h1>{tr('拍摄设备')}</h1><small>{list.filter((d) => d.active).length} {tr('台启用')}</small></div>
      <button className="button primary" onClick={() => setEdit({})}><Plus />{tr('添加设备')}</button>
    </div>
    <div className="scroll">
      <div className="equipment-list">
        {list.map((d) => {
          const records = rows.filter((r) => r.device?.id === d.id);
          const isDefault = d.active && db.prefs.defaultDevice === d.id;
          return (
            <article key={d.id} className="equipment-card">
              <header>
                <span className="equipment-icon"><Telescope /></span>
                <div><h2>{d.name} {isDefault && <small>{tr('默认')}</small>}{!d.active && <small>{tr('已停用')}</small>}</h2>
                  {specs(d) && <p>{specs(d)}</p>}</div>
                <button className="button secondary small" onClick={() => setEdit({ device: d })}><Pencil />{tr('编辑')}</button>
              </header>
              {d.description && <p className="equipment-note">{d.description}</p>}
              <CaptureStats records={records} />
              <footer>
                <button className="button ghost small" disabled={!records.length} onClick={() => viewLog(d.id)}>{tr('查看观测日志')}</button>
                {d.active && !isDefault && <button className="button ghost small" onClick={() =>
                  persist('defaultDevice', d.id).then(refresh).catch(report)}><Star />{tr('设为默认')}</button>}
              </footer>
            </article>
          );
        })}
      </div>
      {!list.length && <p className="empty">{tr('还没有拍摄设备。添加设备后，可在观测日志中关联拍摄时段。')}</p>}
    </div>
    {edit && <DeviceEditor db={db} refresh={refresh} device={edit.device} close={() => setEdit(undefined)} />}
  </>;
}

export function CaptureEditor({ db, refresh, row, close }: Props & { row: Observation; close: () => void }) {
  const { t, w, capture, video, start, end } = row;
  const places = sites(db);
  const [addSite, setAddSite] = useState(false);
  const [siteId, setSiteId] = useState(capture ? capture.siteId ?? '' :
    places.find(s => s.active && s.id === db.prefs.defaultSite)?.id ?? '');
  const [add, setAdd] = useState(false);
  const list = devices(db);
  const suggested = list.find((d) => d.active && d.id === db.prefs.defaultDevice);
  const [id, setId] = useState(capture ? capture.deviceId ?? '' : suggested?.id ?? '');
  const selected = list.find((d) => d.id === id);
  return <>
    <Editor title={tr('拍摄参数')} close={close} save={async (form) => {
      const changes = fields(form, ['deviceId', 'siteId', 'note', 'mountMode'], ['ambientC', 'sensorC', 'humidity', 'gain']);
      // Changing only the mount must preserve any whitespace in an existing note.
      if (capture?.note != null && form.get('note') === capture.note.replace(/\r\n?/g, '\n')) delete changes.note;
      await persist('captures/' + row.id, { expected: capture ?? null, changes });
      await refresh();
    }}>
      <div className="capture-context wide">
        <strong>{label(displayTag(db, row.target))} · {w.name}</strong>
        <p>{start ? start.replace('T', ' ') : tr('日期未记录')}
          {end && ' – ' + (end.slice(0,10) === start.slice(0,10) ? end.slice(11) : end.replace('T',' '))}　{start.length > 10 && tr('北京时间')}</p>
        {t ? <p>{t[4]}　{tr('{0} 帧', t[2])} × {w.seconds} {tr('s　有效曝光')} {time(t[5])}</p>
          : <p>{video.recordingId} · {tr('录像 {0}', videoTime(video.durationSeconds))} · {tr('同一录像的图版共享拍摄参数')}</p>}
      </div>
      <div className="wide">
        <div className="bar">
          <label className="device-choice">{tr('拍摄设备')}
            <select name="deviceId" value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">{tr('未指定')}</option>
              {list.filter((d) => d.active || d.id === capture?.deviceId).map((d) => (
                <option key={d.id} value={d.id}>{d.name}{!d.active ? tr('（已停用）') : d.id === db.prefs.defaultDevice ? tr('（默认）') : ''}</option>
              ))}
            </select>
          </label>
          <button type="button" className="button secondary" onClick={() => setAdd(true)}><Plus />{tr('新建设备')}</button>
        </div>
        {selected && specs(selected) && <p>{specs(selected)}</p>}
        {selected?.description && <p className="equipment-note">{selected.description}</p>}
      </div>
      <label className="wide">{tr('架台模式')}
        <select name="mountMode" defaultValue={capture?.mountMode ?? ''}>
          <option value="">{tr('未记录')}</option>
          <option value="altaz">{mountName('altaz')}</option>
          <option value="equatorial">{mountName('equatorial')}</option>
        </select>
      </label>
      <div className="bar wide">
        <label className="device-choice">{tr('地点')}
          <select name="siteId" value={siteId} onChange={e => setSiteId(e.target.value)}>
            <option value="">{tr('未指定')}</option>
            {places.filter(s => s.active || s.id === capture?.siteId).map(s => (
              <option key={s.id} value={s.id}>{s.name}{!s.active ? tr('（已停用）') : s.id === db.prefs.defaultSite ? tr('（默认）') : ''}</option>
            ))}
          </select>
        </label>
        <button type="button" className="button secondary" onClick={() => setAddSite(true)}><Plus />{tr('新建地点')}</button>
      </div>
      <label>{tr('环境温度（°C）')}<input name="ambientC" type="number" min="-273.15" max="1000" step="any" placeholder={tr('未记录')} defaultValue={capture?.ambientC} /></label>
      <label>{tr('传感器温度（°C）')}<input name="sensorC" type="number" min="-273.15" max="1000" step="any" placeholder={tr('未记录')} defaultValue={capture?.sensorC} /></label>
      <label>{tr('相对湿度（%）')}<input name="humidity" type="number" min="0" max="100" step="any" placeholder={tr('未记录')} defaultValue={capture?.humidity} /></label>
      <label>{tr('增益（Gain）')}<input name="gain" type="number" min="0" max="1000000" step="any" placeholder={tr('未记录')} defaultValue={capture?.gain} /></label>
      <label className="wide">{tr('拍摄备注')}<textarea name="note" maxLength={3000} defaultValue={capture?.note} placeholder={tr('记录当晚天气、遮挡和设备状态等')} /></label>
    </Editor>
    {addSite && <SiteEditor db={db} refresh={refresh} close={() => setAddSite(false)} onCreated={setSiteId} />}
    {add && <DeviceEditor db={db} refresh={refresh} close={() => setAdd(false)} onCreated={setId} />}
  </>;
}

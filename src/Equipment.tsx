import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pencil, Plus, Star, Telescope, X } from 'lucide-react';
import { devices, label, persist, sum, time, type Device, type Library, type Observation } from './data';

type Props = { db: Library; refresh: () => Promise<void> };
type ModalProps = { title: string; children: ReactNode; close: () => void; save: (data: FormData) => Promise<void> };

function Editor({ title, children, close, save }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog className="equipment-editor" ref={dialog} aria-label={title}
      onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const data = new FormData(e.currentTarget);
        setBusy(true);
        try {
          await save(data);
          close();
        } catch (err) {
          setError(String(err));
          setBusy(false);
        }
      }}>
        <header><h2>{title}</h2><button type="button" className="icon-button" aria-label="关闭" disabled={busy} onClick={close}><X /></button></header>
        <div className="equipment-fields">{children}</div>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" className="button ghost" disabled={busy} onClick={close}>取消</button>
          <button className="button primary" type="submit" disabled={busy}>{busy ? '保存中…' : '保存'}</button>
        </footer>
      </form>
    </dialog>
  );
}

function fields(data: FormData, names: string[], numbers: string[]) {
  const result: Record<string, number | string | null> = {};
  for (const name of [...names, ...numbers]) {
    const value = String(data.get(name) ?? '').trim();
    result[name] = !value ? null : numbers.includes(name) ? Number(value) : value;
  }
  return result;
}

function specs(d: Device) {
  return [d.manufacturer, d.kind, d.apertureMm && '口径 ' + d.apertureMm + ' mm',
    d.focalLengthMm && '焦距 ' + d.focalLengthMm + ' mm', d.sensor].filter(Boolean).join(' · ');
}

function DeviceEditor({ db, refresh, device, close, onCreated }: Props & {
  device?: Device; close: () => void; onCreated?: (id: string) => void;
}) {
  const [active, setActive] = useState(device?.active ?? true);
  const isDefault = device && device.id === db.prefs.defaultDevice && device.active;
  return (
    <Editor title={device ? '编辑拍摄设备' : '添加拍摄设备'} close={close} save={async (form) => {
      const id = device?.id ?? crypto.randomUUID();
      const values = fields(form, ['name', 'manufacturer', 'kind', 'sensor', 'description'], ['apertureMm', 'focalLengthMm']);
      if (!values.name) throw Error('请填写设备名称');
      await persist('devices/' + id, {
        expected: device ?? null, changes: { ...values, active }, makeDefault: active && form.has('default'),
      });
      await refresh();
      if (!device) onCreated?.(id);
    }}>
      <label className="wide">设备名称<input required maxLength={100} name="name" defaultValue={device?.name} placeholder="例如 Seestar S50" /></label>
      <label>制造商<input maxLength={100} name="manufacturer" defaultValue={device?.manufacturer} /></label>
      <label>设备类型<input maxLength={100} name="kind" defaultValue={device?.kind} placeholder="智能望远镜、相机等" /></label>
      <label>口径（mm）<input type="number" min="0.01" max="1000000" step="any" name="apertureMm" defaultValue={device?.apertureMm} /></label>
      <label>焦距（mm）<input type="number" min="0.01" max="1000000" step="any" name="focalLengthMm" defaultValue={device?.focalLengthMm} /></label>
      <label className="wide">传感器<input maxLength={100} name="sensor" defaultValue={device?.sensor} /></label>
      <label className="wide">设备说明<textarea maxLength={3000} name="description" defaultValue={device?.description} placeholder="记录配件、改装、使用经验等" /></label>
      {device && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />启用设备</label>}
      {active && <label className="check"><input type="checkbox" name="default" disabled={!!isDefault}
        defaultChecked={isDefault || !devices(db).some((d) => d.active)} />本机默认设备</label>}
      {!active && <small>停用后保留已有拍摄记录</small>}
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
      <div className="bar"><h1>拍摄设备</h1><small>{list.filter((d) => d.active).length} 台启用</small></div>
      <button className="button primary" onClick={() => setEdit({})}><Plus />添加设备</button>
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
                <div><h2>{d.name} {isDefault && <small>默认</small>}{!d.active && <small>已停用</small>}</h2>
                  {specs(d) && <p>{specs(d)}</p>}</div>
                <button className="button secondary small" onClick={() => setEdit({ device: d })}><Pencil />编辑</button>
              </header>
              {d.description && <p className="equipment-note">{d.description}</p>}
              <div className="equipment-stats">
                <div><small>作品组</small><strong>{new Set(records.map(({ w }) => w.id)).size}</strong></div>
                <div><small>观测时段</small><strong>{records.length}</strong></div>
                <div><small>入选帧数</small><strong>{records.reduce((n, { t }) => n + t[2], 0).toLocaleString()}</strong></div>
                <div><small>有效曝光</small><strong>{time(sum(records.map(({ t }) => t)))}</strong></div>
              </div>
              <footer>
                <button className="button ghost small" disabled={!records.length} onClick={() => viewLog(d.id)}>查看观测日志</button>
                {d.active && !isDefault && <button className="button ghost small" onClick={() =>
                  persist('defaultDevice', d.id).then(refresh).catch(report)}><Star />设为默认</button>}
              </footer>
            </article>
          );
        })}
      </div>
      {!list.length && <p className="empty">还没有拍摄设备。添加设备后，可在观测日志中关联拍摄时段。</p>}
    </div>
    {edit && <DeviceEditor db={db} refresh={refresh} device={edit.device} close={() => setEdit(undefined)} />}
  </>;
}

export function CaptureEditor({ db, refresh, row, close }: Props & { row: Observation; close: () => void }) {
  const { t, w, capture } = row;
  const [add, setAdd] = useState(false);
  const list = devices(db);
  const suggested = list.find((d) => d.active && d.id === db.prefs.defaultDevice);
  const [id, setId] = useState(capture ? capture.deviceId ?? '' : suggested?.id ?? '');
  const selected = list.find((d) => d.id === id);
  return <>
    <Editor title="拍摄参数" close={close} save={async (form) => {
      const changes = fields(form, ['deviceId', 'note'], ['ambientC', 'sensorC', 'humidity', 'gain']);
      await persist('captures/' + row.id, { expected: capture ?? null, changes });
      await refresh();
    }}>
      <div className="capture-context wide">
        <strong>{label(t[6])} · {w.name}</strong>
        <p>{t[0].replace('T', ' ')} – {t[1].slice(0,10) === t[0].slice(0,10) ? t[1].slice(11) : t[1].replace('T',' ')}　北京时间</p>
        <p>{t[4]}　{t[2]} 帧 × {w.seconds} s　有效曝光 {time(t[5])}</p>
      </div>
      <div className="wide">
        <div className="bar">
          <label className="device-choice">拍摄设备
            <select name="deviceId" value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">未指定</option>
              {list.filter((d) => d.active || d.id === capture?.deviceId).map((d) => (
                <option key={d.id} value={d.id}>{d.name}{!d.active ? '（已停用）' : d.id === db.prefs.defaultDevice ? '（默认）' : ''}</option>
              ))}
            </select>
          </label>
          <button type="button" className="button secondary" onClick={() => setAdd(true)}><Plus />新建设备</button>
        </div>
        {selected && specs(selected) && <p>{specs(selected)}</p>}
        {selected?.description && <p className="equipment-note">{selected.description}</p>}
      </div>
      <label>环境温度（°C）<input name="ambientC" type="number" min="-273.15" max="1000" step="any" placeholder="未记录" defaultValue={capture?.ambientC} /></label>
      <label>传感器温度（°C）<input name="sensorC" type="number" min="-273.15" max="1000" step="any" placeholder="未记录" defaultValue={capture?.sensorC} /></label>
      <label>相对湿度（%）<input name="humidity" type="number" min="0" max="100" step="any" placeholder="未记录" defaultValue={capture?.humidity} /></label>
      <label>增益（Gain）<input name="gain" type="number" min="0" max="1000000" step="any" placeholder="未记录" defaultValue={capture?.gain} /></label>
      <label className="wide">拍摄备注<textarea name="note" maxLength={3000} defaultValue={capture?.note} placeholder="记录当晚天气、遮挡和设备状态等" /></label>
    </Editor>
    {add && <DeviceEditor db={db} refresh={refresh} close={() => setAdd(false)} onCreated={setId} />}
  </>;
}

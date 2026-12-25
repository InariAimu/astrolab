import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock, CircleCheck, CircleMinus, Clock3, Crosshair, Download, MapPin, Moon, MoonStar,
  Orbit, Scan, Timer, Trash2, X,
} from 'lucide-react';
import { planTitle, type PlanItem } from '../data';
import { duration, errorText, tr } from '../i18n';
import type { AtlasPreview, AtlasProps, PlanOrigin } from './app';
import {
  availability, dateString, day, dir, exportPlans, forecast, hm, hms, minuteText, peakText, rangeText, stamp, type Slot,
} from './forecast';
import './plan-preview.css';

type Props = {
  preview: AtlasPreview;
  queue: PlanItem[];
  edit: AtlasProps['editPlan'];
  close(): void;
  manage(origin: PlanOrigin): void;
};

const states = { enough: CircleCheck, partial: Clock3, unavailable: CircleMinus };
const ticks = [0, 1, 2, 3, 4];

export function PlanPreview({ preview, queue, edit, close, manage }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { dialog.current!.showModal(); }, []);
  const { model, site, windowDef, boundary, focusPlan } = preview;
  const start = new Date(model.start);
  const today = dateString(start) === dateString(new Date());
  const { night } = model;
  const rows = useMemo(() => queue.filter(item => !item.completed).map(item => ({
    item, result: forecast(model, site, boundary, dir(item.ra, item.dec)),
  })), [queue, model, site, boundary]);

  // Preview each valid keystroke, but only persist a finished edit.
  const [draft, setDraft] = useState<{ key: string; value: string; goal?: number }>();
  const goalFor = (item: PlanItem) => draft?.key === item.key ? draft.goal ?? item.goal : item.goal;
  async function commit(item: PlanItem) {
    const goal = goalFor(item);
    if (goal !== item.goal) await edit({ key: item.key, goal });
    setDraft(current => current === draft ? undefined : current);
  }
  function position(span: Pick<Slot, 'start' | 'end'>) {
    return { left: (span.start - model.start) / day * 100 + '%', width: (span.end - span.start) / day * 100 + '%' };
  }
  function download() {
    exportPlans(rows.map(({ item, result }) => ({
      ...item, goal: goalFor(item), title: planTitle(item), slots: result.slots,
    })), site, windowDef, start);
  }
  function openPlans() {
    dialog.current!.close();
    manage({ start, temporary: site.temporary ? {
      ...site, id: '', windows: windowDef.id ? [windowDef] : [], minAltitude: windowDef.minAltitude ?? site.minAltitude,
    } : undefined });
  }
  return <dialog ref={dialog} className="plan-preview" aria-labelledby="preview-title" onClose={close}>
    <header>
      <div className="bar">
        <h2 id="preview-title"><CalendarClock />{tr('拍摄计划 · 时段速览')}</h2>
        {!!rows.length && <div className="timeline-legend">
          <span className="day">{tr('日照')}</span><span className="twilight">{tr('曙暮光')}</span>
          <span className="night">{tr('天文夜')}</span>
        </div>}
        <button className="icon-button" title={tr('关闭（Esc）')} aria-label={tr('关闭')}
          onClick={() => dialog.current!.close()}><X /></button>
      </div>
      <div className="preview-conditions">
        <span title={tr('起始时间 · 本机时区 · 24 小时')}><Clock3 />{stamp(start)} · 24h</span>
        <span title={tr('拍摄地点')}><MapPin />{site.temporary ? tr('临时预演') : site.name || tr('请设置地点')}</span>
        <span title={tr('观测窗口')}><Scan />{windowDef.id ? windowDef.name : tr('开阔地')}</span>
        <span title={tr('天文夜')}><MoonStar />{!night ? tr('无天文夜') : night.end - night.start === day
          ? tr('全天') : rangeText(night)}</span>
        <span title={tr('起始时刻的月面照明比例')}><Moon />{tr('月相 {0}%', Math.round(model.illumination))}</span>
        <span title={tr('有效帧率 {0}%', site.efficiency)}><Timer />{tr('效率 {0}%', site.efficiency)}</span>
      </div>
    </header>
    {rows.length ? <div className="preview-list">
      <div className="preview-grid preview-head">
        <span>{tr('待拍摄')} · {rows.length}</span>
        <div className="preview-scale">
          {ticks.map(i => <span key={i} style={{ left: i * 25 + '%' }}>{hm(new Date(model.start + i * day / 4))}</span>)}
        </div>
        <span>{tr('目标曝光')}</span>
      </div>
      {rows.map(({ item, result }, index) => {
        const title = planTitle(item);
        const goal = goalFor(item);
        const state = availability(goal, result);
        const Icon = states[state];
        const status = state === 'unavailable' ? (today ? tr('今晚不可拍') : tr('不可拍')) : state === 'enough' ? tr('预计可达标')
          : tr('还差 {0} 分钟', Math.ceil((goal - result.seconds) / 60));
        return <article key={item.key} className={'preview-grid preview-row ' + state}>
          <div className="preview-name">
            <strong>{title}</strong>
            <span title={tr('J2000 · 赤经 / 赤纬') + ' ' + hms(item.ra) + ' · ' + hms(item.dec, false)}>
              {hms(item.ra, true, ' ', true)} · {hms(item.dec, false, ' ', true)}
            </span>
            <span title={tr('月距按起始时刻计算')}>
              {result.peak != null && peakText(result.peak) + ' · '}{tr('月距 {0}°', Math.round(result.moonDistance))}
            </span>
          </div>
          <div className="preview-windows">
            <div className="preview-ranges">
              {result.slots.length ? result.slots.map(s => <span key={s.start}>{rangeText(s)}</span>) : tr('24 小时内不可拍')}
            </div>
            <div className="preview-track">
              {model.bands.map(b => <i key={b.start} className={b.kind} style={position(b)} />)}
              {result.slots.map(s => <b key={s.start} style={position(s)}
                title={stamp(new Date(s.start)) + ' – ' + stamp(new Date(s.end)) + ' · ' + peakText(s.peak) + ' · ' + duration(s.seconds)} />)}
            </div>
            <div className="preview-status">
              <span role="status"><Icon />{status}</span>
              {!!result.slots.length && <span title={tr('预计有效曝光 {0}', duration(result.seconds))}>
                {tr('可拍 {0}', minuteText(result.seconds))}
              </span>}
            </div>
          </div>
          <div className="preview-actions">
            <label><input type="number" required min="1" max="6000" step="1" data-goal={index}
              aria-label={tr('目标有效分钟') + ' · ' + title} title={errorText('请输入 1 至 6000 的整数分钟')}
              value={draft?.key === item.key ? draft.value : Math.ceil(item.goal / 60)}
              onChange={e => {
                const input = e.currentTarget;
                setDraft({ key: item.key, value: input.value, goal: input.validity.valid ? input.valueAsNumber * 60 : undefined });
              }}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  const input = e.currentTarget;
                  if (input.validity.valid) input.blur();
                  else {
                    input.setCustomValidity(input.title);
                    input.reportValidity();
                    input.setCustomValidity('');
                  }
                }
                if (e.key === 'Escape' && draft?.key === item.key) { e.preventDefault(); setDraft(undefined); }
              }}
              onBlur={() => void commit(item)} />{tr('分')}</label>
            <button className="button small secondary" data-find={index} title={tr('星图定位') + ' · ' + title}
              onClick={() => { dialog.current!.close(); focusPlan(item); }}><Crosshair />{tr('定位')}</button>
            <button className="icon-button" data-remove={index} title={tr('移出拍摄计划')} aria-label={tr('移除计划 ') + title}
              onClick={() => edit({ key: item.key, remove: true })}><Trash2 /></button>
          </div>
        </article>;
      })}
    </div> : <div className="preview-empty">
      <Orbit /><h3>{tr('暂无待拍目标。')}</h3><p>{tr('在星图中选择天体或取景中心，点击「加入计划」。')}</p>
    </div>}
    <footer className="bar">
      <p>{!!rows.length && tr('各目标按当前地点与时间独立估算，时段可能重叠。')}</p>
      <button className="button secondary" id="csv" disabled={!rows.length} onClick={download}><Download />{tr('导出 CSV')}</button>
      <button className="button primary" id="managePlans" onClick={openPlans}>{tr('在拍摄计划中管理 →')}</button>
    </footer>
  </dialog>;
}

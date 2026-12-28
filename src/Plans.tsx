import { tr } from './i18n';
import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown, ArrowUp, CalendarClock, ChartGantt, Check, ChevronRight, CircleCheck, Crosshair, Download,
  Image, ListPlus, MapPin, Moon, Orbit, Pencil, Plus, RotateCcw, Scan, Sun, Timer, Trash2, X,
} from 'lucide-react';
import {
  isSolar, label, planTitle, queue, sites, suggestions, sum, time, workList,
  type Library, type PlanEdit, type PlanItem, type Site, type Work,
} from './data';
import {
  dateString, day, dir, exportPlans, forecast, hm, hms, loadAstronomy, minute, nightModel,
  availability, minuteText, peakText, rangeText, selectedSite, siteWindows, stamp, tonight, type Astronomy, type Forecast, type Night,
} from './atlas/forecast';
import { geometry } from './atlas/windows.js';
import type { PlanOrigin } from './atlas/app';
import './plans.css';

type Editor = { edit: (change: PlanEdit) => void };

export function PatchSuggestions({ db, work, edit, open }: Editor & { db: Library; work: Work; open: () => void }) {
  const rows = suggestions(db, work);
  if (!rows.length) return null;
  const available = rows.filter(r => !r.existing);
  return <section className="patch-suggestions">
    <div className="bar">
      <h2>{tr('建议补拍')}</h2>
      {available.length > 1 && <button className="button ghost small" onClick={() => edit({ add: available.map(r => r.item) })}>
        <ListPlus />{tr('全部加入')}
      </button>}
    </div>
    {rows.map(({ patch, item, existing }) => <div className="session" key={patch.id}>
      <span>{patch.id} · {patch.name}</span>
      <strong title={tr('建议有效曝光')}>{time(patch.goal)}</strong>
      {existing
        ? <button className="button small ghost enrolled" onClick={open} title={tr('查看拍摄计划')}>
            <Check />{existing.completed ? tr('已完成') : tr('已加入')}
          </button>
        : <button className="button small secondary" onClick={() => edit({ add: [item] })} aria-label={tr('加入拍摄计划 ') + patch.id}>
            <Plus />{tr('加入')}
          </button>}
    </div>)}
    <button className="button ghost small open-plans" onClick={open}>{tr('查看拍摄计划 →')}</button>
  </section>;
}

function Goal({ item, edit }: Editor & { item: PlanItem }) {
  const [editing, setEditing] = useState(false);
  if (!editing) return <button className="goal-value" title={tr('调整目标有效曝光')}
    onClick={() => setEditing(true)}>{tr('目标曝光')} <strong>{time(item.goal)}</strong><Pencil /></button>;
  return <form className="bar goal-edit" onSubmit={e => {
    e.preventDefault();
    const minutes = Number(new FormData(e.currentTarget).get('minutes'));
    edit({ key: item.key, goal: minutes * 60 });
    setEditing(false);
  }} onKeyDown={e => { if (e.key === 'Escape') setEditing(false); }}>
    <input name="minutes" type="number" aria-label={tr('目标有效分钟')} autoFocus required min={1} max={6000} step={1}
      defaultValue={Math.ceil(item.goal / 60)} />{tr('分')}
    <button type="submit" className="icon-button" aria-label={tr('保存目标时长')}><Check /></button>
    <button type="button" className="icon-button" aria-label={tr('取消')} onClick={() => setEditing(false)}><X /></button>
  </form>;
}

const total = (items: PlanItem[]) => time(items.reduce((sum, item) => sum + item.goal, 0));

type Sort = 'manual' | 'earliest' | 'peak';
type Row = { item: PlanItem; result?: Forecast };
type Selection = (siteId: string, windowId: string | null) => void;

function shiftDate(date: Date, days: number) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function tomorrowEvening() {
  const d = shiftDate(new Date(), 1);
  d.setHours(18, 0, 0, 0);
  return d;
}

function Conditions({ active, site, windowId, select, start, change, model, failed }: {
  active: Site[]; site: Site; windowId: string; select: Selection; start: Date;
  change: (value?: Date) => void; model?: Night; failed: boolean;
}) {
  const windows = siteWindows(site);
  const night = model?.night;
  const today = dateString(start) === dateString(new Date());
  const tomorrow = dateString(start) === dateString(tomorrowEvening());
  return <section className="conditions">
    <div className="plan-controls">
      <label><span><MapPin />{tr('拍摄地点')}</span>
        <select value={site.id} title={site.name} onChange={e => {
          const next = active.find(s => s.id === e.target.value)!;
          select(next.id, siteWindows(next)[0].id || null);
        }}>
          {active.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label><span><Scan />{tr('观测窗口')}</span>
        <select value={windowId} title={windows.find(w => w.id === windowId)?.name}
          onChange={e => select(site.id, e.target.value || null)}>
          {windows.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      </label>
      <div className="plan-date">
        <label htmlFor="plan-time"><CalendarClock />{tr('起始时间 · 本机时区 · 24 小时')}</label>
        <div className="bar">
          <input id="plan-time" type="datetime-local" value={stamp(start).replace(' ', 'T')}
            min="0001-01-01T00:00" max="9999-12-30T23:59"
            onChange={e => { if (e.target.value && e.target.validity.valid) change(new Date(e.target.value)); }} />
          <button className="button secondary small" onClick={() => change(shiftDate(start, -1))}>{tr('−1 天')}</button>
          <button className="button secondary small" onClick={() => change(shiftDate(start, 1))}>{tr('+1 天')}</button>
          <div className="seg">
            <button aria-pressed={today} onClick={() => change()}>{tr('今晚')}</button>
            <button aria-pressed={tomorrow} onClick={() => change(tomorrowEvening())}>{tr('明晚')}</button>
          </div>
        </div>
      </div>
    </div>
    <div className="night-summary" role="status">
      {model ? <>
        <span><Moon />{tr('天文夜')} <b>{!night ? tr('无天文夜') : night.end - night.start === day
          ? tr('全天') : rangeText(night)}</b></span>
        <span title={tr('起始时刻的月面照明比例')}>{tr('月相 {0}%', Math.round(model.illumination))}</span>
        <span><Sun />{tr('太阳高度 ≤ {0}°', site.twilight)}</span>
        <span><Timer />{tr('有效帧率 {0}%', site.efficiency)}</span>
      </> : failed ? tr('历表加载失败，请重新打开拍摄计划。') : tr('正在计算可拍时段…')}
    </div>
  </section>;
}

function Timeline({ model, rows, focus, heading }: {
  model: Night; rows: Row[]; focus: (index: number) => void; heading: string;
}) {
  const offset = (t: number) => (t - model.start) / day * 100 + '%';
  const position = (span: { start: number; end: number }) =>
    ({ left: offset(span.start), width: (span.end - span.start) / day * 100 + '%' });
  const ticks: number[] = [];
  for (let t = model.start; t <= model.start + day; t += minute) {
    const d = new Date(t);
    if (!d.getMinutes() && !(d.getHours() % 3)) ticks.push(t);
  }
  return <section className="plan-timeline">
    <div className="bar timeline-top">
      <h2><ChartGantt />{heading}</h2>
      <div className="timeline-legend">
        <span className="day">{tr('日照')}</span><span className="twilight">{tr('曙暮光')}</span>
        <span className="night">{tr('天文夜')}</span>
      </div>
    </div>
    <div className="timeline-grid timeline-axis">
      <span>{tr('待拍目标')}</span>
      <div className="timeline-scale">
        {ticks.map(t => <span key={t} style={{ left: 'clamp(0px, ' + offset(t) + ' - 16px, 100% - 32px)' }}>
          {hm(new Date(t))}
        </span>)}
      </div>
      <span>{tr('可拍时段 · 峰高')}</span>
    </div>
    <div className="timeline-body">
      <div className="timeline-backdrop">
        {model.bands.map(b => <i key={b.start} className={b.kind} style={position(b)} />)}
        {ticks.map(t => <i className="tick" key={t} style={{ left: offset(t) }} />)}
      </div>
      {rows.map(({ item, result }, index) => {
        const f = result!;
        const name = planTitle(item);
        const details = f.slots.map(s => stamp(new Date(s.start)) + ' – ' + stamp(new Date(s.end)) +
          ' · ' + peakText(s.peak) + ' · ' + time(s.seconds)).join('\n');
        return <button key={item.key} className={'timeline-grid timeline-row ' + availability(item.goal, f)}
          title={name + '\n' + (details || tr('24 小时内不可拍'))} onClick={() => focus(index)}>
          <span className="timeline-label">{name}</span>
          <span className="timeline-track">
            {f.slots.map(s => <span key={s.start} style={position(s)}><b>{minuteText(s.seconds)}</b></span>)}
          </span>
          <span className="timeline-times">
            {f.slots.length ? f.slots.map(s => <span key={s.start}>{rangeText(s)} <b>{Math.round(s.peak)}°</b></span>)
              : tr('24 小时内不可拍')}
          </span>
        </button>;
      })}
    </div>
  </section>;
}

function Exposure({ item, result, edit, today }: Editor & Row & { today: boolean }) {
  const remaining = result && Math.max(0, item.goal - result.seconds);
  const status = result && (!result.slots.length ? (today ? tr('今晚不可拍') : tr('不可拍'))
    : remaining ? tr('可拍 {0} · 还差 {1}', minuteText(result.seconds), time(Math.ceil(remaining / 60) * 60))
    : tr('预计可达标'));
  return <div className="plan-exposure">
    <Goal item={item} edit={edit} key={item.goal} />
    {result && <>
      <div className="plan-meter" title={tr('预计有效曝光 {0}', time(result.seconds))}>
        <i style={{ width: Math.min(100, 100 * result.seconds / item.goal) + '%' }} />
      </div>
      <div className="plan-estimate">
        <span>{status}</span>
        {result.slots.length > 0 && !remaining && <b>{minuteText(result.seconds)}</b>}
      </div>
    </>}
  </div>;
}

function Target({ item, db, view }: { item: PlanItem; db: Library; view: (id: string) => void }) {
  const work = !item.custom && db.entities['works/' + item.id] as Work | undefined;
  const kind = item.patch ? tr('补拍') : item.custom ? tr('自选') : tr('目标');
  const name = planTitle(item);
  return <div className="plan-name">
    <div><span className="subtle-badge">{kind}</span><strong title={name}>{name}</strong></div>
    <span className="plan-position" title={tr('J2000 · 赤经 / 赤纬') + ' ' + item.ra + '° / ' + item.dec + '°'}>
      {hms(item.ra, true, ' ')} · {hms(item.dec, false, ' ')}
    </span>
    {work && !isSolar(work) && <button onClick={() => view(work.variants.some(v => v.src === item.src) ? item.src! : work.id)}
      title={tr('查看关联作品') + ' · ' + work.name}>
      <Image />{label(work.id)} · {tr('已拍 {0}', time(sum(work.times)))}
    </button>}
  </div>;
}

function Visibility({ result }: { result?: Forecast }) {
  return <div className="plan-visibility">
    {result?.slots.length ? result.slots.map(s => <strong key={s.start}
      title={stamp(new Date(s.start)) + ' – ' + stamp(new Date(s.end)) + ' · ' + peakText(s.peak)}>
      {rangeText(s)}
    </strong>) : <small>{result ? tr('24 小时内不可拍') : '—'}</small>}
    {result && <span title={tr('月距按起始时刻计算')}>
      {result.peak != null && peakText(result.peak) + ' · '}{tr('月距 {0}°', Math.round(result.moonDistance))}
    </span>}
  </div>;
}

export function Plans({ db, origin, edit, sky, select, manageSites, view }: Editor & {
  db: Library; origin?: PlanOrigin; sky: (item?: PlanItem) => void; select: Selection; manageSites: () => void; view: (id: string) => void;
}) {
  const [chosenStart, setStart] = useState(origin?.start);
  const [temporary, setTemporary] = useState(origin?.temporary);
  const [sort, setSort] = useState<Sort>('manual');
  const [highlight, setHighlight] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [engine, setEngine] = useState<Astronomy>();
  const [failed, setFailed] = useState(false);
  const items = queue(db);
  const active = sites(db).filter(s => s.active);
  // Keep the atlas's temporary coordinates and limits local to this visit.
  if (temporary) active.unshift({ ...temporary, name: tr('临时预演') });
  const site = temporary ? active[0] : selectedSite(active, db.prefs);
  const windows = site ? siteWindows(site) : [];
  const windowDef = windows.find(w => site.id === db.prefs.selectedSiteId && w.id === db.prefs.selectedWindowId) ?? windows[0];
  const hasSite = !!site;
  useEffect(() => {
    if (!hasSite) return;
    let canceled = false;
    void loadAstronomy().then(a => { if (!canceled) setEngine(a); }, () => { if (!canceled) setFailed(true); });
    return () => { canceled = true; };
  }, [hasSite]);

  const start = useMemo(() => chosenStart ?? tonight(engine, site),
    [chosenStart, engine, site?.lat, site?.lon, site?.elevationM]);
  const model = useMemo(() => engine && site && nightModel(engine, site, start),
    [engine, site?.lat, site?.lon, site?.elevationM, start]);
  const pending = useMemo(() => items.filter(q => !q.completed), [items]);
  const rows = useMemo(() => {
    const boundary = site && geometry(windowDef, site.minAltitude);
    return pending.map(item => ({
      item, result: model && forecast(model, site, boundary, dir(item.ra, item.dec)),
    }));
  }, [model, site, windowDef, pending]);
  const ordered = [...rows];
  if (model && sort === 'earliest') ordered.sort((a, b) =>
    (a.result?.slots[0]?.start ?? Infinity) - (b.result?.slots[0]?.start ?? Infinity));
  if (model && sort === 'peak') ordered.sort((a, b) => (b.result?.peak ?? -1) - (a.result?.peak ?? -1));
  const completed = items.filter(q => q.completed);
  const available = workList(db).filter(w => w.patches?.length).flatMap(w =>
    suggestions(db, w).filter(r => !r.existing).map(r => r.item));
  const today = dateString(start) === dateString(new Date());
  const heading = today ? tr('今晚可拍时间轴') : dateString(start) === dateString(tomorrowEvening())
    ? tr('明晚可拍时间轴') : tr('可拍时间轴');
  const sorts = { manual: tr('手动顺序'), earliest: tr('最早可拍'), peak: tr('最高高度') };
  function focus(index: number) {
    setHighlight(ordered[index].item.key);
    const card = document.getElementById('plan-' + index);
    card?.focus({ preventScroll: true });
    card?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  function actions(item: PlanItem, suggested = false, index?: number) {
    return <div className="bar plan-actions">
      {index != null && sort === 'manual' && <>
        <button className="icon-button" title={tr('上移')} aria-label={tr('上移')} disabled={!index}
          onClick={() => edit({ key: item.key, move: -1 })}><ArrowUp /></button>
        <button className="icon-button" title={tr('下移')} aria-label={tr('下移')} disabled={index === pending.length - 1}
          onClick={() => edit({ key: item.key, move: 1 })}><ArrowDown /></button>
      </>}
      <button className="icon-button locate" title={tr('星图定位')} aria-label={tr('星图定位')} onClick={() => sky(item)}><Crosshair /></button>
      {suggested ? <button className="button small secondary" onClick={() => edit({ add: [item] })}><Plus />{tr('加入计划')}</button> : <>
        <button className="button small secondary plan-toggle" onClick={() => edit({ key: item.key, completed: !item.completed })}>
          {item.completed ? <><RotateCcw />{tr('恢复待拍')}</> : <><CircleCheck />{tr('完成')}</>}
        </button>
        <button className="icon-button remove" aria-label={tr('移除计划 ') + planTitle(item)} title={tr('移出拍摄计划')}
          onClick={() => edit({ key: item.key, remove: true })}><Trash2 /></button>
      </>}
    </div>;
  }
  function compactRow(item: PlanItem, suggested = false) {
    return <div className="plan-row compact" key={item.key}>
      <Target item={item} db={db} view={view} />
      <span>{suggested ? tr('建议曝光') : tr('目标曝光')} <strong>{time(item.goal)}</strong></span>
      {actions(item, suggested)}
    </div>;
  }
  return <>
    <div className="page-header plans-header">
      <div className="bar"><h1>{tr('拍摄计划')}</h1><small>{tr('{0} 项待拍 · 目标曝光 {1}', pending.length, total(pending))}</small></div>
      <div className="bar">
        <button className="button secondary" disabled={!model || !pending.length}
          onClick={() => exportPlans(ordered.map(({ item, result }) => ({ ...item, title: planTitle(item), slots: result!.slots })),
            site, windowDef, start)}><Download />{tr('导出 CSV')}</button>
        <button className="button primary" onClick={() => sky()}><Orbit />{tr('从星图添加')}</button>
      </div>
    </div>
    <div className="scroll plans">
      {site ? <Conditions active={active} site={site} windowId={windowDef.id}
        select={(id, windowId) => { setTemporary(undefined); select(id, windowId); }}
        start={start} change={value => setStart(value ?? tonight(engine, site))} model={model} failed={failed} />
        : <div className="plan-empty bar"><MapPin />{tr('添加或启用拍摄地点后，即可预演可拍时段。')}
          <button className="button secondary small" onClick={manageSites}>{tr('前往拍摄地点')}</button></div>}
      {model && !!pending.length && <Timeline model={model} rows={ordered} focus={focus} heading={heading} />}
      <section>
        <div className="bar plan-heading">
          <h2>{tr('待拍摄')}</h2><small>{tr('{0} 项', pending.length)} · {total(pending)}</small>
          {!!pending.length && <div className="seg">
            {(Object.keys(sorts) as Sort[]).map(key => <button key={key} aria-pressed={sort === key}
              disabled={key !== 'manual' && !model} onClick={() => setSort(key)}>{sorts[key]}</button>)}
          </div>}
        </div>
        {!pending.length && <p className="plan-empty">{tr('暂无待拍目标。')}{available.length
          ? tr('从下方加入补拍建议，或在星图中选择天体和自选坐标。') : tr('在星图中选择天体或取景中心，点击「加入计划」。')}</p>}
        {ordered.map(({ item, result }, index) => <article key={item.key} id={'plan-' + index} tabIndex={-1}
          className={'plan-row ' + availability(item.goal, result) + (highlight === item.key ? ' highlighted' : '')}>
          <Target item={item} db={db} view={view} />
          <Visibility result={result} />
          <Exposure item={item} edit={edit} result={result} today={today} />
          {actions(item, false, index)}
        </article>)}
      </section>
      {!!available.length && <section>
        <div className="bar plan-heading">
          <h2>{tr('建议补拍')}</h2><small>{tr('{0} 项', available.length)} · {total(available)}</small>
          <button className="button secondary small" onClick={() => edit({ add: available })}><ListPlus />{tr('全部加入')}</button>
        </div>
        {available.map(item => compactRow(item, true))}
      </section>}
      {!!completed.length && <section>
        <button className="bar completed-summary" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <ChevronRight />{tr('已完成')}<small>{tr('{0} 项', completed.length)} · {total(completed)}</small>
        </button>
        {expanded && completed.map(item => compactRow(item))}
      </section>}
    </div>
  </>;
}

import { useState } from 'react';
import { Check, CircleCheck, Crosshair, ListPlus, Orbit, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import { label, queue, suggestions, time, workList, type Library, type PlanEdit, type PlanItem, type Work } from './data';
import './plans.css';

type Editor = { edit: (change: PlanEdit) => void };

export function PatchSuggestions({ db, work, edit, open }: Editor & { db: Library; work: Work; open: () => void }) {
  const rows = suggestions(db, work);
  if (!rows.length) return null;
  const available = rows.filter(r => !r.existing);
  return <section className="patch-suggestions">
    <div className="bar">
      <h2>建议补拍</h2>
      {available.length > 1 && <button className="button ghost small" onClick={() => edit({ add: available.map(r => r.item) })}>
        <ListPlus />全部加入
      </button>}
    </div>
    {rows.map(({ patch, item, existing }) => <div className="session" key={patch.id}>
      <span>{patch.id} · {patch.name}</span>
      <strong title="建议有效曝光">{time(patch.goal)}</strong>
      {existing
        ? <button className="button small ghost enrolled" onClick={open} title="查看拍摄计划">
            <Check />{existing.completed ? '已完成' : '已加入'}
          </button>
        : <button className="button small secondary" onClick={() => edit({ add: [item] })} aria-label={'加入拍摄计划 ' + patch.id}>
            <Plus />加入
          </button>}
    </div>)}
    <button className="button ghost small open-plans" onClick={open}>查看拍摄计划 →</button>
  </section>;
}

function Goal({ item, edit }: Editor & { item: PlanItem }) {
  const [editing, setEditing] = useState(false);
  if (!editing) return <button className="button small secondary" title="调整目标有效曝光"
    onClick={() => setEditing(true)}>{time(item.goal)}<Pencil /></button>;
  return <form className="bar goal-edit" onSubmit={e => {
    e.preventDefault();
    const minutes = Number(new FormData(e.currentTarget).get('minutes'));
    edit({ key: item.key, goal: minutes * 60 });
    setEditing(false);
  }} onKeyDown={e => { if (e.key === 'Escape') setEditing(false); }}>
    <input name="minutes" type="number" aria-label="目标有效分钟" autoFocus required min={1} max={6000} step={1}
      defaultValue={Math.ceil(item.goal / 60)} />分
    <button type="submit" className="icon-button" aria-label="保存目标时长"><Check /></button>
    <button type="button" className="icon-button" aria-label="取消" onClick={() => setEditing(false)}><X /></button>
  </form>;
}

const total = (items: PlanItem[]) => time(items.reduce((sum, item) => sum + item.goal, 0));

export function Plans({ db, edit, sky, preview, view }: Editor & {
  db: Library; sky: (item?: PlanItem) => void; preview: () => void; view: (id: string) => void;
}) {
  const items = queue(db);
  const pending = items.filter(q => !q.completed);
  const completed = items.filter(q => q.completed);
  const works = workList(db);
  const available = works.filter(w => w.patches?.length).flatMap(w =>
    suggestions(db, w).filter(r => !r.existing).map(r => r.item));
  const groups = [
    { title: '待拍摄', list: pending },
    { title: '建议补拍', list: available },
    { title: '已完成', list: completed },
  ];
  return <>
    <div className="page-header">
      <div className="bar"><h1>拍摄计划</h1><small>{pending.length} 项待拍 · 目标曝光 {total(pending)}</small></div>
      <div className="bar">
        <button className="button secondary" disabled={!pending.length} onClick={preview}>时段预演与导出</button>
        <button className="button primary" onClick={() => sky()}><Orbit />从星图添加</button>
      </div>
    </div>
    <div className="scroll plans">
      {groups.map(({ title, list }) => {
        const suggested = list === available;
        if (!list.length && list !== pending) return null;
        return <section key={title}>
          <div className="bar plan-heading">
            <h2>{title}</h2>
            {!!list.length && <small>{list.length} 项 · {total(list)}</small>}
            {suggested && <button className="button secondary small" onClick={() => edit({ add: list })}><ListPlus />全部加入</button>}
          </div>
          {!list.length && <p className="plan-empty">暂无待拍目标。{available.length ? '从下方加入补拍建议，或在星图中选择天体和自选坐标。' : '在星图中选择天体或取景中心，点击「加入计划」。'}</p>}
          {list.map(q => {
            const work = !q.custom && db.entities['works/' + q.id] as Work | undefined;
            const src = work && work.variants.some(v => v.src === q.src) ? q.src! : q.id;
            const kind = q.patch ? '补拍' : q.custom ? '自选坐标' : '目标拍摄';
            return <div className="plan-row" key={q.key}>
              <div className="plan-name">
                <div><span className="subtle-badge">{kind}</span><strong>{q.name}</strong></div>
                {work && <button onClick={() => view(src)} title="查看关联作品">{label(work.id)} · {work.name}</button>}
              </div>
              <div className="plan-position"><small>J2000 · 赤经 / 赤纬</small>
                <span>{q.ra.toFixed(5)}° / {q.dec.toFixed(5)}°</span>
              </div>
              <div className="plan-goal"><small>{suggested ? '建议曝光' : '目标曝光'}</small>
                {suggested || q.completed ? <strong>{time(q.goal)}</strong> : <Goal item={q} edit={edit} key={q.goal} />}
              </div>
              <div className="bar plan-actions">
                <button className="button small ghost" onClick={() => sky(q)}><Crosshair />定位</button>
                {suggested
                  ? <button className="button small secondary" onClick={() => edit({ add: [q] })}><Plus />加入计划</button>
                  : <>
                    <button className="button small secondary" onClick={() => edit({ key: q.key, completed: !q.completed })}>
                      {q.completed ? <><RotateCcw />恢复待拍</> : <><CircleCheck />完成</>}
                    </button>
                    <button className="icon-button" aria-label={'移除计划 ' + q.name} title="移出拍摄计划"
                      onClick={() => edit({ key: q.key, remove: true })}><Trash2 /></button>
                  </>}
              </div>
            </div>;
          })}
        </section>;
      })}
    </div>
  </>;
}

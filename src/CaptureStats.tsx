import { number, tr } from './i18n';
import { type Observation, sum, time } from './data';

export function CaptureStats({ records }: { records: Observation[] }) {
  return <div className="equipment-stats">
    <div><small>{tr('作品组')}</small><strong>{new Set(records.map(({ w }) => w.id)).size}</strong></div>
    <div><small>{tr('观测时段')}</small><strong>{records.length}</strong></div>
    <div><small>{tr('入选帧数')}</small><strong>{number(records.reduce((n, { t }) => n + t[2], 0))}</strong></div>
    <div><small>{tr('有效曝光')}</small><strong>{time(sum(records.map(({ t }) => t)))}</strong></div>
  </div>;
}

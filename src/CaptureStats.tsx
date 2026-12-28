import { number, tr } from './i18n';
import { type Observation, time, totals, uniqueObservations, videoTime } from './data';

export function CaptureStats({ records }: { records: Observation[] }) {
  const rows = uniqueObservations(records);
  const stats = totals(rows);
  return <div className="equipment-stats">
    <div><small>{tr('作品组')}</small><strong>{new Set(records.map(({ w }) => w.id)).size}</strong></div>
    <div><small>{tr('观测时段')}</small><strong>{rows.length}</strong></div>
    <div><small>{tr('深空入选帧数')}</small><strong>{number(stats.frames)}</strong></div>
    <div><small>{tr('有效曝光')}</small><strong>{time(stats.seconds)}</strong></div>
    {stats.recordings > 0 && <>
      <div><small>{tr('录像段数')}</small><strong>{stats.recordings}</strong></div>
      <div><small>{tr('已知录像时长')}</small><strong>{videoTime(stats.videoSeconds)}</strong></div>
      <div><small>{tr('已知素材帧数')}</small><strong>{stats.videoFrames == null ? '—' : number(stats.videoFrames)}</strong></div>
    </>}
  </div>;
}

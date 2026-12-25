import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { astroView, queue, sites, type Library } from '../data';
import { loadAstronomy, loadScript } from './forecast';
import { tr } from '../i18n';
import type { AtlasController, AtlasPreview, AtlasProps, AtlasSession, PlanOrigin } from './app';
import { PlanPreview } from './PlanPreview';
export type { AtlasSession, PlanOrigin } from './app';

type Props = Omit<AtlasProps, 'works' | 'sites' | 'prefs' | 'catalog' | 'queue' | 'syncTime' | 'previewOpen' | 'previewPlans'> & {
  db: Library;
  session: RefObject<AtlasSession | undefined>;
  managePlans(origin: PlanOrigin): void;
};

let assets: Promise<typeof import('./app')> | undefined;

function loadAtlas() {
  return assets ??= Promise.all([
    import('./app.js'), loadScript('CAT.js', 'CAT'), loadAstronomy(),
  ]).then(([app]) => app).catch(error => {
    assets = undefined;
    throw error;
  });
}

export function SkyAtlas({ db, session, managePlans, ...props }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const controller = useRef<AtlasController | undefined>(undefined);
  const [status, setStatus] = useState<'loading' | 'failed' | 'ready'>('loading');
  const data = useMemo(() => ({
    works: astroView(db), sites: sites(db).filter(s => s.active), catalog: db.catalog,
    prefs: db.prefs, queue: queue(db), syncTime: db.sync.last?.skyChanged ? db.sync.last.time : undefined,
  }), [db]);
  const [preview, setPreview] = useState<AtlasPreview>();
  const current: AtlasProps = { ...props, ...data, previewOpen: !!preview, previewPlans: setPreview };
  const latest = useRef(current);
  useLayoutEffect(() => {
    latest.current = current;
    controller.current?.update(current);
  });
  useLayoutEffect(() => {
    let canceled = false;
    void loadAtlas().then(({ mountAtlas }) => {
      if (canceled) return;
      controller.current = mountAtlas(root.current!, latest.current, session.current);
      setStatus('ready');
    }).catch(error => {
      console.error(error);
      if (!canceled) setStatus('failed');
    });
    return () => {
      canceled = true;
      if (controller.current) session.current = controller.current.destroy();
      controller.current = undefined;
    };
  }, [session]);
  return <>
    {status !== 'ready' && <p className="empty" role="status">{status === 'loading'
      ? tr('正在加载星图…') : tr('星图资源加载失败，请重新打开星图。')}</p>}
    <div className="atlas-root" ref={root} aria-label={tr('星图')} />
    {preview && <PlanPreview preview={preview} queue={data.queue} edit={props.editPlan}
      close={() => setPreview(undefined)} manage={managePlans} />}
  </>;
}

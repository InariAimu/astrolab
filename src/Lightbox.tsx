import { tr, errorText, getLocale } from './i18n';
// Adapted from GPT Image Studio's Lightbox (MIT, licenses/GPT-Image-Studio.txt).
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  ArrowLeft, ArrowRight, ChevronDown, ChevronUp, Download, Expand, Minimize, PanelRight, RotateCw, Scan, X, ZoomIn, ZoomOut,
} from 'lucide-react';
import { filtered, unfiltered, VersionFilters } from './Gallery';
import { filename, imageFormat, label, roles, type Photo } from './data';
import './lightbox.css';

type Transform = { scale: number; x: number; y: number; rotation: number };
type Props = {
  photo: Photo;
  versions: Photo[];
  choose: (id: string) => void;
  index: number;
  count: number;
  onStep: (step: number) => void;
  onClose: () => void;
  initialDetails: boolean;
  children: ReactNode;
};

function fileSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 ** 2) return +(bytes / 1024).toFixed(1) + ' KiB';
  return +(bytes / 1024 ** 2).toFixed(2) + ' MiB';
}

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(n, high));
const pixelScale = () => 1 / (window.devicePixelRatio || 1);

export default function Lightbox({ photo, versions, choose, index: outerIndex, count: outerCount, onStep: outerStep, onClose, initialDetails, children }: Props) {
  const { id, url, width, height, work, im } = photo;
  const [expanded, setExpanded] = useState(true);
  const [filter, setFilter] = useState(unfiltered);
  const activeThumb = useRef<HTMLButtonElement>(null);
  const strip = filtered(versions, filter);
  const local = !!(filter.role || filter.group);
  const count = local ? strip.length : outerCount;
  const index = local ? strip.findIndex(p => p.id === id) : outerIndex;
  function onStep(delta: number) {
    if (!local) return outerStep(delta);
    const next = strip[index + delta];
    if (next) choose(next.id);
  }
  useLayoutEffect(() => {
    if (index < 0) setFilter(unfiltered);
    else activeThumb.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [id, expanded, filter, index]);
  const format = imageFormat(im);
  const title = label(work.id) + ' · ' + work.name + (im.label ? ' · ' + im.label : '');
  const body = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [details, setDetails] = useState(initialDetails);
  const [fullscreen, setFullscreen] = useState(false);
  const [loaded, setLoaded] = useState<{ url: string; ok: boolean }>();
  const [notice, setNotice] = useState('');
  const [exporting, setExporting] = useState(false);
  const current = useRef<Transform>({ scale: 1, x: 0, y: 0, rotation: 0 });
  const [transform, setTransform] = useState(current.current);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);

  function dimensions(rotation: number) {
    return rotation % 180 ? [height, width] : [width, height];
  }

  function apply(next: Transform) {
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    const [w, h] = dimensions(next.rotation);
    const limitX = Math.max(0, (w * next.scale - rect.width) / 2);
    const limitY = Math.max(0, (h * next.scale - rect.height) / 2);
    current.current = { ...next, x: clamp(next.x, -limitX, limitX), y: clamp(next.y, -limitY, limitY) };
    setTransform(current.current);
  }

  function fit(rotation = current.current.rotation) {
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    const [w, h] = dimensions(rotation);
    const scale = Math.min((rect.width - 32) / w, (rect.height - 32) / h, pixelScale());
    apply({ rotation, scale: Math.max(0.01 * pixelScale(), scale), x: 0, y: 0 });
  }

  function actualSize() {
    apply({ ...current.current, scale: pixelScale(), x: 0, y: 0 });
  }

  function zoom(factor: number, pointer?: WheelEvent) {
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    const prev = current.current;
    const scale = clamp(prev.scale * factor, 0.01 * pixelScale(), 16 * pixelScale());
    // Preserve the point beneath the pointer, including after a quarter turn.
    const x = pointer ? pointer.clientX - rect.left - rect.width / 2 : 0;
    const y = pointer ? pointer.clientY - rect.top - rect.height / 2 : 0;
    apply({
      ...prev, scale,
      x: x - (x - prev.x) * scale / prev.scale,
      y: y - (y - prev.y) * scale / prev.scale,
    });
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await body.current?.requestFullscreen();
    } catch (error) {
      setNotice(tr('无法切换全屏，') + errorText(error));
    }
  }

  async function exportOriginal() {
    setExporting(true);
    try {
      if (await invoke<boolean>('export_original', { id, locale: getLocale() })) setNotice(tr('已导出 {0}（{1} 原图）', filename(photo), format));
    } catch (error) {
      setNotice(tr('导出失败，') + errorText(error));
    } finally {
      setExporting(false);
    }
  }

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const handleKey = useEffectEvent((e: KeyboardEvent) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Escape') {
      if (!document.fullscreenElement) { e.preventDefault(); onClose(); }
      return;
    }
    if (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable]')) return;
    switch (e.key) {
      case 'ArrowLeft': onStep(-1); break;
      case 'ArrowRight': onStep(1); break;
      case '+': case '=': zoom(1.25); break;
      case '-': zoom(1 / 1.25); break;
      case '0': fit(); break;
      case '1': actualSize(); break;
      default: return;
    }
    e.preventDefault();
  });

  useLayoutEffect(() => {
    const element = viewport.current!;
    element.focus({ preventScroll: true });
    const fullscreenChange = () => setFullscreen(document.fullscreenElement === body.current);
    const key = (event: KeyboardEvent) => handleKey(event);
    document.addEventListener('fullscreenchange', fullscreenChange);
    window.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('fullscreenchange', fullscreenChange);
      window.removeEventListener('keydown', key);
    };
  }, []);

  useLayoutEffect(() => {
    const element = viewport.current!;
    drag.current = null;
    fit(0);
    const observer = new ResizeObserver(() => fit());
    observer.observe(element);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1);
      zoom(Math.exp(-clamp(delta, -100, 100) * 0.0025), event);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      observer.disconnect();
      element.removeEventListener('wheel', wheel);
    };
  }, [id, width, height]);

  const failed = loaded?.url === url && !loaded.ok;
  const percent = Math.round(transform.scale / pixelScale() * 100);
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={tr('作品详情')}>
      <div className="lightbox-heading">
        <h2>{title}</h2>
        <button className="button ghost small" aria-pressed={details} onClick={() => setDetails(!details)}
          title={details ? tr('隐藏作品详情') : tr('显示作品详情')}>
          <PanelRight /> {tr('详情')}
        </button>
        <button className="icon-button" aria-label={tr('关闭详情')} title={tr('关闭（Esc）')} onClick={onClose}><X /></button>
      </div>
      <div ref={body} className="lightbox-body">
        <div
          className="lightbox-viewport" ref={viewport} aria-label={tr('图片查看区域')} tabIndex={-1}
          onDoubleClick={() => Math.abs(current.current.scale / pixelScale() - 1) < 0.01 ? fit() : actualSize()}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { id: event.pointerId, x: event.clientX - current.current.x, y: event.clientY - current.current.y };
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (start?.id !== event.pointerId) return;
            apply({ ...current.current, x: event.clientX - start.x, y: event.clientY - start.y });
          }}
          onLostPointerCapture={() => { drag.current = null; }}
        >
          <img key={url} src={url} alt={title} draggable={false} data-loaded={loaded?.url === url && loaded.ok}
            onLoad={() => setLoaded({ url, ok: true })} onError={() => setLoaded({ url, ok: false })}
            style={{
              width, height, '--image-scale': transform.scale,
              transform: `translate(-50%, -50%) translate(${transform.x}px, ${transform.y}px) rotate(${transform.rotation}deg) scale(${transform.scale})`,
            } as CSSProperties}
          />
          {failed && <p role="alert">{tr('无法加载原图，请在设置中验证数据库和图片。')}</p>}
          {notice && <div className="lightbox-notice" role="status">{notice}</div>}
        </div>
        {work.variants.length > 0 && <section className="filmstrip" aria-label={tr('版本胶片带')}>
          <div className="bar">
            {expanded ? <VersionFilters list={versions} value={filter} change={next => {
              const matches = filtered(versions, next);
              if (!matches.some(p => p.id === id) && matches.length) choose(matches[0].id);
              setFilter(next);
            }} /> : <small>{tr('{0} 个版本', versions.length)}</small>}
            <button className="icon-button" title={expanded ? tr('收起胶片带') : tr('展开胶片带')} aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}>{expanded ? <ChevronDown /> : <ChevronUp />}</button>
          </div>
          {expanded && <div className="film-frames" onWheel={e => {
            if (!e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
          }}>
            {strip.map(p => <button key={p.id} aria-pressed={id === p.id} ref={id === p.id ? activeThumb : undefined}
              title={[p.im.group, p.im.label || tr('主图'), tr(roles[p.im.role]), p.width + ' × ' + p.height].filter(Boolean).join(' · ')}
              onClick={() => choose(p.id)}>
              <img src={p.url} alt={p.id} loading="lazy" />
              <small>{tr(roles[p.im.role])}</small><span>{p.im.label || tr('主图')}</span>
            </button>)}
          </div>}
        </section>}
        <div className="lightbox-toolbar">
          <span className="lightbox-size" title={filename(photo)}>
            {width} × {height} · {format} · {fileSize(im.bytes)}
          </span>
          <div className="lightbox-controls">
            <button className="icon-button" aria-label={tr('缩小图片')} title={tr('缩小（−）')} disabled={percent <= 1} onClick={() => zoom(1 / 1.25)}><ZoomOut /></button>
            <output aria-label={tr('图片缩放比例')}>{percent}%</output>
            <button className="icon-button" aria-label={tr('放大图片')} title={tr('放大（+）')} disabled={percent >= 1600} onClick={() => zoom(1.25)}><ZoomIn /></button>
            <span className="toolbar-divider" />
            <button className="button ghost small" title={tr('适应窗口（0）')} onClick={() => fit()}><Scan />{tr('适应窗口')}</button>
            <button className="button ghost small" title={tr('原始像素（1）')} onClick={actualSize}>1:1</button>
            <button className="icon-button" aria-label={tr('顺时针旋转图片')} title={tr('顺时针旋转 90°')} onClick={() => fit((current.current.rotation + 90) % 360)}><RotateCw /></button>
            <button className="icon-button" title={fullscreen ? tr('退出全屏') : tr('全屏查看图片')} onClick={toggleFullscreen}>
              {fullscreen ? <Minimize /> : <Expand />}
            </button>
            <button className="icon-button" aria-label={tr('导出查看中的原图')} title={tr('导出 {0} 原图', format)} disabled={exporting || failed} onClick={exportOriginal}><Download /></button>
          </div>
          <div className="lightbox-navigation">
            <button className="icon-button" aria-label={tr('上一张图片')} title={tr('上一张（←）')} disabled={index === 0} onClick={() => onStep(-1)}><ArrowLeft /></button>
            <span>{index + 1} / {count}</span>
            <button className="icon-button" aria-label={tr('下一张图片')} title={tr('下一张（→）')} disabled={index >= count - 1} onClick={() => onStep(1)}><ArrowRight /></button>
          </div>
        </div>
      </div>
      {details && children}
    </div>
  );
}

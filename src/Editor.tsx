import { errorText, tr } from './i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { Library } from './data';

export type Props = { db: Library; refresh: () => Promise<void> };
type ModalProps = { title: string; children: ReactNode; close: () => void; save: (data: FormData) => Promise<void> };

export function Editor({ title, children, close, save }: ModalProps) {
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
        <header><h2>{title}</h2><button type="button" className="icon-button" aria-label={tr('关闭')} disabled={busy} onClick={close}><X /></button></header>
        <div className="equipment-fields">{children}</div>
        {error && <p role="alert">{errorText(error)}</p>}
        <footer>
          <button type="button" className="button ghost" disabled={busy} onClick={close}>{tr('取消')}</button>
          <button className="button primary" type="submit" disabled={busy}>{busy ? tr('保存中…') : tr('保存')}</button>
        </footer>
      </form>
    </dialog>
  );
}

export function fields(data: FormData, names: string[], numbers: string[]) {
  const result: Record<string, number | string | null> = {};
  for (const name of [...names, ...numbers]) {
    const value = String(data.get(name) ?? '').trim();
    result[name] = !value ? null : numbers.includes(name) ? Number(value) : value;
  }
  return result;
}

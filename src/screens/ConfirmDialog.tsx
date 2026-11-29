// A small yes or no dialog over the page: a title that names it, a sentence that describes it, and two
// buttons. The focus starts on the safe choice, Tab stays inside, Escape cancels, and the focus goes back to
// the element that opened it when it closes.
import { useEffect, useId, useRef } from 'react';
import { ErrorLine } from './shared.tsx';
import './screens.css';

export interface ConfirmDialogProps {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  /** True while the confirmed action runs: both buttons wait. */
  busy?: boolean;
  /** Why the action failed, shown inside the dialog. */
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, body, confirmLabel, cancelLabel, busy = false, error = null, onConfirm, onCancel }: ConfirmDialogProps) {
  const titleId = useId();
  const bodyId = useId();
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  // Focus in on open, back to the opener on close.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancel.current?.focus();
    return () => {
      if (before && before.isConnected) before.focus();
    };
  }, []);

  // The buttons wait while the action runs; once they are back, the focus returns to the safe choice.
  useEffect(() => {
    if (!busy && box.current && !box.current.contains(document.activeElement)) cancel.current?.focus();
  }, [busy]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (!busyRef.current) onCancelRef.current();
        return;
      }
      if (e.key !== 'Tab' || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>('button:not([disabled])')];
      e.preventDefault();
      if (items.length === 0) {
        box.current.focus();
        return;
      }
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
      items[next]!.focus();
    };
    // Pull the focus back if something outside takes it while the dialog is open.
    const onFocusIn = (e: FocusEvent) => {
      if (box.current && e.target instanceof Node && !box.current.contains(e.target)) {
        (cancel.current ?? box.current).focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, []);

  return (
    <div className="fl-confirm" onClick={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div
        ref={box}
        className="fl-confirm__box"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
      >
        <h2 id={titleId} className="fl-confirm__title">{title}</h2>
        <p id={bodyId} className="fl-confirm__body">{body}</p>
        <ErrorLine text={error} />
        <div className="fl-actions fl-confirm__actions">
          <button ref={cancel} type="button" className="fl-btn fl-secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button type="button" className="fl-btn fl-danger" onClick={onConfirm} disabled={busy}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

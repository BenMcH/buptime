import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let scrollLockY: number | null = null;

function lockBodyScroll(): void {
  if (scrollLockY !== null) return;
  const y = window.scrollY || window.pageYOffset || 0;
  scrollLockY = y;
  document.body.style.top = `-${y}px`;
  document.documentElement.classList.add('modal-open');
  document.body.classList.add('modal-open');
}

function unlockBodyScroll(): void {
  if (scrollLockY === null) return;
  const y = scrollLockY;
  scrollLockY = null;
  document.documentElement.classList.remove('modal-open');
  document.body.classList.remove('modal-open');
  document.body.style.top = '';
  window.scrollTo(0, y);
}

export interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export function Modal({ title, onClose, children }: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<Element | null>(null);
  const downOnOverlay = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    previousFocus.current = document.activeElement;
    lockBodyScroll();
    const dialog = dialogRef.current;
    if (dialog) {
      try {
        dialog.focus({ preventScroll: true });
      } catch {
        dialog.focus();
      }
    }
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !dialog) return;
      const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      if (focusables.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (
        e.shiftKey &&
        (document.activeElement === first || document.activeElement === dialog || !dialog.contains(document.activeElement))
      ) {
        e.preventDefault();
        last.focus();
      } else if (
        !e.shiftKey &&
        (document.activeElement === last || !dialog.contains(document.activeElement))
      ) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', keyHandler, true);
    return () => {
      document.removeEventListener('keydown', keyHandler, true);
      unlockBodyScroll();
      window.dispatchEvent(new Event('buptime:viewport'));
      const prev = previousFocus.current;
      if (prev && document.contains(prev) && typeof (prev as HTMLElement).focus === 'function') {
        try {
          (prev as HTMLElement).focus({ preventScroll: true });
        } catch {
          // Ignore focus restoration failures.
        }
      }
    };
  }, []);

  const root = document.getElementById('modal-root');
  if (!root) return null;

  return createPortal(
    <div
      className="modal-overlay"
      id="modal-overlay"
      onPointerDown={(e) => {
        downOnOverlay.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOnOverlay.current) onCloseRef.current();
        downOnOverlay.current = false;
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabIndex={-1} ref={dialogRef}>
        <div className="modal-head">
          <h2 id="modal-title">{title}</h2>
          <button type="button" className="modal-close" aria-label="Close" onClick={() => onCloseRef.current()}>
            ×
          </button>
        </div>
        <div id="modal-body">{children}</div>
      </div>
    </div>,
    root,
  );
}

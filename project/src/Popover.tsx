import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

export function useDismiss(open: boolean, onClose: () => void, restoreFocus?: () => void, keepOpenWithin?: string) {
  const boundary = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onClose, restoreFocus });
  callbacks.current = { onClose, restoreFocus };
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || boundary.current?.contains(event.target)) return;
      if (keepOpenWithin && event.target instanceof Element && event.target.closest(keepOpenWithin)) return;
      callbacks.current.onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      callbacks.current.onClose();
      callbacks.current.restoreFocus?.();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open, keepOpenWithin]);
  return boundary;
}

export function Popover({ id, label, buttonText = label, open, onToggle, onClose, icon, children, className = '', triggerClassName = '', keepOpenWithin }: {
  id: string; label: string; open: boolean; onToggle: () => void; onClose: () => void;
  buttonText?: string;
  icon?: ReactNode; children: ReactNode; className?: string; triggerClassName?: string; keepOpenWithin?: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const boundary = useDismiss(open, onClose, () => trigger.current?.focus(), keepOpenWithin);
  return <div className={'popover-anchor ' + className} ref={boundary}>
    <button ref={trigger} type="button" className={'control-button ' + triggerClassName} aria-expanded={open} aria-controls={id}
      aria-label={label} title={label} onClick={onToggle}>
      {icon}<span>{buttonText}</span>
    </button>
    {open && <div id={id} className="popover-surface" role="region" aria-label={label}>{children}</div>}
  </div>;
}


import { useEffect, useId, useRef, type ReactNode } from 'react';
import './profile-dialog.css';

export function ProfileDialog({ title, subtitle, onClose, children, wide = false }: {
  title: string; subtitle?: string; onClose: () => void; children: ReactNode; wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, []);

  return <dialog ref={dialog} className={`account-profile-dialog${wide ? ' account-profile-dialog--wide' : ''}`} aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="account-profile-dialog__header">
      <div><h2 id={heading}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button type="button" className="secondary" autoFocus onClick={onClose} aria-label={`Close ${title}`}>×</button>
    </header>
    <div className="account-profile-dialog__body">{children}</div>
  </dialog>;
}

import { useEffect, useRef, useState, type ReactNode } from 'react';
import './app-header.css';

const paths = {
  moon: 'M20.8 15.4A9 9 0 0 1 8.6 3.2 9 9 0 1 0 20.8 15.4Z',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  chevron: 'm6 9 6 6 6-6',
  logout: 'M10 4H5v16h5m-1-8h12m-4-4 4 4-4 4',
  menu: 'M4 6h16M4 12h16M4 18h16',
};
export function HeaderIcon({ name }: { name: keyof typeof paths }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

export function AppHeader({ children, dark, toggle, email, name, role, photo, profileHref, onSignOut, navigation }: {
  children: ReactNode; dark: boolean; toggle: () => void; email?: string | null; name?: string | null;
  role?: string; photo?: Blob; profileHref?: string; onSignOut?: () => void;
  navigation?: { expanded: boolean; toggle: () => void };
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const [photoUrl, setPhotoUrl] = useState<string>();
  useEffect(() => {
    if (!photo) { setPhotoUrl(undefined); return; }
    const url = URL.createObjectURL(photo);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (details.current?.open && !details.current.contains(event.target as Node)) details.current.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);
  const displayName = name?.trim() || email?.split('@')[0] || 'Account';
  const initials = displayName.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const avatar = <span className="app-avatar" aria-hidden="true">{photoUrl ? <img src={photoUrl} alt="" /> : initials}</span>;
  const themeLabel = dark ? 'Switch to light mode' : 'Switch to dark mode';
  return <header className="site-header">
    <div className="shell header-content">
      {navigation && <button className="app-icon-button app-collapse" type="button" title="Toggle sidebar" aria-label="Toggle sidebar"
        aria-controls="portal-menu-panel" aria-expanded={navigation.expanded} onClick={navigation.toggle}><HeaderIcon name="menu" /></button>}
      {children}
      <div className="app-header-actions">
        <button type="button" className="app-icon-button app-theme-toggle" aria-label={themeLabel} title={themeLabel} onClick={toggle}>
          <span key={themeLabel}><HeaderIcon name={dark ? 'sun' : 'moon'} /></span>
        </button>
        {(email || onSignOut) && <details className="app-account" ref={details} onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
        }} onKeyDown={event => {
          if (event.key !== 'Escape' || !event.currentTarget.open) return;
          event.stopPropagation();
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }}>
          <summary className="app-account-trigger" title={displayName} aria-label={`Account options for ${displayName}`}>
            {avatar}<span className="app-account-label"><strong>{displayName}</strong><small>{role}</small></span><HeaderIcon name="chevron" />
          </summary>
          <div className="app-account-menu">
            <div className="app-account-summary">{avatar}<div><strong>{displayName}</strong><small>{email}</small><small>{role}</small></div></div>
            {profileHref && <a href={profileHref} onClick={() => { if (details.current) details.current.open = false; }}>My Profile</a>}
            {onSignOut && <button type="button" className="app-account-signout" onClick={() => {
              if (details.current) details.current.open = false;
              onSignOut();
            }}><HeaderIcon name="logout" /> Sign out</button>}
          </div>
        </details>}
      </div>
    </div>
  </header>;
}

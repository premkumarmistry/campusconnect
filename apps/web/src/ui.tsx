import { useEffect, useState, type ReactNode } from 'react';
import careersPhoto from './assets/campus-careers.jpg';
import universityLogo from './assets/rt-mssu-logo.png';

export type NavigationItem = {
  href: string;
  label: string;
  active?: boolean;
  icon?: string;
  children?: NavigationItem[];
};

export function PortalBrand({ href }: { href: string }) {
  return <a className="brand" href={href}>
    <img className="brand-logo" src={universityLogo} alt="Ratan Tata Maharashtra State Skills University" width="430" height="330" />
    <span className="brand-wordmark"><strong>CampusConnect</strong><small>RT-MSSU Placement Portal</small></span>
  </a>;
}

export function CareersPhoto({ className }: { className: string }) {
  return <img className={className} src={careersPhoto} alt="" decoding="async" />;
}

export function BrandLoading({ busy, label, overlay = false }: { busy: boolean; label: string; overlay?: boolean }) {
  const [visible, setVisible] = useState(busy);
  useEffect(() => {
    if (busy) { setVisible(true); return; }
    const timer = window.setTimeout(() => setVisible(false), 260);
    return () => window.clearTimeout(timer);
  }, [busy]);
  if (!busy && !visible) return null;
  return <div className={`brand-loading${overlay ? ' brand-loading--overlay' : ''}${busy ? '' : ' brand-loading--leaving'}`}
    role={busy ? 'status' : undefined} aria-hidden={busy ? undefined : true}>
    <div className="brand-loading-content">
      <span className="brand-loading-mark" aria-hidden="true">
        <img src={universityLogo} alt="" width="430" height="330" />
        <span className="brand-loading-track"><i /></span>
      </span>
      <span>{label}</span>
    </div>
  </div>;
}

export function PortalFrame({ children, navigation = [], section, email, onSignOut, standalone = false, loading = false }: {
  children: ReactNode;
  navigation?: NavigationItem[];
  section?: string;
  email?: string | null;
  onSignOut?: () => void;
  standalone?: boolean;
  loading?: boolean;
}) {
  const [dark, setDark] = useState(() => {
    try { return localStorage.getItem('campusconnect-theme') === 'dark'; }
    catch { return false; }
  });
  function selectTheme(next: boolean) {
    setDark(next);
    try { localStorage.setItem('campusconnect-theme', next ? 'dark' : 'light'); }
    catch { /* The current view can still switch themes. */ }
  }
  const withNavigation = navigation.length > 0;
  const home = navigation[0]?.href ?? '/';
  const activeItem = navigation.find(item => item.active);
  const current = activeItem?.children?.find(item => item.active)?.label ?? activeItem?.label;
  const menu = <nav className="portal-menu" aria-label={section ?? 'Main navigation'}>
    {navigation.map(({ href, label, active, icon, children }) => children?.length ? <details key={href} className="portal-menu-folder"
      open={active && window.matchMedia('(min-width: 761px)').matches || undefined}>
      <summary>{icon && <span className="portal-menu-icon" aria-hidden="true">{icon}</span>}<span>{label}</span></summary>
      <div className="portal-menu-children">{children.map(item => <a key={item.href} href={item.href} onClick={event => {
        if (window.matchMedia('(max-width: 760px)').matches) event.currentTarget.closest('details')?.removeAttribute('open');
      }}
        aria-current={item.active ? 'page' : undefined}>{item.label}</a>)}</div>
    </details> : <a key={href} href={href}
      aria-current={active ? 'page' : undefined}>
      {icon && <span className="portal-menu-icon" aria-hidden="true">{icon}</span>}
      <span>{label}</span>
    </a>)}
  </nav>;
  const account = email || onSignOut ? <div className="portal-account">
    {withNavigation && <button className="portal-theme-mobile" type="button"
      onClick={() => selectTheme(!dark)} aria-pressed={dark} aria-label="Dark mode">{dark ? 'Light' : 'Dark'}</button>}
    {email && <span className="portal-email">{email}</span>}
    {onSignOut && <button className="portal-signout" type="button" onClick={onSignOut}>Sign out</button>}
  </div> : null;

  return (
    <div data-theme={dark ? 'dark' : 'light'} className={standalone ? 'portal portal--erp portal--standalone' : withNavigation
      ? `portal portal--erp portal--workspace${section === 'TNP workspace' ? ' portal--staff' : ''}` : 'portal portal--erp'}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      {!standalone && <header className="site-header">
        <div className="shell header-content">
          <PortalBrand href={home} />
          {withNavigation && <div className="workspace-header-title">
            <span>{section}</span>
            {current && <strong>{current}</strong>}
          </div>}
          {account}
        </div>
      </header>}
      {withNavigation && <aside className="portal-navigation">
        <PortalBrand href={home} />
        {section && <p className="portal-navigation-title">{section}</p>}
        {menu}
        <div className="portal-theme" role="group" aria-label="Appearance">
          <button type="button" aria-pressed={!dark} onClick={() => selectTheme(false)}>Light</button>
          <button type="button" aria-pressed={dark} onClick={() => selectTheme(true)}>Dark</button>
        </div>
      </aside>}
      <main id="main-content" tabIndex={-1} className={withNavigation ? 'portal-main' : 'shell'}>
        {children}
      </main>
      <BrandLoading busy={loading} label="Getting CampusConnect ready…" overlay />
    </div>
  );
}

export function PageHeader({ title, description, action }: {
  title: string; description?: string; action?: ReactNode;
}) {
  return <header className="page-heading">
    <div>
      <h1>{title}</h1>
      {description && <p>{description}</p>}
    </div>
    {action}
  </header>;
}

export function Notice({ children, error = false, action }: {
  children: ReactNode; error?: boolean; action?: ReactNode;
}) {
  return <div className={error ? 'notice notice--error' : 'notice'} role={error ? 'alert' : 'status'}>
    <span>{children}</span>
    {action}
  </div>;
}

export function EmptyState({ title, action }: { title: string; action?: ReactNode }) {
  return <div className="empty-state"><p>{title}</p>{action}</div>;
}

export function SegmentedControl<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return <div className="segmented" role="group" aria-label={label}>
    {options.map((option) => <button type="button" key={option.value} aria-pressed={option.value === value}
      onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>;
}

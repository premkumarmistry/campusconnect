import { useEffect, useRef, useState, type ReactNode } from 'react';
import careersPhoto from './assets/campus-careers.jpg';
import universityLogo from './assets/rt-mssu-logo.png';
import { AppHeader } from './app-header';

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

export function BrandLoading({ busy, label, overlay = false, compact = false }: { busy: boolean; label: string; overlay?: boolean; compact?: boolean }) {
  const [visible, setVisible] = useState(busy);
  useEffect(() => {
    if (busy) { setVisible(true); return; }
    const timer = window.setTimeout(() => setVisible(false), 260);
    return () => window.clearTimeout(timer);
  }, [busy]);
  if (!busy && !visible) return null;
  return <div className={`brand-loading${overlay ? ' brand-loading--overlay' : compact ? ' brand-loading--compact' : ''}${busy ? '' : ' brand-loading--leaving'}`}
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

const themeKey = 'campusconnect-theme';
function darkPreference() {
  try {
    const choice = localStorage.getItem(themeKey);
    if (choice === 'light' || choice === 'dark') return choice === 'dark';
  } catch { /* System preference remains available. */ }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function PortalFrame({ children, navigation = [], section, email, name, role, photo, profileHref, onSignOut, standalone = false, loading = false }: {
  children: ReactNode;
  navigation?: NavigationItem[];
  section?: string;
  email?: string | null;
  name?: string | null;
  role?: string;
  photo?: Blob;
  profileHref?: string;
  onSignOut?: () => void;
  standalone?: boolean;
  loading?: boolean;
}) {
  const [dark, setDark] = useState(darkPreference);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);
  useEffect(() => {
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => setDark(darkPreference());
    window.addEventListener('storage', sync);
    system.addEventListener('change', sync);
    return () => { window.removeEventListener('storage', sync); system.removeEventListener('change', sync); };
  }, []);
  function selectTheme(next: boolean) {
    setDark(next);
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
    try { localStorage.setItem(themeKey, next ? 'dark' : 'light'); }
    catch { /* The current view can still switch themes. */ }
  }
  const [menuOpen, setMenuOpen] = useState(false);
  const mobileMenuButton = useRef<HTMLButtonElement>(null);
  const mobileMenu = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!menuOpen || !window.matchMedia('(max-width: 760px)').matches) return;
    mobileMenu.current?.querySelector<HTMLElement>('a, summary, button')?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      mobileMenuButton.current?.focus();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [menuOpen]);
  const withNavigation = navigation.length > 0;
  const quickLinks = navigation.filter(item => !item.children).slice(0, 3);
  const home = navigation[0]?.href ?? '/';
  const activeItem = navigation.find(item => item.active);
  const current = activeItem?.children?.find(item => item.active)?.label ?? activeItem?.label;
  const menu = <nav className="portal-menu" aria-label={section ?? 'Main navigation'} onClick={event => {
    if (event.target instanceof Element && event.target.closest('a')) setMenuOpen(false);
  }}>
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
  return (
    <div data-theme={dark ? 'dark' : 'light'} data-sidebar-collapsed={collapsed} className={standalone ? 'portal portal--erp portal--studio portal--standalone' : withNavigation
      ? `portal portal--erp portal--studio portal--workspace${section === 'TNP workspace' ? ' portal--staff' : ''}` : 'portal portal--erp portal--studio'}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      {!standalone && <AppHeader dark={dark} toggle={() => selectTheme(!dark)} email={email} name={name} role={role} photo={photo}
        profileHref={profileHref} onSignOut={onSignOut}
        navigation={withNavigation ? { expanded: !collapsed, toggle: () => setCollapsed(value => !value) } : undefined}>
          <PortalBrand href={home} />
          {withNavigation && <div className="workspace-header-title">
            <span>{section}</span>
            {current && <strong>{current}</strong>}
          </div>}
      </AppHeader>}
      {withNavigation && <aside id="portal-menu-panel" ref={mobileMenu} className="portal-navigation" data-open={menuOpen}>
        <PortalBrand href={home} />
        {section && <p className="portal-navigation-title">{section}</p>}
        {menu}
      </aside>}
      {withNavigation && <div className="portal-mobile-dock" aria-label="Quick navigation">
        {quickLinks.map(item => <a key={item.href} href={item.href} aria-current={item.active ? 'page' : undefined}
          onClick={() => setMenuOpen(false)}>
          {item.icon && <span aria-hidden="true">{item.icon}</span>}<span>{item.label}</span>
        </a>)}
        <button ref={mobileMenuButton} type="button" aria-controls="portal-menu-panel" aria-expanded={menuOpen}
          onClick={() => setMenuOpen(open => !open)}>
          <span aria-hidden="true">{menuOpen ? '×' : '☰'}</span><span>{menuOpen ? 'Close' : 'Menu'}</span>
        </button>
      </div>}
      {withNavigation && menuOpen && <button type="button" tabIndex={-1} className="portal-mobile-backdrop"
        aria-label="Close navigation" onClick={() => { setMenuOpen(false); mobileMenuButton.current?.focus(); }} />}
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

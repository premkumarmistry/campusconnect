import type { ReactNode } from 'react';
import careersPhoto from './assets/campus-careers.jpg';
import universityLogo from './assets/rt-mssu-logo.png';

export type NavigationItem = {
  href: string;
  label: string;
  active?: boolean;
  icon?: string;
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

export function PortalFrame({ children, navigation = [], section, email, onSignOut, standalone = false }: {
  children: ReactNode;
  navigation?: NavigationItem[];
  section?: string;
  email?: string | null;
  onSignOut?: () => void;
  standalone?: boolean;
}) {
  const withNavigation = navigation.length > 0;
  const home = navigation[0]?.href ?? '/';
  const menu = <nav className="portal-menu" aria-label={section ?? 'Main navigation'}>
    {navigation.map(({ href, label, active, icon }) => <a key={href} href={href}
      aria-current={active ? 'page' : undefined}>
      {icon && <span className="portal-menu-icon" aria-hidden="true">{icon}</span>}
      <span>{label}</span>
    </a>)}
  </nav>;
  const account = email || onSignOut ? <div className="portal-account">
    {email && <span className="portal-email">{email}</span>}
    {onSignOut && <button className="portal-signout" type="button" onClick={onSignOut}>Sign out</button>}
  </div> : null;

  return (
    <div className={standalone ? 'portal portal--standalone' : withNavigation
      ? `portal portal--workspace${section === 'TNP workspace' ? ' portal--staff' : ''}` : 'portal'}>
      <a className="skip-link" href="#main-content">Skip to content</a>
      {!standalone && <header className="site-header">
        <div className="shell header-content">
          <PortalBrand href={home} />
          {withNavigation && <span className="workspace-header-title">{section}</span>}
          {account}
        </div>
      </header>}
      {withNavigation && <aside className="portal-navigation">
        <PortalBrand href={home} />
        {section && <p className="portal-navigation-title">{section}</p>}
        {menu}
      </aside>}
      <main id="main-content" tabIndex={-1} className={withNavigation ? 'portal-main' : 'shell'}>
        {children}
      </main>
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

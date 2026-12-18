import { createRoot } from 'react-dom/client';
import { lazy, Suspense, useEffect, useState } from 'react';
import { AccountGate } from './account';
import { AcademicMasterProvider } from './academic-master';
import { connectIdentity } from './firebase';
import { jobs } from './jobs';
import { LiveOverview } from './live-overview';
import { OpportunityHistory } from './opportunity-history';
import { DetailPage, Explore, PublishedJobs } from './opportunities';
import { BrandLoading, PortalFrame } from './ui';
import './styles.css';
import './portal-design.css';
import './live-overview.css';
import './portal-refresh.css';

const prototypeRoute = /^\/prototype\/?$/.test(location.pathname);
const identity = prototypeRoute ? null : connectIdentity();
const Prototype = lazy(() => import('./prototype'));

function App() {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const syncPath = () => setPath(window.location.pathname);
    function followLink(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement) || link.target || link.hasAttribute('download')) return;
      const url = new URL(link.href);
      if (url.origin !== window.location.origin || url.hash ||
        !/^\/(?:account|career-profile|my-resume|assistant|ojt|overview|opportunities\/?|saved\/?|tnp(?:\/overview|\/reports|\/assistant|\/resume-bank|\/academic-master|\/ojt|\/users(?:\/(?:students|staff|roles|access))?|\/jobs(?:\/new)?)?|j\/[A-Za-z0-9_~-]+\/?)?$/.test(url.pathname)) return;
      event.preventDefault();
      if (url.href === window.location.href) return;
      window.history.pushState(null, '', url);
      syncPath();
      window.scrollTo(0, 0);
      document.getElementById('main-content')?.focus({ preventScroll: true });
    }
    document.addEventListener('click', followLink);
    window.addEventListener('popstate', syncPath);
    return () => {
      document.removeEventListener('click', followLink);
      window.removeEventListener('popstate', syncPath);
    };
  }, []);
  const token = path.match(/^\/j\/([A-Za-z0-9_~-]+)\/?$/)?.[1];

  if (identity) {
    return <AccountGate identity={identity} path={path} renderStudent={(collegeId, profile) =>
      path === '/overview' ? <LiveOverview key={collegeId} identity={identity} collegeId={collegeId} profile={profile} /> :
      /^\/opportunities\/?$/.test(path) ? <OpportunityHistory identity={identity} collegeId={collegeId} /> :
      /^\/saved\/?$/.test(path) ? <OpportunityHistory key="saved" identity={identity} collegeId={collegeId} bookmarks /> :
      path === '/' || token ? <PublishedJobs key={`${collegeId}/${token ?? ''}`} identity={identity}
        collegeId={collegeId} token={token} profile={profile} /> : <DetailPage />
    } />;
  }

  return <PortalFrame navigation={[{ href: '/', label: 'Explore', icon: '⌕', active: path === '/' || Boolean(token) }]}>
    <p className="demo">Demo preview. Listings are fictional.</p>
    {path === '/' ? <Explore listings={jobs} /> : <DetailPage job={jobs.find((item) => item.token === token)} />}
  </PortalFrame>;
}

createRoot(document.getElementById('root')!).render(prototypeRoute
  ? <Suspense fallback={<main className="shell"><BrandLoading busy label="Loading prototype" /></main>}><Prototype /></Suspense>
  : <AcademicMasterProvider identity={identity}><App /></AcademicMasterProvider>);

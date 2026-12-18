import { useEffect, useState } from 'react';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore/lite';
import type { Identity } from './firebase';
import { formatDeadline, type Job } from './jobs';
import { JobCard, matchesEligibility, publishedJob } from './opportunities';
import { BrandLoading, CareersPhoto, EmptyState, Notice, PageHeader } from './ui';
import { campusLabel, useAcademicMaster } from './academic-master';

const jobLimit = 20;
type Profile = { name: string; campus?: string; batch: number };
type Overview = { jobs: Job[]; saved: number; interests: number; links: number; tracked: number };

function Metrics({ values }: { values: [string, number][] }) {
  return <dl className="live-metrics">{values.map(([label, count]) =>
    <div className="panel" key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>;
}

function HomeJobs({ jobs, profile }: { jobs: Job[]; profile: Profile }) {
  const { master } = useAcademicMaster();
  if (!jobs.length) return <EmptyState title="No opportunities to display." />;
  return <ul className="job-list home-job-list">{jobs.map(job =>
    <JobCard key={job.token} job={job} eligible={matchesEligibility(job, profile, master)} />)}</ul>;
}

export function LiveOverview({ identity, collegeId, profile, canReport = false, canCreate = true }: {
  identity: Identity; collegeId: string; profile?: Profile; canReport?: boolean; canCreate?: boolean;
}) {
  const { master } = useAcademicMaster();
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const db = identity.db;
    const uid = identity.auth.currentUser?.uid;
    if (!uid) return;
    const publications = collection(db, 'colleges', collegeId, 'publishedJobs');
    async function read() {
      const shared = await getDocs(query(publications, orderBy('publishedAt', 'desc'), limit(jobLimit)));
      const jobs = shared.docs.map((item) => publishedJob(item.id, item.data()));
      if (profile) {
        const count = async (name: string) => (await getDocs(query(
          collection(db, 'colleges', collegeId, 'studentHistories', uid!, name), limit(20)))).size;
        const [saved, interests] = await Promise.all([count('bookmarks'), count('opportunities')]);
        return { jobs, saved, interests, links: 0, tracked: 0 };
      }
      const tracked = canReport ? jobs.slice(0, 5) : [];
      const engagement = await Promise.all(tracked.map(async (job) => {
        const count = async (name: string) => (await getDocs(query(
          collection(db, 'colleges', collegeId, 'publishedJobs', job.token, name), limit(20)))).size;
        return Promise.all([count('interests'), count('linkRequests')]);
      }));
      return { jobs, saved: 0, interests: engagement.reduce((sum, row) => sum + row[0], 0),
        links: engagement.reduce((sum, row) => sum + row[1], 0), tracked: tracked.length };
    }
    void read().then(value => { if (active) setData(value); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [identity, collegeId, profile, canReport, attempt]);

  const open = data?.jobs.filter(job => job.applicationEnabled && !job.closed &&
    (!job.deadlineAt || Date.parse(job.deadlineAt) > Date.now())) ?? [];
  const closing = open.filter(job => job.deadlineAt && Date.parse(job.deadlineAt) - Date.now() <= 259200000)
    .sort((a, b) => Date.parse(a.deadlineAt!) - Date.parse(b.deadlineAt!));
  const recommended = profile ? open.filter(job => matchesEligibility(job, profile, master)) : [];
  return <section className={profile ? 'live-overview student-home' : 'live-overview'}>
    {profile ? <header className="home-welcome">
      <div className="home-welcome-copy">
        <h1>Welcome, {profile.name.trim() || 'student'}</h1>
        <p>{[profile.campus && campusLabel(profile.campus, master), profile.batch && `Class of ${profile.batch}`].filter(Boolean).join(' · ')}</p>
        <div className="assistant-overview-actions">
          <a className="primary" href="/">Explore opportunities</a>
          <a className="secondary" href="/assistant">Open CampusConnect AI</a>
        </div>
      </div>
      <CareersPhoto className="home-welcome-photo" />
    </header>
      : <div className="staff-overview-heading"><PageHeader title="Placement overview" description="Recent opportunities and recorded engagement."
        action={<div className="assistant-overview-actions">
          {canCreate && <a className="primary" href="/tnp/jobs/new">Create opportunity</a>}
          <a className={canCreate ? 'secondary' : 'primary'} href="/tnp/assistant">Open CampusConnect AI</a>
        </div>} /></div>}
    {error && <Notice error action={<button className="secondary" onClick={() => {
      setError(false); setAttempt(value => value + 1);
    }}>Try again</button>}>The overview couldn’t load.</Notice>}
    {!data && !error && <div className="panel"><BrandLoading busy label="Loading overview" /></div>}
    {data && (profile ? <>
      <div className="home-shortcuts" aria-label="Job activity">
        {([
          ['Open opportunities', '/', open.length, jobLimit],
          ['Eligible opportunities', '/?eligible=1', recommended.length, jobLimit],
          ['Interested jobs', '/opportunities', data.interests, 20],
          ['Saved jobs', '/saved', data.saved, 20],
        ] as const).map(([label, href, count, cap]) => <a className="panel home-shortcut" key={label} href={href}>
          <span>{label}</span><strong>{count}{!href.startsWith('/?') && href !== '/' && cap === count ? '+' : ''}</strong>
          {href.startsWith('/?') || href === '/' ? <small>From the latest {jobLimit} postings</small> : null}
        </a>)}
      </div>
      <div className="live-overview-columns home-content"><div className="home-feed"><section aria-labelledby="home-recommended">
        <h2 id="home-recommended">Recommended for you</h2>
        <HomeJobs jobs={recommended.slice(0, 2)} profile={profile} />
      </section><section aria-labelledby="home-recent">
        <h2 id="home-recent">Recently added</h2>
        <HomeJobs jobs={data.jobs.slice(0, 2)} profile={profile} />
      </section></div><aside className="panel live-deadlines home-deadlines"><h2>Upcoming deadlines</h2>
        {closing.length ? <ul>{closing.map(job => <li key={job.token}><a href={`/j/${job.token}`}>
          <span><strong>{job.title}</strong><small>{job.company}</small></span>
          <time dateTime={job.deadlineAt}>{formatDeadline(job.deadlineAt!)}</time></a></li>)}</ul>
        : <p>No recent jobs close in the next three days.</p>}
      </aside></div>
    </> : <>
      <Metrics values={[[ 'Recent opportunities', data.jobs.length ], ['Open opportunities', open.length],
        ['Closing within three days', closing.length], ...(canReport ? [
          ['Interests loaded', data.interests], ['Company link accesses loaded', data.links],
        ] as [string, number][] : [])]} />
      <div className="live-overview-columns">
        {canReport && <section className="panel live-charts"><h2>Opportunity engagement</h2>
          <p>Latest {data.tracked} opportunities · up to 20 records per metric per opportunity</p>
          {([['Interest registrations', data.interests], ['Company link accesses', data.links]] as const).map(([label, count]) =>
            <div key={label}><span>{label}</span><strong>{count}</strong>
              <meter aria-label={label} max={Math.max(1, data.tracked * 20)} value={count} /></div>)}
        </section>}
        <section className="panel live-charts"><h2>Open jobs by type</h2>
          {open.length ? [...new Set(open.map(job => job.type || 'Unspecified'))].map(type => {
            const count = open.filter(job => (job.type || 'Unspecified') === type).length;
            return <div key={type}><span>{type}</span><strong>{count}</strong><meter aria-label={type} max={open.length} value={count} /></div>;
          }) : <p>No open jobs in the latest {jobLimit} postings.</p>}
        </section>
      </div>
    </>)}
  </section>;
}

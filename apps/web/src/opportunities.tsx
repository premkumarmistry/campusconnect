import { useEffect, useState, type ReactNode } from 'react';
import { collection, doc, getDoc, getDocs, limit, orderBy, query, startAfter,
  type DocumentData, type QueryDocumentSnapshot } from 'firebase/firestore/lite';
import { ApplicationAccess } from './application-access';
import { JobBookmark } from './job-bookmark';
import { resolveJobShareCode } from './job-share';
import type { Identity } from './firebase';
import { formatDeadline, type Job } from './jobs';
import { BrandLoading, CareersPhoto, EmptyState, Notice } from './ui';
import { academicSeed, campusId, campusLabel, useAcademicMaster, type AcademicMaster } from './academic-master';

type StudentEligibility = { campus?: string; batch: number };

export function matchesEligibility(job: Job, profile: StudentEligibility, master: AcademicMaster = academicSeed) {
  const campuses = jobCampuses(job);
  const selected = campusId(profile.campus, master);
  return (!campuses.length || Boolean(selected && campuses.some(campus => campusId(campus, master) === selected))) &&
    (!job.batch || job.batch === profile.batch);
}

function jobCampuses(job: Job) {
  return job.eligibleCampuses?.length ? job.eligibleCampuses : job.eligibleCampus ? [job.eligibleCampus] : [];
}
export function Explore({ listings, pagination, profile }: {
  listings: Job[]; pagination?: ReactNode; profile?: StudentEligibility;
}) {
  const { master } = useAcademicMaster();
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [branch, setBranch] = useState('');
  const [batch, setBatch] = useState('');
  const [sort, setSort] = useState('newest');
  const [showFilters, setShowFilters] = useState(false);
  const [eligibleOnly, setEligibleOnly] = useState(() => new URLSearchParams(location.search).get('eligible') === '1');
  const [view, setView] = useState<'table' | 'cards'>('table');
  const branches = [...new Set(listings.flatMap((job) => job.branches))].sort();
  const types = [...new Set(listings.map((job) => job.type).filter(Boolean))].sort();
  const batches = [...new Set(listings.flatMap((job) => job.batch === undefined ? [] : [job.batch]))].sort();

  const searchTerms = query.toLowerCase().trim().split(/\s+/);
  const results = listings.filter((job) => {
    const text = [job.title, job.company, job.location].join(' ').toLowerCase();
    return searchTerms.every((term) => text.includes(term))
      && (!type || job.type === type)
      && (!branch || job.branches.includes(branch))
      && (!eligibleOnly || !profile || matchesEligibility(job, profile, master))
      && (!batch || String(job.batch) === batch);
  }).sort((first, second) => sort === 'deadline'
    ? (first.deadlineAt ? Date.parse(first.deadlineAt) : Number.MAX_SAFE_INTEGER)
      - (second.deadlineAt ? Date.parse(second.deadlineAt) : Number.MAX_SAFE_INTEGER)
    : Date.parse(second.publishedAt) - Date.parse(first.publishedAt));

  function clearFilters() {
    setQuery('');
    setType('');
    setBranch('');
    setBatch('');
    setEligibleOnly(false);
  }

  return (
    <>
      <section className="explore-hero">
      <div className="explore-intro"><h1>Explore opportunities</h1>
        <p>Find jobs and internships shared by your placement cell.</p>
        {profile && <a className="primary" href="/assistant">Open CampusConnect AI</a>}
      </div>
      <div className="explore-search-panel"><CareersPhoto className="explore-photo" />
      <label className="discovery-search">Search opportunities
        <input type="search" placeholder="Search by company, role, or location…" value={query}
          onChange={(event) => setQuery(event.target.value)} />
      </label></div>
      </section>
      <header className="results-heading discovery-heading">
        <div><h2>Job listings</h2>
          <p aria-live="polite">{results.length} {results.length === 1 ? 'opportunity' : 'opportunities'}</p></div>
        <div className="account-actions">
        <label className="sort">View
          <select value={view} onChange={event => setView(event.target.value === 'cards' ? 'cards' : 'table')}>
            <option value="table">Table</option><option value="cards">Cards</option>
          </select>
        </label>
        <label className="sort">Sort by
          <select value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="newest">Latest posted</option>
            <option value="deadline">Earliest deadline</option>
          </select>
        </label>
        </div>
      </header>
      <div className="workspace">
        <aside className="filters" aria-labelledby="filters-title">
          <div className="filter-heading">
            <h2 id="filters-title">Filters</h2>
            <button type="button" className="secondary mobile-filter-toggle" aria-expanded={showFilters}
              aria-controls="opportunity-filters" onClick={() => setShowFilters((value) => !value)}>
              {showFilters ? 'Hide filters' : 'Show filters'}
            </button>
            <button type="button" className="text-button" onClick={clearFilters}>Reset all</button>
          </div>
          <div id="opportunity-filters" className={showFilters ? 'filter-controls filter-controls--open' : 'filter-controls'}>
          {profile && <label className="eligible-toggle">Eligible jobs only
            <input type="checkbox" checked={eligibleOnly} onChange={(event) => setEligibleOnly(event.target.checked)} />
          </label>}
          <label>Opportunity type
            <select value={type} onChange={(event) => setType(event.target.value)}>
              <option value="">All types</option>
              {types.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          {branches.length > 0 && <label>Branch
            <select value={branch} onChange={(event) => setBranch(event.target.value)}>
              <option value="">All branches</option>
              {branches.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>}
          {batches.length > 0 && <label>Graduation year
            <select value={batch} onChange={(event) => setBatch(event.target.value)}>
              <option value="">All years</option>
              {batches.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>}
          </div>
        </aside>
        <section className="results" aria-label="Opportunities">
          {results.length === 0 && <EmptyState title={listings.length
            ? 'No opportunities match your search and filters.'
            : 'No jobs have been published yet.'}
            action={listings.length > 0 ? <button className="secondary" onClick={clearFilters}>Clear filters</button> : undefined} />}
          {view === 'table' && results.length > 0 ? <div className="records-scroll"><table className="records-table">
            <thead><tr><th scope="col">Opportunity</th><th scope="col">Type</th><th scope="col">Deadline</th>
              {profile && <th scope="col">Eligibility</th>}</tr></thead>
            <tbody>{results.map(job => <tr key={job.token}><td><a href={`/j/${job.token}`}>{job.title}</a>
              <p className="metadata">{[job.company, job.location].filter(Boolean).join(' · ')}</p></td>
              <td>{job.type || '—'}</td><td>{job.closed ? 'Closed' : job.deadlineAt ? formatDeadline(job.deadlineAt) : '—'}</td>
              {profile && <td><span className={'tag ' + (matchesEligibility(job, profile, master) ? 'tag--eligible' : 'tag--neutral')}>{matchesEligibility(job, profile, master) ? 'Eligible' : 'Criteria apply'}</span></td>}</tr>)}</tbody>
          </table></div> : view === 'cards' && <ul className="job-list">
            {results.map((job) => <JobCard key={job.token} job={job}
              eligible={profile ? matchesEligibility(job, profile, master) : undefined} />)}
          </ul>}
          {pagination}
        </section>
      </div>
    </>
  );
}

export function JobCard({ job, eligible }: { job: Job; eligible?: boolean }) {
  const { master } = useAcademicMaster();
  const eligibility = [jobCampuses(job).map(value => campusLabel(value, master)).join(' / '),
    job.branches.join(' / '), job.batch && `${job.batch} batch`].filter(Boolean).join(' · ');
  return <li className="panel job-card">
    <div className="job-card-heading">
      <span className="company-mark" aria-hidden="true">{job.company.slice(0, 1).toUpperCase()}</span>
      <div>
        <h2>{job.title}</h2>
        <p className="metadata">{[job.company, job.location].filter(Boolean).join(' · ')}</p>
      </div>
    </div>
    <div className="job-card-tags">
      {eligible !== undefined && <span className={eligible ? 'tag tag--eligible' : 'tag tag--neutral'}>{eligible ? 'Eligible' : 'Eligibility criteria apply'}</span>}
      {job.type && <span className="tag tag--neutral">{job.type}</span>}
    </div>
    {job.description && <p className="job-card-summary">{job.description}</p>}
    <div className="card-footer">
      <div className="job-card-facts">
        {eligibility && <span>{eligibility}</span>}
        {job.closed ? <span>Applications closed</span> : job.deadlineAt && <span>Closes {formatDeadline(job.deadlineAt)}</span>}
      </div>
      <a className="secondary" href={`/j/${job.token}`} aria-label={`View ${job.title}`}>View details <span aria-hidden="true">→</span></a>
    </div>
  </li>;
}

type JobAccess = { identity: Identity; collegeId: string; profile: StudentEligibility };

export function JobDetail({ job, access }: { job: Job; access?: JobAccess }) {
  const { master } = useAcademicMaster();
  const eligible = !access || matchesEligibility(job, access.profile, master);
  const campuses = jobCampuses(job);
  return (
    <article className="job-detail">
      <section className="panel job-detail-content">
      <div className="job-detail-heading">
      <div>
      <p className="company">{job.company}</p>
      <h1>{job.title}</h1>
      {(job.type || job.location) && <p className="metadata">{[job.type, job.location].filter(Boolean).join(' · ')}</p>}
      </div>
      {access && <JobBookmark identity={access.identity} collegeId={access.collegeId} jobId={job.token} />}
      </div>
      {job.description && <><h2>About the role</h2><p className="job-summary">{job.description}</p></>}
      </section>
      <aside className="panel job-detail-sidebar" aria-label="Eligibility and application">
      <h2>Application details</h2>
      {(campuses.length > 0 || job.branches.length > 0 || job.batch || job.deadlineAt || job.minimumCgpa !== undefined) && <dl>
        {campuses.length > 0 && <><dt>{campuses.length === 1 ? 'Campus' : 'Campuses'}</dt>
          <dd>{campuses.map(value => campusLabel(value, master)).join(', ')}</dd></>}
        {job.branches.length > 0 && <><dt>Branches</dt><dd>{job.branches.join(', ')}</dd></>}
        {job.batch && <><dt>Graduation year</dt><dd>{job.batch}</dd></>}
        {job.minimumCgpa !== undefined && <><dt>Minimum CGPA</dt><dd>{job.minimumCgpa}</dd></>}
        {job.deadlineAt && <><dt>Deadline</dt><dd>{formatDeadline(job.deadlineAt)} (India time)</dd></>}
      </dl>}
      {access && (job.closed ? <p className="job-link-status">Applications are closed.</p> : !eligible
        ? <p className="job-link-status">Your profile does not match this posting’s campus or graduation year requirements.</p> : !job.applicationEnabled
        ? <p className="job-link-status">This posting is being updated. Check back to record interest.</p>
        : <ApplicationAccess identity={access.identity} collegeId={access.collegeId}
            jobId={job.token} deadlineAt={job.deadlineAt} />)}
      </aside>
    </article>
  );
}

export function DetailPage({ job, access }: { job?: Job; access?: JobAccess }) {
  return (
    <>
      <a className="back" href="/">← Back to opportunities</a>
      {job ? <JobDetail job={job} access={access} /> : (
        <section className="panel detail">
          <h1>Page not found</h1>
          <p>Check the link or return to Explore.</p>
        </section>
      )}
    </>
  );

}

export function publishedJob(token: string, data: DocumentData): Job {
  const deadline = data.deadline ? `${data.deadline}T23:59:59.999+05:30` : undefined;
  return {
    token, company: data.company, title: data.title, type: data.jobType, location: data.location,
    eligibleCampus: data.eligibleCampus || undefined,
    eligibleCampuses: Array.isArray(data.eligibleCampuses) ? data.eligibleCampuses : undefined,
    batch: data.eligibleYear ? Number(data.eligibleYear) : undefined,
    branches: [], deadlineAt: deadline && Number.isFinite(Date.parse(deadline)) ? deadline : undefined,
    publishedAt: data.publishedAt.toDate().toISOString(), description: data.summary,
    applicationEnabled: data.applicationEnabled === true,
    closed: Boolean(data.closedAt),
  };
}

export function PublishedJobs({ identity, collegeId, token, profile }: JobAccess & { token?: string }) {
  const pageSize = 25;
  const [listings, setListings] = useState<Job[]>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(true);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot>();
  const [request, setRequest] = useState<{ after?: QueryDocumentSnapshot }>({});

  useEffect(() => {
    let current = true;
    const jobsRef = collection(identity.db, 'colleges', collegeId, 'publishedJobs');
    const page = token
      ? resolveJobShareCode(identity, collegeId, token).then(async id => {
          if (!id) return [];
          const snapshot = await getDoc(doc(jobsRef, id));
          return snapshot.exists() ? [snapshot] : [];
        })
      : getDocs(query(jobsRef, orderBy('publishedAt', 'desc'), limit(pageSize),
          ...(request.after ? [startAfter(request.after)] : []))).then(({ docs }) => docs);
    void page.then((docs) => {
      if (!current) return;
      const result = docs.map((item) => publishedJob(item.id, item.data()));
      setListings((previous) => request.after ? [...(previous ?? []), ...result] : result);
      setCursor(!token && docs.length === pageSize ? docs.at(-1) : undefined);
    }).catch(() => {
      if (current) setError(true);
    }).finally(() => {
      if (current) setBusy(false);
    });
    return () => { current = false; };
  }, [identity, collegeId, token, request]);

  function load(after?: QueryDocumentSnapshot) {
    setBusy(true);
    setError(false);
    setRequest({ after });
  }

  if (error && !listings) return <section className="panel detail"><p role="alert">Could not load opportunities.</p>
    <button className="text-button" onClick={() => load()}>Try again</button></section>;
  if (!listings) return <BrandLoading busy label="Loading opportunities" />;
  if (token) return <DetailPage job={listings[0]} access={{ identity, collegeId, profile }} />;
  return <Explore listings={listings} profile={profile} pagination={cursor && <div className="account-actions">
    {error && <p role="alert">Could not load more opportunities.</p>}
    <BrandLoading busy={busy} compact label="Loading more opportunities" />
    <button className="secondary" type="button" disabled={busy} onClick={() => load(cursor)}>
      {error ? 'Try again' : 'Load more opportunities'}
    </button>
  </div>} />;
}


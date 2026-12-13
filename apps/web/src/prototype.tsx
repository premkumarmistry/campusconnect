import { useEffect, useState, type FormEvent } from 'react';
import { CareersPhoto, PortalBrand } from './ui';
import './prototype.css';

type Job = { id: string; company: string; title: string; location: string; type: string; mode: string;
  degree: string; cgpa: string; deadline: string; skills: string; summary: string; salary?: string;
  status: 'Draft' | 'Published' | 'Archived'; posted?: string };
type Activity = { interested: string; opened?: string };
const date = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const samples: Job[] = [
  { id: 'fieldwork', company: 'Fieldwork Studio', title: 'Product Design Intern', location: 'Mumbai', type: 'Internship', mode: 'Hybrid', degree: 'B.Des', cgpa: '7', deadline: date(2), skills: 'Figma, user research', summary: 'Help translate interviews into wireframes and test prototypes with the product team.', salary: '₹20,000/month', status: 'Published', posted: date(-1) },
  { id: 'estuary', company: 'Estuary Labs', title: 'Junior Software Engineer', location: 'Pune', type: 'Full-time', mode: 'Onsite', degree: 'B.Tech', cgpa: '7.5', deadline: date(12), skills: 'React, TypeScript', summary: 'Build internal tools, add automated tests and review changes alongside a mentor.', status: 'Published', posted: date(-2) },
  { id: 'daybreak', company: 'Daybreak Research', title: 'Data Operations Intern', location: 'Remote', type: 'Internship', mode: 'Remote', degree: '', cgpa: '', deadline: date(8), skills: 'SQL, spreadsheets', summary: 'Clean incoming data sets and help the research team document quality checks.', status: 'Published', posted: date(-3) },
];
const blank: Job = { id: '', company: '', title: '', location: '', type: '', mode: '', degree: '', cgpa: '', deadline: '', skills: '', summary: '', status: 'Draft' };
const initialProfile = { name: 'Aarya Patil', email: 'aarya@example.edu', mobile: '9876543210', enrollment: 'DEMO-024', degree: 'B.Tech',
  department: 'Computer Science', specialization: '', year: String(new Date().getFullYear() + 1), cgpa: '8.3', pg: '', backlogs: '0',
  skills: 'React, SQL', linkedin: '', github: '', categories: '', locations: '', resume: '' };
const profileSteps = [
  { title: 'Personal information', keys: ['name', 'email', 'mobile', 'enrollment'] },
  { title: 'Academic information', keys: ['degree', 'department', 'specialization', 'year', 'cgpa', 'pg', 'backlogs'] },
  { title: 'Professional information', keys: ['skills', 'linkedin', 'github', 'categories', 'locations', 'resume'] },
  { title: 'Review profile', keys: [] },
] as const;
const labels: Record<keyof typeof initialProfile, string> = { name:'Full name', email:'College email', mobile:'Mobile number',
  enrollment:'Enrollment number', degree:'Degree', department:'Department', specialization:'Specialization', year:'Graduation year',
  cgpa:'UG CGPA', pg:'PG CGPA', backlogs:'Active backlogs', skills:'Technical skills', linkedin:'LinkedIn profile', github:'GitHub profile',
  categories:'Preferred job categories', locations:'Preferred locations', resume:'Resume' };
const required = ['name', 'email', 'mobile', 'enrollment', 'degree', 'department', 'year', 'cgpa', 'backlogs', 'skills', 'resume'] as const;

export default function Prototype() {
  const [role, setRole] = useState<'student' | 'tnp' | null>(null);
  const [page, setPage] = useState('Overview');
  const [selected, setSelected] = useState(new URLSearchParams(location.search).get('job') ?? '');
  const [jobs, setJobs] = useState(samples);
  const [saved, setSaved] = useState<string[]>([]);
  const [activity, setActivity] = useState<Record<string, Activity>>({});
  const [profile, setProfile] = useState(initialProfile);
  const [ready, setReady] = useState(true);
  const [step, setStep] = useState(0);
  const [dark, setDark] = useState(false);
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [mode, setMode] = useState('');
  const [sort, setSort] = useState('latest');
  const [only, setOnly] = useState(false);
  const [filters, setFilters] = useState(false);
  const [status, setStatus] = useState('');
  const [draft, setDraft] = useState(blank);
  const [url, setUrl] = useState('');
  const [ad, setAd] = useState('');
  const [compact, setCompact] = useState(false);
  const [share, setShare] = useState<Job>();
  const [toast, setToast] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const eligible = (job: Job) => (!job.degree || job.degree.toLowerCase() === profile.degree.toLowerCase()) &&
    (!job.cgpa || Number(profile.cgpa) >= Number(job.cgpa));
  const open = jobs.filter(job => job.status === 'Published' && job.deadline >= date(0));
  const closing = open.filter(job => job.deadline <= date(3));
  const current = jobs.find(job => job.id === selected && (role === 'tnp' || job.status === 'Published'));
  const completion = Math.round(required.filter(key => profile[key].trim()).length / required.length * 100);
  const visits = Object.values(activity).filter(item => item.opened).length;
  const link = (job: Job) => `${location.origin}/prototype?job=${encodeURIComponent(job.id)}`;
  const message = (job: Job) => `${job.company} is hiring for ${job.title}\nDeadline: ${job.deadline}\n${link(job)}`;
  const go = (destination: string) => {
    setPage(destination);
    setStatus('');
    setQuery('');
    setFilters(false);
    window.scrollTo(0, 0);
  };
  const detail = (job: Job) => { setSelected(job.id); go('Details'); };
  const toggleSave = (id: string) => setSaved(previous => previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id]);
  const notify = (value: string) => setToast(value);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(''), 3800);
    return () => window.clearTimeout(id);
  }, [toast]);
  async function copy(text: string) {
    try { await navigator.clipboard.writeText(text); notify('Copied to clipboard.'); }
    catch { notify('Clipboard unavailable. Select and copy the link in the share panel.'); }
  }
  function signIn(next: 'student' | 'tnp', onboard = false) {
    setRole(next);
    if (onboard) { setReady(false); setProfile({ ...initialProfile, name: '', email: '', resume: '' }); setStep(0); go('Profile'); }
    else go(next === 'student' && selected ? 'Details' : 'Overview');
  }
  function edit(job: Job = blank) {
    setDraft(job); setUrl(''); setAd(''); go('Create');
  }
  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const isDraft = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'draft';
    const next: Job = { ...draft, id: draft.id || crypto.randomUUID().slice(0, 8), status: isDraft ? 'Draft' : 'Published',
      posted: isDraft ? draft.posted : draft.posted || date(0) };
    setJobs(previous => [next, ...previous.filter(job => job.id !== next.id)]);
    go('Job management');
    if (!isDraft) setShare(next);
    notify(isDraft ? 'Draft saved.' : 'Opportunity published in this demo.');
  }
  function extract() {
    const fields: Partial<Job> = {};
    for (const line of ad.split('\n')) {
      const match = line.match(/^\s*([\w ]+)\s*:\s*(.+)$/);
      if (!match) continue;
      const aliases: Partial<Record<string, Exclude<keyof Job, 'status' | 'id'>>> = {
        company:'company', role:'title', title:'title', location:'location', type:'type', mode:'mode',
        skills:'skills', deadline:'deadline', salary:'salary', description:'summary', degree:'degree', cgpa:'cgpa',
      };
      const key = aliases[match[1].trim().toLowerCase()];
      if (key && (key !== 'deadline' || /^\d{4}-\d{2}-\d{2}$/.test(match[2].trim()))) fields[key] = match[2].trim();
    }
    setDraft(previous => ({ ...previous, ...fields }));
    notify(Object.keys(fields).length ? 'Review the extracted fields before publishing.' : 'Use labels such as Company, Role, or Skills.');
  }
  function exportCsv() {
    const header = ['Student', 'Department', 'Job', 'Interest registered', 'Company link accessed', 'Application'];
    const rows = reportRows.map(job => [profile.name, profile.department, job.title, activity[job.id].interested, activity[job.id].opened || '', 'Not verified']);
    const anchor = document.createElement('a');
    const csv = [header, ...rows].map(row => row.map(cell => `"${(/^[=+@\-\t\r\n]/.test(cell) ? "'" : '') + cell.replaceAll('"', '""')}"`).join(',')).join('\r\n');
    anchor.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); anchor.download = 'campusconnect-demo.csv';
    anchor.click(); const href = anchor.href; window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  const reportRows = jobs.filter(job => activity[job.id] && (!status || job.id === status));
  const listed = open.filter(job => [job.company, job.title, job.skills, job.location].join(' ').toLowerCase().includes(query.trim().toLowerCase()) &&
    (!type || job.type === type) && (!mode || job.mode === mode) && (!only || eligible(job)))
    .sort((a,b) => sort === 'deadline' ? a.deadline.localeCompare(b.deadline) : sort === 'relevance' ? Number(eligible(b)) - Number(eligible(a)) :
      (b.posted || '').localeCompare(a.posted || ''));
  const title = (heading: string, note?: string) => <header className="px-heading"><h1>{heading}</h1>{note && <p>{note}</p>}</header>;
  const card = (job: Job, preview = false) => <article className="px-card" key={job.id}>
    <div className="px-company"><span aria-hidden>{job.company.slice(0, 1) || '–'}</span><div><strong>{job.title || 'Job title'}</strong><p>{job.company || 'Company'}{job.location && ` · ${job.location}`}</p></div>
      {!preview && <button className="px-quiet" type="button" aria-pressed={saved.includes(job.id)} aria-label={saved.includes(job.id) ? 'Remove bookmark' : 'Bookmark job'} onClick={() => toggleSave(job.id)}>{saved.includes(job.id) ? '★' : '☆'}</button>}</div>
    <div className="px-tags">{[job.type, job.mode, job.salary].filter(Boolean).map(item => <span key={item}>{item}</span>)}
      {!preview && eligible(job) && <span className="px-green">Eligible</span>}
      {!preview && closing.includes(job) && <span className="px-red">Closing soon</span>}</div>
    {job.skills && <p>{job.skills}</p>}
    {(job.degree || job.cgpa) && <p>{[job.degree, job.cgpa && `CGPA ${job.cgpa}+`].filter(Boolean).join(' · ')}</p>}
    <footer>{job.deadline && <small>Closes {job.deadline}</small>}{!preview && <button onClick={() => detail(job)}>View details</button>}</footer>
  </article>;
  const stats = (values: [string, number][]) => <dl className="px-stats">{values.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
  const nav = role === 'student' ? ['Overview', 'Explore', 'Saved', 'Activity', 'Profile'] : ['Overview', 'Job management', 'Create', 'Interest records'];

  return <div className={`px ${dark ? 'px-dark' : ''}`}>
    <div className="px-demo">Interactive prototype · Sample data only · Changes reset on reload</div>
    {!role ? <div className="px-auth">
      <aside><PortalBrand href="/prototype" /><div className="px-auth-story"><h1>Your next opportunity starts here.</h1>
        <p>Explore off-campus opportunities from your placement cell.</p></div><CareersPhoto className="px-photo" /></aside>
      <section>{title('Explore CampusConnect', selected ? 'Open the student demo to return to the shared job.' : 'Choose the workspace you’d like to try.')}
        <div className="px-role-list">
          <button type="button" onClick={() => signIn('student')}><span><strong>Open student demo</strong><small>Explore jobs, save listings and track interest</small></span><span aria-hidden="true">→</span></button>
          <button type="button" onClick={() => signIn('tnp')}><span><strong>Open TNP demo</strong><small>Publish opportunities and review engagement</small></span><span aria-hidden="true">→</span></button>
        </div>
        <details className="px-signin-demo"><summary>Try the sign-in form</summary>
        <form className="px-fields" onSubmit={event => { event.preventDefault(); signIn('student'); }}>
          <label>College email<input type="email" placeholder="you@example.edu" required /></label>
          <label>Password<input type="password" placeholder="Demo password" required /></label>
          <button type="submit">Sign in as student</button>
        </form>
        </details>
        <div className="px-actions">
          <button className="px-quiet" onClick={() => signIn('student', true)}>Try student registration</button></div>
      </section>
    </div> : <div className={`px-shell ${collapsed ? 'px-collapsed' : ''}`}>
      <aside className="px-rail"><PortalBrand href="/prototype" /><nav aria-label={role === 'student' ? 'Student portal' : 'TNP portal'}>
        {nav.map(item => <button key={item} aria-current={item === page ? 'page' : undefined} onClick={() => item === 'Create' ? edit() : go(item)}>{item}</button>)}
      </nav></aside>
      <div className="px-workspace"><header className="px-top">
        <button className="px-quiet px-collapse-toggle" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>{collapsed ? 'Show' : 'Hide'} menu</button>
        <strong>{role === 'student' ? 'Student portal' : 'TNP workspace'}</strong>
        <button className="px-quiet" onClick={() => setDark(!dark)}>{dark ? 'Light' : 'Dark'} mode</button>
        <button className="px-quiet" onClick={() => { setRole(null); setToast(''); }}>Sign out</button>
      </header>
      <main className="px-main" key={page}>
        {role === 'student' && !ready && page !== 'Profile' ? <>
          {title('Complete your profile', 'Finish onboarding to explore jobs and record interest.')}
          <button onClick={() => go('Profile')}>Continue onboarding</button>
        </> : <>
        {page === 'Overview' && (role === 'student' ? <>
          <section className="px-welcome">
            <div>{title(`Welcome, ${profile.name.split(' ')[0] || 'student'}`, 'Discover opportunities that fit your profile.')}
              <button onClick={() => go('Explore')}>Explore opportunities <span aria-hidden="true">→</span></button>
            </div>
            <CareersPhoto className="px-welcome-photo" />
          </section>
          {stats([['Available opportunities', open.length], ['Eligible jobs', open.filter(eligible).length], ['Interested jobs', Object.keys(activity).length], ['Saved jobs', saved.length]])}
          <div className="px-overview-columns"><section>
          <h2>Recommended opportunities</h2><div className="px-grid">{open.filter(eligible).length ? open.filter(eligible).slice(0, 2).map(job => card(job)) : <p>No current jobs match this profile.</p>}</div>
          <h2>Recently added</h2><div className="px-grid">{open.slice(0, 2).map(job => card(job))}</div>
          </section><aside className="px-panel px-deadlines"><h2>Upcoming deadlines</h2>
            {closing.length ? <ul>{closing.map(job => <li key={job.id}><button type="button" className="px-quiet" onClick={() => detail(job)}>
              <span><strong>{job.title}</strong><small>{job.company}</small></span><time dateTime={job.deadline}>{new Date(job.deadline + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</time>
            </button></li>)}</ul> : <p>No jobs close in the next three days.</p>}
          </aside></div>
        </> : <>
          <div className="px-section-head">{title('Placement overview', 'Activity generated during this prototype session.')}
            <button onClick={() => edit()}>Create opportunity <span aria-hidden="true">＋</span></button></div>
          {stats([['Sample students', 1], ['Active opportunities', open.length], ['Total interests', Object.keys(activity).length], ['Company link accesses', visits], ['Expiring opportunities', closing.length]])}
          <div className="px-overview-columns"><section className="px-panel px-analytics"><h2>Opportunity engagement</h2>
            {([['Interest registered', Object.keys(activity).length], ['Company link accessed', visits]] as const).map(([label, count]) =>
              <div className="px-chart-row" key={label}><div><span>{label}</span><strong>{count}</strong></div>
                <meter aria-label={label} min={0} max={Math.max(1, open.length, count)} value={count} /></div>)}</section>
          <section className="px-panel px-analytics"><h2>Job categories</h2>{[...new Set(open.map(job => job.type))].filter(Boolean).map(category => {
            const count = open.filter(job => job.type === category).length;
            return <div className="px-chart-row" key={category}><div><span>{category}</span><strong>{count}</strong></div>
              <meter aria-label={category} min={0} max={open.length} value={count} /></div>;
          })}</section></div>
          <h2>Recent student activity</h2>{Object.entries(activity).length ? Object.entries(activity).map(([id, entry]) =>
            <p key={id}>{jobs.find(job => job.id === id)?.title} · {new Date(entry.interested).toLocaleString()}</p>) : <p>No activity in this session yet.</p>}
        </>)}
        {page === 'Explore' && <>
          {title('Explore jobs', `${listed.length} opportunities match your filters.`)}
          <label className="px-search">Search opportunities<input type="search" placeholder="Company, role, skill, or location" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <button className="px-filter-button" onClick={() => setFilters(!filters)} aria-expanded={filters}>Filters</button>
          <div className="px-discovery"><aside className={`px-panel px-filters ${filters ? 'px-filters-open' : ''}`}>
            <h2>Filters</h2><label>Job type<select value={type} onChange={event => setType(event.target.value)}><option value="">All types</option><option>Internship</option><option>Full-time</option></select></label>
            <label>Work mode<select value={mode} onChange={event => setMode(event.target.value)}><option value="">Any mode</option><option>Remote</option><option>Hybrid</option><option>Onsite</option></select></label>
            <label><input type="checkbox" checked={only} onChange={event => setOnly(event.target.checked)} /> Eligible jobs only</label>
            <label>Sort<select value={sort} onChange={event => setSort(event.target.value)}><option value="latest">Latest</option><option value="relevance">Relevance</option><option value="deadline">Deadline</option></select></label>
            <button className="px-filter-button" onClick={() => setFilters(false)}>Show results</button>
          </aside><div className="px-grid">{listed.length ? listed.map(job => card(job)) : <p>No matches. Broaden your filters.</p>}</div></div>
        </>}
        {page === 'Details' && (current ? <>
          {title(current.title, current.company)}
          <div className="px-grid px-details"><section className="px-panel"><h2>About the role</h2><p>{current.summary || 'No description provided.'}</p>
            {current.skills && <><h2>Required skills</h2><p>{current.skills}</p></>}
            <h2>Eligibility</h2><p>{[current.degree, current.cgpa && `Minimum CGPA ${current.cgpa}`].filter(Boolean).join(' · ') || 'No criteria specified.'}</p></section>
            <aside className="px-panel px-sticky"><h2>Application summary</h2><p>Deadline {current.deadline || 'not specified'}</p>
              <p>{eligible(current) ? 'Your profile matches the eligibility criteria.' : 'Your profile does not match the eligibility criteria.'}</p>
              <p>{profile.name} · {profile.degree}</p>
              {role === 'student' && (current.deadline < date(0) ? <p>Applications are closed.</p> : activity[current.id] ? <>
                <p className="px-success" role="status">Your interest has been recorded.</p>
                <button onClick={() => { setActivity(prev => ({ ...prev, [current.id]: { ...prev[current.id], opened: prev[current.id].opened || new Date().toISOString() } })); notify('Company link access simulated.'); }}>
                  Continue to Company Website</button><p className="px-meta">In this demo, link access is simulated. On the live portal, submit your application with the employer.</p>
              </> : <><p>The company link unlocks when you register interest with your saved profile.</p><button disabled={!eligible(current)} onClick={() => {
                setActivity(prev => ({ ...prev, [current.id]: { interested: new Date().toISOString() } })); notify('Interest registered.');
              }}>Interested</button></>)}
              <div className="px-actions">{role === 'student' && <button className="px-quiet" onClick={() => toggleSave(current.id)}>{saved.includes(current.id) ? 'Remove bookmark' : 'Save job'}</button>}
                <button className="px-quiet" onClick={() => setShare(current)}>Share opportunity</button></div>
            </aside></div>
        </> : <>{title('Job unavailable', 'This smart link does not match an open demo posting.')}<button onClick={() => go('Explore')}>Explore jobs</button></>)}
        {page === 'Saved' && <>{title('Saved jobs')}<div className="px-grid">{saved.length ? jobs.filter(job => saved.includes(job.id)).map(job => card(job)) : <p>Bookmark a job from Explore to see it here.</p>}</div></>}
        {page === 'Activity' && <>{title('Interested jobs', 'Interest and company link access appear here.')}
          <ol className="px-timeline">{jobs.filter(job => activity[job.id]).map(job => <li key={job.id}>
            <button className="px-quiet" onClick={() => detail(job)}>{job.title}</button>
            <p>Interest registered · {new Date(activity[job.id].interested).toLocaleString()}</p>
            {activity[job.id].opened && <p>Company link accessed · {new Date(activity[job.id].opened!).toLocaleString()}</p>}
            <small>Application not verified</small>
          </li>)}</ol>{!Object.keys(activity).length && <p>Register interest in a job to start your timeline.</p>}</>}
        {page === 'Profile' && <>
          {title('Student profile', `${completion}% complete`)}
          <ol className="px-steps">{profileSteps.map(({ title: label }, index) => <li key={label}><button className="px-quiet" aria-current={step === index ? 'step' : undefined} onClick={() => setStep(index)}>{index + 1}. {label}</button></li>)}</ol>
          <section className="px-panel"><h2>{profileSteps[step].title}</h2>
            <div className="px-fields">{profileSteps[step].keys.map(key => <label key={key}>{labels[key]}{key === 'resume'
              ? <><input type="file" accept=".pdf" onChange={event => setProfile({ ...profile, resume: event.target.files?.[0]?.name || '' })} />{profile.resume}</>
              : <input value={profile[key]} onChange={event => setProfile({ ...profile, [key]: event.target.value })} />}</label>)}</div>
            {step === 3 && <dl className="px-review">{Object.entries(profile).filter(([, value]) => value).map(([key,value]) =>
              <div key={key}><dt>{labels[key as keyof typeof profile]}</dt><dd>{value}</dd></div>)}</dl>}
            <div className="px-actions">{step > 0 && <button className="px-quiet" onClick={() => setStep(step - 1)}>Back</button>}
              {step < 3 ? <button onClick={() => setStep(step + 1)}>Continue</button> : <button disabled={completion < 100} onClick={() => {
                setReady(true); notify('Profile saved in this demo.'); go(selected ? 'Details' : 'Overview');
              }}>Save profile</button>}</div>
          </section>
        </>}
        {page === 'Create' && <>
          {title(draft.id ? 'Edit opportunity' : 'Create opportunity', 'Paste a job advertisement or enter the details manually.')}
          <div className="px-grid px-details"><form className="px-panel px-fields" onSubmit={publish}>
            <label>Employer application URL<input type="url" value={url} onChange={event => setUrl(event.target.value)} /></label>
            <label>Job advertisement<textarea rows={4} value={ad} onChange={event => setAd(event.target.value)} /></label>
            <button className="px-quiet" type="button" onClick={extract}>Extract job details</button>
            {([['company','Company'], ['title','Job title'], ['location','Location'], ['type','Job type'], ['mode','Work mode'],
              ['salary','Salary or stipend'], ['degree','Eligible degree'], ['cgpa','Minimum CGPA'], ['skills','Required skills'], ['deadline','Deadline']] as const)
              .map(([key,label]) => <label key={key}>{label}<input type={key === 'deadline' ? 'date' : 'text'} required={['company','title','deadline'].includes(key)}
                value={draft[key] || ''} onChange={event => setDraft({ ...draft, [key]: event.target.value })} /></label>)}
            <label>Description<textarea rows={4} value={draft.summary} onChange={event => setDraft({ ...draft, summary: event.target.value })} /></label>
            <div className="px-actions"><button value="draft" formNoValidate>Save as draft</button><button value="publish">Publish opportunity</button></div>
          </form><section className="px-panel px-sticky"><h2>Live job preview</h2>
            <button className="px-quiet" aria-pressed={compact} onClick={() => setCompact(!compact)}>{compact ? 'Desktop preview' : 'Mobile preview'}</button>
            <div className={compact ? 'px-compact' : undefined}>{card(draft, true)}</div></section></div>
        </>}
        {page === 'Job management' && <>
          {title('Job management')}<button onClick={() => edit()}>Create opportunity</button>
          <div className="px-actions"><label>Find a job<input value={query} onChange={event => setQuery(event.target.value)} /></label>
            <label>Status<select value={status} onChange={event => setStatus(event.target.value)}><option value="">All statuses</option>
              <option>Draft</option><option>Published</option><option>Expired</option><option>Archived</option></select></label></div>
          <div className="px-table"><table><thead><tr>{['Company','Job title','Published','Deadline','Interests','Link accesses','Status','Actions'].map(label => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>{jobs.filter(job => `${job.company} ${job.title}`.toLowerCase().includes(query.toLowerCase())).map(job => {
              const state = job.status === 'Published' && job.deadline < date(0) ? 'Expired' : job.status;
              if (status && status !== state) return null;
              return <tr key={job.id}><td>{job.company}</td><td>{job.title}</td><td>{job.posted || '—'}</td><td>{job.deadline || '—'}</td>
                <td>{activity[job.id] ? 1 : 0}</td><td>{activity[job.id]?.opened ? 1 : 0}</td><td>{state}</td><td className="px-row-actions">
                  <button className="px-quiet" onClick={() => edit(job)}>Edit</button><button className="px-quiet" onClick={() => detail(job)}>Preview</button>
                  {job.status === 'Published' && <button className="px-quiet" onClick={() => setShare(job)}>Share</button>}
                  {job.status !== 'Archived' && <button className="px-quiet" onClick={() => setJobs(previous => previous.map(item => item.id === job.id ? { ...item, status: 'Archived' } : item))}>Archive</button>}
                </td></tr>;
            })}</tbody></table></div>
        </>}
        {page === 'Interest records' && <>{title('Student interest records', 'Demo records distinguish interest from verified applications.')}
          <div className="px-actions"><label>Job<select value={status} onChange={event => setStatus(event.target.value)}><option value="">All jobs</option>
            {jobs.map(job => <option key={job.id} value={job.id}>{job.title}</option>)}</select></label><button disabled={!reportRows.length} onClick={exportCsv}>Export CSV</button></div>
          {reportRows.length ? <div className="px-table"><table><thead><tr>{['Student','Enrollment','Department','Degree','Graduation','CGPA','Job','Interest','Link access','Application'].map(label => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>{reportRows.map(job => <tr key={job.id}><td>{profile.name}</td><td>{profile.enrollment}</td><td>{profile.department}</td><td>{profile.degree}</td>
              <td>{profile.year}</td><td>{profile.cgpa}</td><td>{job.title}</td><td>{new Date(activity[job.id].interested).toLocaleString()}</td>
              <td>{activity[job.id].opened ? new Date(activity[job.id].opened!).toLocaleString() : '—'}</td><td>Not verified</td></tr>)}</tbody></table></div> : <p>No records for this selection.</p>}</>}
        </>}
      </main></div>
    </div>}
    {share && <div className="px-overlay"><section className="px-panel" role="dialog" aria-modal="true" aria-label="Share opportunity">
      <h2>{role === 'tnp' ? 'Share your opportunity' : 'Share opportunity'}</h2><p>{share.title} · {share.company}</p>
      <label>Smart link<input readOnly value={link(share)} onFocus={event => event.currentTarget.select()} /></label>
      <label>Message preview<textarea readOnly value={message(share)} rows={3} /></label>
      <div className="px-actions"><button onClick={() => void copy(link(share))}>Copy link</button><button className="px-quiet" onClick={() => void copy(message(share))}>Copy message</button>
        <button className="px-quiet" onClick={() => setShare(undefined)} autoFocus>Done</button></div>
    </section></div>}
    {toast && <div className="px-toast" role="status">{toast}</div>}
  </div>;
}

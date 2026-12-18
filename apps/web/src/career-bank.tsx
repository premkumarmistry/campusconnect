import { useEffect, useRef, useState, type FormEvent } from 'react';
import { careerCall as call, encodePdf } from './resume-client';
import { ResumeReview } from './resume-review';
import { ResumeTemplates } from './resume-templates';
import './ojt.css';
import { academicOptions, activeAcademic, academicYears, campusLabel, findAcademic, useAcademicMaster } from './academic-master';
import type { Identity } from './firebase';
import { BrandLoading, Notice, PageHeader } from './ui';
import './career-bank.css';

type Fields = Record<string, string>;
type Version = { id: string; title: string; size: number; version: number; modified: number };
type Career = Record<string, unknown> & { consent?: boolean; versions?: Version[]; history?: number[];
  latestReview?: { version: string; id: string; outcome: string; reviewerName: string; date: number; count: number; summary: string } };
export type CareerStudent = {
  id: string; base: Record<string, string | number>; career: Career; primary?: Version; versions: Version[];
  legacy: boolean; completion: number; notes?: string; placement?: string; updated?: number;
  verifiedFields?: string[];
  resumeReview?: { status: string; reviewer: string };
  requests?: { message: string; date: number }[];
};
type FileResult = { content: string; filename: string; success?: number; skipped?: number };
type List = { id: string; name: string; remarks: string; students: string[]; names?: Record<string, string> };
const sections = {
  skills: { label: 'Technical skills', fields: { name: 'Skill', category: 'Category', level: 'Proficiency' } },
  links: { label: 'Professional links', fields: { platform: 'Platform', url: 'Profile URL' } },
  certificates: { label: 'Certifications', fields: { name: 'Certification', issuer: 'Issuer', issued: 'Issue date', expires: 'Expiry date', credential: 'Credential ID', url: 'Verification URL' } },
  projects: { label: 'Projects', fields: { title: 'Project title', description: 'Description', technologies: 'Technologies', duration: 'Duration', repository: 'Repository URL', url: 'Demo URL', type: 'Individual or team', contribution: 'Your contribution' } },
  experience: { label: 'Experience', fields: { company: 'Company', position: 'Position', type: 'Employment type', start: 'Start date', end: 'End date', description: 'Description', skills: 'Skills used' } },
};
const options: Record<string, string[]> = {
  'skills.name': ['Python', 'Java', 'C++', 'JavaScript', 'TypeScript', 'SQL', 'React', 'Node.js', 'PostgreSQL', 'AWS', 'TensorFlow', 'Git', 'Communication'],
  'skills.category': ['Programming languages', 'Frameworks', 'Databases', 'Cloud technologies', 'AI and machine learning', 'Development tools', 'Soft skills', 'Other technical skills'],
  'skills.level': ['Beginner', 'Intermediate', 'Advanced'],
  'links.platform': ['LinkedIn', 'GitHub', 'Portfolio', 'LeetCode', 'HackerRank', 'Other'],
  'projects.type': ['Individual', 'Team'],
};
const academicFields = { department: 'Department', cgpa: 'CGPA', backlogs: 'Active backlogs', grade10: 'Class 10 percentage', grade12: 'Class 12 or Diploma percentage' };
const preferenceFields = { roles: 'Preferred roles', industries: 'Industries', locations: 'Preferred locations', internship: 'Available for internships', fullTime: 'Available full-time', relocate: 'Willing to relocate', higherStudies: 'Considering higher studies' };
const date = (value?: number) => value ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—';
const values = (career: Career, key: string) => (career[key] as Fields[] | undefined) ?? [];
const errorText = (error: unknown) => error instanceof Error && error.message !== 'internal'
  ? error.message : 'The Resume Bank could not complete this request. Try again or contact TNP.';

function openFile(file: FileResult, mime: string) {
  const binary = atob(file.content);
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

function downloadFile(file: FileResult) {
  const url = openFile(file, 'application/octet-stream');
  const link = document.createElement('a');
  link.href = url;
  link.download = file.filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function FilePreview({ file, close }: { file: FileResult; close: () => void }) {
  const [url, setUrl] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    const next = openFile(file, 'application/pdf');
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return <dialog ref={dialog} className="career-preview" aria-label="Resume preview" onCancel={close}>
    <div className="career-actions"><strong>{file.filename}</strong>
      <button className="secondary" onClick={() => downloadFile(file)}>Download</button>
      <button className="secondary" onClick={close} autoFocus>Close</button></div>
    {url && <iframe title="Resume PDF" src={url} />}
  </dialog>;
}

function Summary({ row }: { row: CareerStudent }) {
  const { master } = useAcademicMaster();
  const { base, career } = row;
  return <section className="panel career-panel">
    <h2>{base.name || base.email}</h2>
    <p>{[base.program, findAcademic(master.branches, String(base.branch || ''))?.label || base.branch,
      base.campus && campusLabel(String(base.campus), master)].filter(Boolean).join(' · ')}</p>
    <dl className="career-facts">{Object.entries({
      Email: base.email, Contact: base.contactNumber, Enrollment: base.eligibilityNumber,
      'Academic year': typeof base.semester === 'number' ? Math.ceil(base.semester / 2) : undefined,
      'Graduation year': base.batch, ...Object.fromEntries(Object.entries(academicFields).map(([key, label]) => [label, career[key]])),
    }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{String(value ?? '—')}</dd></div>)}</dl>
    {Boolean(career.summary) && <p>{String(career.summary)}</p>}
    {Object.entries(sections).map(([key, section]) => values(career, key).length > 0 && <div key={key}>
      <h3>{section.label}</h3>
      {values(career, key).map((entry, index) => <div key={index} className={key === 'skills' ? 'career-chip' : 'career-entry'}>
        {Object.entries(section.fields).map(([field, label]) => entry[field] && (['url', 'repository'].includes(field)
          ? <a key={field} href={entry[field]} target="_blank" rel="noreferrer">{key === 'links' ? entry.platform : label} ↗</a>
          : key === 'links' ? null : <span key={field}>{entry[field]} </span>))}
      </div>)}
    </div>)}
    <h3>Career preferences</h3>
    <dl className="career-facts">{Object.entries(preferenceFields).map(([key, label]) =>
      <div key={key}><dt>{label}</dt><dd>{String(career[key] || '—')}</dd></div>)}</dl>
  </section>;
}

function useOperation() {
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  async function run(work: () => Promise<void>) {
    setBusy(true); setMessage(''); setFailed(false);
    try { await work(); } catch (error) { setFailed(true); setMessage(errorText(error)); }
    finally { setBusy(false); }
  }
  return { busy, run, setMessage, feedback: message && <Notice error={failed}>{message}</Notice> };
}

export function CareerProfile({ identity, onResumeChange, embedded = false, onEditProfile, onRecord, requestedSection }: { identity: Identity; onResumeChange: (available: boolean) => void; embedded?: boolean; onEditProfile?: () => void; onRecord?: (row: CareerStudent) => void; requestedSection?: { tab: string } }) {
  const [row, setRow] = useState<CareerStudent>();
  const [draft, setDraft] = useState<Career>({});
  const [tab, setTab] = useState('Overview');
  useEffect(() => { if (requestedSection) setTab(requestedSection.tab); }, [requestedSection]);
  useEffect(() => { if (row) onRecord?.(row); }, [row, onRecord]);
  const [preview, setPreview] = useState<FileResult>();
  const operation = useOperation();
  const { busy, run, feedback, setMessage } = operation;
  const [ready, setReady] = useState(false);
  const load = async () => {
    const result = await call<CareerStudent>(identity, 'self');
    setRow(result); setDraft(result.career); setReady(true);
  };
  useEffect(() => { void run(load); }, [identity]);

  function save(event: FormEvent) {
    event.preventDefault();
    void run(async () => { await call(identity, 'save', { profile: draft }); await load(); setMessage('Career profile saved.'); });
  }
  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get('file');
    void run(async () => {
      await call(identity, 'upload', { title: data.get('title'), replace: data.get('replace'), shareForReview: true, ...await encodePdf(file) });
      form.reset();
      const result = await call<CareerStudent>(identity, 'self');
      setRow(result);
      onResumeChange(true);
      setMessage('Resume uploaded.');
    });
  }
  const file = (id: string, download = false) => void run(async () => {
    const result = await call<FileResult>(identity, 'file', { id });
    if (download) downloadFile(result); else setPreview(result);
  });
  const updateVersion = (action: string, id: string) => void run(async () => {
    await call(identity, action, { id });
    const updated = await call<CareerStudent>(identity, 'self');
    setRow(updated); onResumeChange(Boolean(updated.primary || updated.legacy));
    setMessage(action === 'primary' ? 'Primary resume updated.' : 'Resume version deleted.');
  });
  const listEditor = (key: keyof typeof sections) => {
    const section = sections[key];
    const entries = values(draft, key);
    const change = (next: Fields[]) => setDraft({ ...draft, [key]: next });
    return <div className="career-editor">
      <h2>{section.label}</h2>
      {entries.map((entry, index) => <fieldset className="career-entry" key={index}>
        <legend>{entry[Object.keys(section.fields)[0]] || `Entry ${index + 1}`}</legend>
        <div className="career-grid">{Object.entries(section.fields).map(([field, label]) => {
          const fieldOptions = options[`${key}.${field}`];
          return <label key={field}>{label}
            {fieldOptions && field !== 'name'
              ? <select value={entry[field] || ''} onChange={event => change(entries.map((row, i) => i === index ? { ...row, [field]: event.target.value } : row))}>
                <option value="">Choose {label.toLowerCase()}</option>{fieldOptions.map(item => <option key={item}>{item}</option>)}</select>
              : <input type={['url', 'repository'].includes(field) ? 'url' : ['issued', 'expires', 'start', 'end'].includes(field) ? 'date' : 'text'}
                  maxLength={['description', 'contribution'].includes(field) ? 1500 : 500} value={entry[field] || ''}
                  list={fieldOptions ? 'career-skill-suggestions' : undefined} required={field === Object.keys(section.fields)[0]}
                  onChange={event => change(entries.map((row, i) => i === index ? { ...row, [field]: event.target.value } : row))} />}
          </label>;
        })}</div>
        <button className="secondary" type="button" onClick={() => change(entries.filter((_, i) => i !== index))}>Remove entry</button>
      </fieldset>)}
      <button className="secondary" type="button" disabled={entries.length >= 30} onClick={() => change([...entries, {}])}>Add entry</button>
    </div>;
  };
  return <div className={embedded ? "career-bank career-bank--embedded" : "career-bank"}>
    {!embedded && <PageHeader title="Career profile" description="Manage the profile and resumes you share with Training and Placement." />}
    {feedback}
    {!ready || !row ? <div className="panel career-panel">{busy ? <BrandLoading busy label="Loading career profile" /> :
      <button onClick={() => void run(load)}>Retry loading profile</button>}</div> : <>
      <nav className="career-tabs" aria-label="Career profile sections">{['Overview', 'Academics', 'Resumes', 'Skills & links', 'Certifications', 'Projects & experience', 'Preferences'].map(item =>
        <button key={item} className="secondary" aria-pressed={tab === item} onClick={() => setTab(item)}>{item}</button>)}</nav>
      {tab === 'Overview' && <>
        {row.career.latestReview && <Notice action={<a className="secondary" href={`/my-resume?version=${row.career.latestReview.version}&review=${row.career.latestReview.id}`}>Open published review</a>}>
          {row.career.latestReview.outcome === 'Revision Required' ? 'Your resume requires corrections.'
            : row.career.latestReview.outcome === 'Approved' ? 'Your resume was approved by the Training & Placement Cell.'
              : 'Your resume was reviewed by the Training & Placement Cell.'}
        </Notice>}
        <div className="panel career-panel"><h2>Profile completion · {row.completion}%</h2>
          <progress aria-label="Career profile completion" value={row.completion} max={100} />
          <ul>{!row.primary && !row.legacy && <li>Upload your latest resume.</li>}
            {!values(row.career, 'skills').length && <li>Add technical skills.</li>}
            {['cgpa', 'backlogs', 'grade10', 'grade12'].some(key => row.career[key] == null) && <li>Complete your academic details.</li>}
            {!values(row.career, 'links').length && <li>Add a professional link.</li>}
            {(!row.career.roles || !row.career.locations) && <li>Add roles and locations in Preferences.</li>}</ul>
          {onEditProfile && <button type="button" className="secondary" onClick={onEditProfile}>Edit student details</button>}
        </div>
        {Boolean(row.requests?.length) && <section className="panel career-panel"><h2>TNP update requests</h2>
          {row.requests?.map((item, index) => <p key={index}>{date(item.date)} · {item.message}</p>)}</section>}
        <Summary row={row} />
      </>}
      {tab === 'Resumes' ? <section className="panel career-panel">
        <h2>Resume versions</h2>
        <a className="secondary" href="/my-resume">Open My Resume and feedback</a>
        {!row.versions.length && !row.legacy && <p>Upload your first resume below.</p>}
        {row.legacy && <div className="career-entry"><strong>Existing profile resume</strong><div className="career-actions">
          <button className="secondary" disabled={busy} onClick={() => file('legacy')}>Preview</button>
          <button className="secondary" disabled={busy} onClick={() => file('legacy', true)}>Download</button>
        </div></div>}
        {row.versions.map(version => <div className="career-entry" key={version.id}>
          <strong>{version.title}{row.primary?.id === version.id && ' · Primary'}</strong>
          <p>Version {version.version} · {(version.size / 1024).toFixed(0)} KB · Updated {date(version.modified)}</p>
          <div className="career-actions"><button className="secondary" disabled={busy} onClick={() => file(version.id)}>Preview</button>
            <button className="secondary" disabled={busy} onClick={() => file(version.id, true)}>Download</button>
            {row.primary?.id !== version.id && <button className="secondary" disabled={busy} onClick={() => updateVersion('primary', version.id)}>Make primary</button>}
            <button className="secondary" disabled={busy} onClick={() => { if (window.confirm('Delete this resume version?')) updateVersion('remove', version.id); }}>Delete</button>
          </div>
        </div>)}
        <form className="career-editor" onSubmit={upload}>
          <h3>Upload a PDF</h3><div className="career-grid">
            <label>Resume title<input name="title" required maxLength={80} placeholder="For example, Software Development" /></label>
            <label>Version<select name="replace"><option value="">Add a new version</option>
              {row.versions.map(item => <option key={item.id} value={item.id}>Replace {item.title}</option>)}</select></label>
            <label>Resume file (up to 5 MB)<input type="file" name="file" accept=".pdf,application/pdf" required /></label>
          </div><p className="metadata">Uploading shares your resume and Career Profile with authorized TNP reviewers.</p>
          <button disabled={busy}>Upload and share with TNP</button>
        </form>
      </section> : tab !== 'Overview' && <form className="panel career-panel" onSubmit={save}>
        <fieldset className="career-editor" disabled={busy}>
          {tab === 'Academics' && <><h2>Academic details</h2><p>Degree, branch and graduation year come from your existing profile.</p>
            <div className="career-grid">{Object.entries(academicFields).map(([key, label]) => {
              const number = key !== 'department';
              return <label key={key}>{label}{row.verifiedFields?.includes(key) && ' (verified)'}<input readOnly={row.verifiedFields?.includes(key)} type={number ? 'number' : 'text'}
                min={number ? 0 : undefined} max={number ? key === 'cgpa' ? 10 : 100 : undefined}
                step={key === 'backlogs' ? 1 : 'any'} value={String(draft[key] ?? '')}
                onChange={event => setDraft({ ...draft, [key]: number && event.target.value ? Number(event.target.value) : event.target.value })} /></label>;
            })}</div>
            <label>Professional summary<textarea rows={4} maxLength={3000} value={String(draft.summary ?? '')} onChange={event => setDraft({ ...draft, summary: event.target.value })} /></label></>}
          {tab === 'Skills & links' && <>{listEditor('skills')}{listEditor('links')}<datalist id="career-skill-suggestions">
            {options['skills.name'].map(item => <option key={item} value={item} />)}</datalist></>}
          {tab === 'Certifications' && <>{listEditor('certificates')}
            {values(row.career, 'certificates').map((certificate, index) => <div key={index} className="career-entry">
              <label>{certificate.name} ? Attach or replace PDF<input type="file" accept=".pdf,application/pdf" onChange={event => {
                const input = event.currentTarget;
                const selected = input.files?.[0] ?? null;
                input.value = '';
                if (selected) void run(async () => {
                  await call(identity, 'certificate', { title: certificate.name, index, ...await encodePdf(selected) });
                  const result = await call<CareerStudent>(identity, 'self');
                  setRow(result);
                  setDraft(previous => ({ ...previous, certificates: values(previous, 'certificates').map((entry, i) =>
                    i === index && entry.name === certificate.name
                      ? { ...entry, attachment: values(result.career, 'certificates')[index]?.attachment } : entry) }));
                  setMessage('Certificate attached.');
                });
              }} /></label>
              {certificate.attachment && <button type="button" className="secondary" onClick={() => file('certificate:' + certificate.attachment)}>Preview attachment</button>}
            </div>)}</>}
          {tab === 'Projects & experience' && <>{listEditor('projects')}{listEditor('experience')}</>}
          {tab === 'Preferences' && <><h2>Career preferences</h2><div className="career-grid">
            {Object.entries(preferenceFields).map(([key, label], index) => <label key={key}>{label}{index < 3
              ? <input maxLength={160} value={String(draft[key] ?? '')} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
              : <select value={String(draft[key] ?? '')} onChange={event => setDraft({ ...draft, [key]: event.target.value })}>
                <option value="">Choose</option><option>Yes</option><option>No</option><option>Undecided</option></select>}</label>)}</div>
            <label className="career-check"><input type="checkbox" checked={Boolean(draft.consent)} onChange={event => setDraft({ ...draft, consent: event.target.checked })} />
              Allow authorized TNP staff at my institution to review and export my career profile and resumes for placement.</label></>}
          <button>Save career profile</button>
        </fieldset>
      </form>}
    </>}
    {preview && <FilePreview file={preview} close={() => setPreview(undefined)} />}
  </div>;
}
const modules = ['Directory', 'Review queue', 'Templates', 'Review history', 'Shortlists', 'Insights', 'Export history'];
const moduleKey = (tab: string) => tab.toLowerCase().replaceAll(' ', '-');
const bankLocation = () => {
  const params = new URLSearchParams(location.search);
  return { tab: modules.find(tab => moduleKey(tab) === params.get('module')) || 'Directory', student: params.get('student') || '',
    version: params.get('version') || '', edit: params.get('edit') === '1', title: params.get('title') || 'Student resume' };
};
type DirectoryPage = { rows: CareerStudent[]; next: string | null; count: number; metrics: Metrics; master: Record<string, string[]>; scoped?: boolean };
type Metrics = { registered: number; shortlisted: number; shared: number; withResume: number; complete: number; recent: number;
  departments: Record<string, number>; skills: Record<string, number>; review: Record<string, number> };
type Activity = { lists: List[]; history: { action: string; actor: string; date: number; success: number; skipped: number }[] };

export function ResumeBank({ identity }: { identity: Identity; collegeId: string; uid: string }) {
  const { master } = useAcademicMaster();
  const [route, setRoute] = useState(bankLocation);
  const { tab } = route;
  const [directory, setDirectory] = useState<DirectoryPage>();
  const [activity, setActivity] = useState<Activity>();
  const [draft, setDraft] = useState<Fields>({});
  const [applied, setApplied] = useState<Fields>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [progress, setProgress] = useState('');
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [view, setView] = useState<CareerStudent>();
  const [notes, setNotes] = useState('');
  const [placement, setPlacement] = useState('Unspecified');
  const [preview, setPreview] = useState<FileResult>();
  const [list, setList] = useState<List>();
  const directoryRequest = useRef(0);
  const { run, busy, feedback, setMessage } = useOperation();
  const load = async (filter = applied, cursor = cursors.at(-1)) => {
    const request = ++directoryRequest.current;
    const result = await call<DirectoryPage>(identity, 'directory', { filter: { ...filter,
      ...(tab === 'Review queue' ? { queue: 'true' } : tab === 'Review history' ? { history: 'true' } : {}) }, cursor });
    if (request !== directoryRequest.current) return false;
    setDirectory(result);
    return true;
  };
  const loadActivity = async () => setActivity(await call<Activity>(identity, 'activity'));
  function navigateBank(nextTab: string, row?: CareerStudent, version?: string, edit = false) {
    const url = new URL(location.href);
    url.search = new URLSearchParams({ module: moduleKey(nextTab), ...(row && version ? { student: row.id, version, edit: edit ? '1' : '0' } : {}) }).toString();
    if (url.href !== location.href) history.pushState(null, '', url);
    setRoute({ ...bankLocation(), title: row ? String(row.base.name || row.base.email || 'Student resume') : 'Student resume' });
  }
  const setTab = (next: string) => navigateBank(next);
  useEffect(() => {
    const sync = () => { setRoute(bankLocation()); setView(undefined); };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, []);
  useEffect(() => {
    if (route.version || tab === 'Templates') return;
    if (['Shortlists', 'Export history'].includes(tab)) { void run(loadActivity); return; }
    const timer = window.setTimeout(() => apply(draft), 350);
    return () => window.clearTimeout(timer);
  }, [identity, tab, route.version, draft]);
  const apply = (filter: Fields) => void run(async () => {
    if (await load(filter, null)) { setApplied(filter); setCursors([null]); setPicked([]); }
  });
  const navigate = (next: (string | null)[]) => void run(async () => {
    if (await load(applied, next.at(-1))) setCursors(next);
  });
  const file = (row: CareerStudent, id: string, save = false) => void run(async () => {
    const result = await call<FileResult>(identity, 'file', { student: row.id, id });
    if (save) downloadFile(result); else setPreview(result);
  });
  const exportFiles = (format: string, students = picked) => void run(async () => {
    const result = await call<FileResult>(identity, 'export', { students, format });
    downloadFile(result);
    setMessage(`Export ready. ${result.success} included · ${result.skipped} skipped.`);
  });
  const toggle = (id: string) => setPicked(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);
  function open(row: CareerStudent) { if (tab !== 'Directory') setTab('Directory'); setView(row); setNotes(row.notes || ''); setPlacement(row.placement || 'Unspecified'); }
  const reviewed = directory?.metrics;
  const filterFields = <div className="career-grid">
    <label>Student name or enrollment<input type="search" value={draft.search || ''} onChange={event => setDraft({ ...draft, search: event.target.value })} /></label>
    {Object.entries({ campus: 'Campus', branch: 'Branch or specialization', academic: 'Academic year',
      ...(tab === 'Review queue' ? { reviewStatus: 'Review status' } : {}) }).map(([key, label]) => <label key={key}>{label}
      <select value={draft[key] || ''} onChange={event => {
        const next = event.target.value;
        setDraft({ ...draft, [key]: next, ...(key === 'campus' && draft.branch &&
          !academicOptions(master, 'branch', { campus: next }).some(row => row.id === draft.branch) ? { branch: '' } : {}) });
      }}>
        <option value="">All</option>{(key === 'campus' ? activeAcademic(master.campuses) : key === 'branch' ? academicOptions(master, 'branch', { campus: draft.campus })
          : (key === 'academic' ? academicYears() : ['Pending Review', 'Under Review', 'Revision Required', 'Resubmitted'])
            .map(value => ({ id: value, label: value }))).map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
      </select></label>)}
  </div>;
  if (route.student && route.version) return <ResumeReview key={route.student + route.version + route.edit} identity={identity}
    student={route.student} version={route.version} title={route.title} own={false} edit={route.edit} close={() => navigateBank(tab)} />;

  return <div className="career-bank">
    <header className="resume-workspace-header"><div><h1>Resume Review Centre</h1><p>Review student resumes, manage feedback and publish university templates.</p></div></header>
    <nav className="ojt-tabs" aria-label="Resume Bank sections">{modules.filter(item =>
      !directory?.scoped || !['Templates', 'Shortlists', 'Export history'].includes(item)).map(item =>
      <button key={item} aria-current={tab === item ? 'page' : undefined} onClick={() => {
        setTab(item); setView(undefined);
        if (item !== 'Review queue' && draft.reviewStatus) setDraft({ ...draft, reviewStatus: '' });
      }}>{item}</button>)}</nav>
    {tab === 'Templates' && <ResumeTemplates identity={identity} />}
    {['Directory', 'Review queue', 'Review history'].includes(tab) && reviewed && <dl className="resume-review-metrics">
      {Object.entries({ 'Students with resumes': reviewed.withResume, 'Pending review': reviewed.review?.['Pending Review'] || 0,
        'Under review': reviewed.review?.['Under Review'] || 0, 'Revision required': reviewed.review?.['Revision Required'] || 0,
        Approved: reviewed.review?.Approved || 0 }).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
    </dl>}
    <BrandLoading busy={busy} compact={Boolean(directory)} label={directory ? "Working" : "Loading Resume Bank"} />{feedback}
    {!directory && !busy && ['Directory', 'Review queue', 'Review history', 'Insights'].includes(tab) &&
      <button onClick={() => void run(async () => { await load(); })}>Retry loading directory</button>}
    {tab === 'Insights' && reviewed && <section className="panel career-panel">
      <h2>Shared profile activity</h2><dl className="career-facts">
        <div><dt>Active student accounts</dt><dd>{reviewed.registered}</dd></div>
        <div><dt>Shortlisted students</dt><dd>{reviewed.shortlisted}</dd></div>
        <div><dt>Shared profiles</dt><dd>{reviewed.shared}</dd></div>
        <div><dt>With resumes</dt><dd>{reviewed.withResume}</dd></div>
        <div><dt>Without resumes</dt><dd>{reviewed.shared - reviewed.withResume}</dd></div>
        <div><dt>Complete profiles</dt><dd>{reviewed.complete}</dd></div>
        <div><dt>Incomplete profiles</dt><dd>{reviewed.shared - reviewed.complete}</dd></div>
        <div><dt>Resumes updated in the last 30 days</dt><dd>{reviewed.recent}</dd></div>
      </dl>
      {[['Resumes by department', reviewed.departments], ['Most common skills', reviewed.skills]].map(([label, data]) =>
        <div key={String(label)} className="career-chart"><h3>{String(label)}</h3>
          {Object.entries(data).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 12).map(([name, count]) => <label key={name}>
            {name} · {String(count)}<meter min={0} max={Math.max(1, reviewed.shared)} value={Number(count)} /></label>)}</div>)}
    </section>}
    {['Directory', 'Review queue', 'Review history'].includes(tab) && !view && <>
      <section className="panel career-panel">{filterFields}
        <button type="button" className="text-button" onClick={() => setDraft({})}>Clear filters</button></section>
      {directory && <section className="panel career-panel">
        <h2>{directory.count} matching students</h2>
        {!directory.scoped && tab === 'Directory' && <div className="career-actions">
          <button className="secondary" disabled={busy || !directory.count || directory.count > 100} onClick={() => void run(async () => {
            const result = await call<{ ids: string[] }>(identity, 'matching', { filter: applied });
            setPicked(result.ids);
          })}>Select all matches</button>
          {picked.length > 0 && <><button className="secondary" onClick={() => setPicked([])}>Clear selection ({picked.length})</button>
            <button className="secondary" disabled={busy} onClick={() => exportFiles('csv')}>Export CSV</button>
            <button className="secondary" disabled={busy || picked.length > 20} onClick={() => void run(async () => {
              let success = 0;
              try {
                for (const [index, student] of picked.entries()) {
                  setProgress(`Preparing resume ${index + 1} of ${picked.length}?`);
                  try {
                    downloadFile(await call<FileResult>(identity, 'file', { student }));
                    success++;
                  } catch { /* Missing and revoked resumes are counted below. */ }
                }
                setMessage(`Prepared ${success} downloads ? ${picked.length - success} skipped.`);
              } finally { setProgress(''); }
            })}>Download individually</button>
            <button className="secondary" disabled={busy || picked.length > 20} onClick={() => exportFiles('zip')}>Download resumes ZIP</button>
            <button className="secondary" disabled={busy || picked.length > 20} onClick={() => exportFiles('combined')}>Download ZIP with CSV</button>
            <button className="secondary" disabled={busy} onClick={() => {
              setList({ id: '', name: '', remarks: '', students: picked }); setTab('Shortlists'); void run(loadActivity);
            }}>Create shortlist</button>
            <button className="secondary" disabled={busy} onClick={() => {
              const message = window.prompt('What should the selected students update?')?.trim();
              if (message) void run(async () => {
                const result = await call<{ success: number }>(identity, 'request', { students: picked, message });
                setMessage(`Update request sent to ${result.success} students.`);
              });
            }}>Request updates</button>
          </>}
        </div>}
        {!directory.rows.length ? <p>No shared profiles match these filters.</p> : <div className="career-table" tabIndex={0} aria-label="Student directory">
          <table><thead><tr>{['Select', 'Student', 'Enrollment', 'Campus', 'Program', 'Branch', 'Academic year', 'Version', 'Review status', 'Reviewer', 'Updated', 'Actions'].map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{directory.rows.map(row => <tr key={row.id}>
            <td><input aria-label={`Select ${row.base.name || row.base.email}`} type="checkbox" checked={picked.includes(row.id)} onChange={() => toggle(row.id)} /></td>
            <td><strong>{row.base.name || row.base.email}</strong></td><td>{row.base.eligibilityNumber}</td>
            <td>{campusLabel(String(row.base.campus || ''), master)}</td>
            <td>{findAcademic(master.programmes, String(row.base.program || ''))?.label || row.base.program || '—'}</td>
            <td>{findAcademic(master.branches, String(row.base.branch || ''))?.label || row.base.branch || '—'}</td>
            <td>{typeof row.base.semester === 'number' ? Math.ceil(row.base.semester / 2) : '—'}</td>
            <td>{row.primary ? `Version ${row.primary.version}` : row.legacy ? 'Original attachment' : '—'}</td>
            <td><span className="resume-status" data-status={row.resumeReview?.status}>{row.resumeReview?.status || '—'}</span></td>
            <td>{tab === 'Review history' ? row.career.latestReview?.reviewerName : row.resumeReview?.reviewer || '—'}</td>
            <td>{tab === 'Review history' ? <>{date(row.career.latestReview?.date)}<br />{row.career.latestReview?.count} marks · {row.career.latestReview?.summary}</>
              : date(row.primary?.modified || row.updated)}</td>
            <td><div className="resume-controls">
              {(row.primary || row.legacy) && <button className="secondary" onClick={() => navigateBank(tab, row,
                tab === 'Review history' ? row.career.latestReview?.version : row.primary?.id || 'legacy')}>
                {tab === 'Review history' ? 'Open history' : 'View resume'}</button>}
              {row.primary && tab !== 'Review history' && <button className="primary" onClick={() => navigateBank(tab, row, row.primary!.id, true)}>Review resume</button>}
              <button className="text-button" onClick={() => open(row)}>View profile</button>
            </div></td>
          </tr>)}</tbody></table></div>}
        <div className="career-actions"><button className="secondary" disabled={busy || cursors.length < 2} onClick={() => navigate(cursors.slice(0, -1))}>Previous</button>
          <span>Page {cursors.length}</span><button className="secondary" disabled={busy || !directory.next} onClick={() => navigate([...cursors, directory.next])}>Next</button></div>
      </section>}
    </>}
    {tab === 'Directory' && view && <>
      <div className="career-actions"><button className="secondary" onClick={() => setView(undefined)}>Back to directory</button>
        <button className="secondary" onClick={() => { setList({ id: '', name: '', remarks: '', students: [view.id] }); setTab('Shortlists'); void run(loadActivity); }}>Shortlist student</button>
        <button className="secondary" disabled={busy} onClick={() => {
          const message = window.prompt('What should this student update?')?.trim();
          if (message) void run(async () => { await call(identity, 'request', { students: [view.id], message }); setMessage('Update request sent.'); });
        }}>Request profile update</button></div>
      <Summary row={view} />
      <section className="panel career-panel"><h2>Resume versions</h2>
        {[...view.versions, ...(view.legacy ? [{ id: 'legacy', title: 'Existing profile resume', modified: undefined }] : [])].map(version =>
          <div className="career-entry" key={version.id}><strong>{version.title}{version.id === view.primary?.id ? ' · Primary' : ''}</strong>
            <p>Updated {date(version.modified)}</p><div className="career-actions">
              <button className="secondary" disabled={busy} onClick={() => navigateBank(tab, view, version.id)}>View resume and history</button>
              <button className="secondary" disabled={busy} onClick={() => file(view, version.id, true)}>Download</button></div></div>)}
        {!view.versions.length && !view.legacy && <p>No resume uploaded.</p>}
        {values(view.career, 'certificates').filter(item => item.attachment).map(item =>
          <div key={item.attachment} className="career-entry"><strong>{item.name}</strong>
            <button className="secondary" disabled={busy} onClick={() => file(view, 'certificate:' + item.attachment)}>Preview certificate</button></div>)}
        <h3>Profile update history</h3><p>{view.career.history?.map(value => date(value)).join(' · ') || 'No profile changes recorded.'}</p>
      </section>
      <form className="panel career-panel" onSubmit={event => { event.preventDefault(); void run(async () => {
        await call(identity, 'notes', { student: view.id, notes, placement });
        setView({ ...view, notes, placement }); await load(); setMessage('Internal notes saved.');
      }); }}>
        <h2>Internal TNP notes</h2><label>Placement status<select value={placement} onChange={event => setPlacement(event.target.value)}>
          {['Unspecified', 'Seeking', 'Interviewing', 'Placed'].map(status => <option key={status}>{status}</option>)}</select></label>
        <label>Notes<textarea maxLength={3000} value={notes} onChange={event => setNotes(event.target.value)} /></label>
        <button disabled={busy}>Save notes</button>
      </form>
    </>}
    {tab === 'Shortlists' && <section className="panel career-panel"><h2>Company and role shortlists</h2><p><a href="/tnp/jobs">Open job drafts</a></p>
      {!activity?.lists.length && <p>Select students from the directory to create a shortlist.</p>}
      {activity?.lists.map(item => <div className="career-entry" key={item.id}><strong>{item.name} · {item.students.length} students</strong>
        <p>{item.remarks}</p><div className="career-actions"><button className="secondary" onClick={() => setList(item)}>Edit shortlist</button>
          <button className="secondary" disabled={busy || !item.students.length} onClick={() => exportFiles('csv', item.students)}>Export CSV</button>
          <button className="secondary" disabled={busy || !item.students.length || item.students.length > 20} onClick={() => exportFiles('combined', item.students)}>Export resumes and CSV</button></div>
      </div>)}
      {list && <form className="career-editor" onSubmit={event => { event.preventDefault(); void run(async () => {
        await call(identity, 'shortlist', list); setList(undefined); await loadActivity(); setMessage('Shortlist saved.');
      }); }}>
        <label>Name<input required maxLength={100} value={list.name} onChange={event => setList({ ...list, name: event.target.value })} /></label>
        {picked.length > 0 && <button className="secondary" type="button" onClick={() =>
          setList({ ...list, students: [...new Set([...list.students, ...picked])].slice(0, 100) })}>Add current selection</button>}
        <label>Internal remarks<textarea maxLength={1500} value={list.remarks} onChange={event => setList({ ...list, remarks: event.target.value })} /></label>
        <ul>{list.students.map(id => <li key={id}>{activity?.lists.flatMap(item => Object.entries(item.names || {})).find(([student]) => student === id)?.[1]
          || directory?.rows.find(row => row.id === id)?.base.name || id}
          <button className="secondary" type="button" onClick={() => setList({ ...list, students: list.students.filter(item => item !== id) })}>Remove</button></li>)}</ul>
        <div className="career-actions"><button disabled={busy}>Save shortlist</button>
          <button className="secondary" type="button" onClick={() => setList(undefined)}>Cancel</button></div>
      </form>}
    </section>}
    {tab === 'Export history' && <section className="panel career-panel"><h2>Recent resume access and exports</h2>
      {!activity?.history.length && <p>No recorded activity.</p>}
      {activity?.history.map((item, index) => <div className="career-entry" key={index}><strong>{item.action}</strong>
        <p>{date(item.date)} · {item.success} included · {item.skipped} skipped · Staff ID {item.actor}</p></div>)}
    </section>}
    {preview && <FilePreview file={preview} close={() => setPreview(undefined)} />}
  </div>;
}

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { getFunctions, httpsCallable } from 'firebase/functions';
import type { Identity } from './firebase';
import { BrandLoading, EmptyState, Notice, PageHeader } from './ui';
import { academicOptions, activeAcademic, campusId, campusLabel, useAcademicMaster } from './academic-master';
import { ProfileDialog } from './profile-dialog';
import { StudentDetails } from './job-interest';
import { AccessIndicator, JobAccessDialog, JobAccessPanel, policyActions, type AccessEvent, type JobAccess, type JobMode } from './ojt-access';
import { OjtBulkToolbar, OjtNavigation, OjtOverview, bulkActionLabel, ojtLocation, ojtModules, type OjtModule } from './ojt-workspace';
import './ojt.css';

const docs = { offer: 'Offer letter', joining: 'Joining letter', confirmation: 'Confirmation letter', noc: 'NOC',
  agreement: 'Training agreement', completion: 'Completion certificate', other: 'Supporting document' };
const groups = {
  Company: { company: 'Company name', website: 'Company website', industry: 'Industry', address: 'Address', city: 'City',
    state: 'State', country: 'Country', location: 'Work location', hrName: 'HR contact name', hrEmail: 'HR email', hrPhone: 'HR phone' },
  Training: { position: 'Position', domain: 'Domain', description: 'Job description', source: 'OJT source', mode: 'Work mode',
    start: 'Start date', end: 'End date', hours: 'Weekly hours', stipendType: 'Stipend type', stipend: 'Monthly stipend', currency: 'Currency' },
  Supervisor: { supervisor: 'Supervisor name', supervisorTitle: 'Designation', supervisorEmail: 'Email', supervisorPhone: 'Phone' },
};
const availability = ['Confirmed', 'Offer received', 'College offer pending', 'Searching', 'Completed', 'Other'];
const modes = ['Optional', 'Reminder', 'Mandatory', 'Mandatory after deadline'];
const states = ['Draft', 'Scheduled', 'Active', 'Paused', 'Closed', 'Archived'];
const lifecycle = ['Not Confirmed', 'Offer Received', 'Joining Pending', 'Ongoing', 'Completed', 'Discontinued'];
const reviews = ['Not Submitted', 'Draft', 'Submitted', 'Under Review', 'Approved', 'Correction Required', 'Rejected', 'Exempted'];
const statusFields = Object.assign({}, ...Object.values(groups)) as Record<string, string>;
type Values = Record<string, string>;
type Cohort = { campuses: string[]; departments: string[]; specializations: string[]; batches: string[]; students: string[];
  programs: { program: string; semester: number }[] };
type Campaign = { id?: string; title: string; year: string; instructions: string; openDate: string; deadlineDate: string; state: string; mode: string;
  restrictJobs: boolean; target: Cohort; requiredFields: string[]; requiredDocs: string[]; verify: boolean; correctionBlocks: boolean;
  allowEdit: boolean; maxMb: number; pendingPolicy: string; pendingDays: number; deadline?: number; opens?: number };
type StudentInfo = { uid: string; name: string; campus: string; department: string; program: string; semester: number; batch: number; eligibilityNumber: string };
type Document = { name: string; bytes: number; uploaded: number };
type RecordRow = { uid: string; campaign: string; student: StudentInfo; assigned: boolean; status: string; training?: string; availability?: string;
  pending?: boolean; duration?: number; values?: Values; documents?: Record<string, Document>; remark?: string; notes?: string;
  mentor?: string; reminder?: string; override?: Partial<Campaign>; config?: Campaign; submitted?: number; jobAccess?: JobAccess; activityAt?: number };
type StudentData = { locked: boolean; rows: RecordRow[]; profile: Record<string, string | number> };
type History = { id: string; action: string; previous?: string; next?: string; createdAt?: { _seconds?: number } };
const emptyCampaign: Campaign = { title: '', year: '', instructions: '', openDate: '', deadlineDate: '', state: 'Draft', mode: 'Optional',
  restrictJobs: true, target: { campuses: [], departments: [], specializations: [], batches: [], students: [], programs: [] },
  requiredFields: ['start', 'end'], requiredDocs: ['offer'], verify: false, correctionBlocks: false, allowEdit: false, maxMb: 5,
  pendingPolicy: 'never', pendingDays: 7 };
type Choice = { value: string; label: string };
type CohortStudent = Omit<StudentInfo, 'eligibilityNumber'> & { specialization: string; email: string };
const asChoices = (values: string[]): Choice[] => values.filter(Boolean).map(value => ({ value, label: value }));

async function call<T>(identity: Identity, action: string, data = {}) {
  return (await httpsCallable<object, T>(getFunctions(identity.auth.app), 'ojtManagement', { timeout: 125000 })({ ...data, action })).data;
}
function feedback(error: unknown) {
  return error instanceof Error && error.message !== 'internal' ? error.message : 'The OJT request could not be completed. Please try again.';
}
function useTask() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setMessage('');
    try { await task(); } catch (error) { setMessage(feedback(error)); } finally { setBusy(false); }
  }
  return { busy, message, run };
}
function decode(content: string) {
  return new Uint8Array(Array.from(atob(content), char => char.charCodeAt(0)));
}
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function DocumentPreview({ file, close }: { file: { name: string; bytes: Uint8Array<ArrayBuffer> }; close: () => void }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const next = URL.createObjectURL(new Blob([file.bytes], { type: 'application/pdf' }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return <dialog className="ojt-preview" ref={node => { if (node && !node.open) node.showModal(); }}
    onCancel={event => { event.preventDefault(); close(); }} aria-label={file.name}>
    <div className="ojt-actions"><strong>{file.name}</strong><button className="secondary" onClick={() => download(new Blob([file.bytes], { type: 'application/pdf' }), file.name)}>Download</button>
      <button type="button" className="secondary" onClick={close} autoFocus>Close</button></div>
    {url && <iframe title="OJT PDF preview" src={url} />}
  </dialog>;
}
function useDocuments(identity: Identity, row: RecordRow | undefined, refresh: () => Promise<void>) {
  const task = useTask();
  const [preview, setPreview] = useState<{ name: string; bytes: Uint8Array<ArrayBuffer> }>();
  const operation = (action: 'file' | 'remove' | 'upload', kind: string, file?: File) => {
    if (!row) return;
    void task.run(async () => {
      const context = { campaignId: row.campaign, uid: row.uid, kind };
      if (action === 'file') {
        const result = await call<{ name: string; content: string }>(identity, action, context);
        setPreview({ name: result.name, bytes: decode(result.content) });
        return;
      }
      if (action === 'upload') {
        if (!file || !/\.pdf$/i.test(file.name) || file.size > (row.config?.maxMb || 5) * 1024 * 1024) throw Error('Choose a PDF within the campaign file size limit.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        let encoded = '';
        for (let offset = 0; offset < bytes.length; offset += 16384) encoded += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
        await call(identity, action, { ...context, name: file.name, content: btoa(encoded) });
      } else await call(identity, action, context);
      await refresh();
    });
  };
  return { ...task, operation, preview, close: () => setPreview(undefined) };
}

function StudentSubmission({ identity, row, locked, profile, refresh }: {
  identity: Identity; row: RecordRow; locked: boolean; profile: StudentData['profile']; refresh: () => Promise<void>;
}) {
  const config = row.config || emptyCampaign;
  const [status, setStatus] = useState(row.availability || 'Searching');
  const [values, setValues] = useState<Values>(row.values || {});
  const [declared, setDeclared] = useState(false);
  const [editing, setEditing] = useState(row.assigned && ['Not Submitted', 'Draft', 'Correction Required', 'Rejected'].includes(row.status));
  const task = useTask();
  const documents = useDocuments(identity, row, refresh);
  const pending = !['Confirmed', 'Offer received', 'Completed'].includes(status);
  const canEdit = row.assigned && ['Active', 'Scheduled'].includes(config.state) && Date.now() >= (config.opens || 0) &&
    (config.allowEdit || ['Not Submitted', 'Draft', 'Correction Required', 'Rejected'].includes(row.status));
  const duration = values.start && values.end ? Math.round((Date.parse(values.end) - Date.parse(values.start)) / 86400000) + 1 : 0;
  const required = pending ? status === 'Other' ? ['explanation'] : [] : [...new Set(['company', 'position', ...config.requiredFields])];
  const neededDocs = pending ? [] : config.requiredDocs;
  const total = required.length + neededDocs.length + 1;
  const ready = required.filter(field => values[field]?.trim()).length + neededDocs.filter(kind => row.documents?.[kind]).length + Number(declared);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const final = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') !== 'draft';
    void task.run(async () => {
      await call(identity, 'save', { campaignId: row.campaign, final, form: { ...values, availability: status, declaration: declared } });
      if (final) setEditing(false);
      await refresh();
    });
  }

  return <div className="ojt-stack">
    <section className="panel ojt-panel">
      <header className="ojt-actions"><h2>{config.title}</h2><span className="ojt-status">{row.status}</span><span className="ojt-status">{row.training || 'Not Confirmed'}</span></header>
      <dl className="ojt-facts">{Object.entries({ 'Academic year': config.year, 'Submission deadline': config.deadlineDate, Campaign: config.state,
        'Student': profile.name || row.student.name, 'Eligibility number': profile.eligibilityNumber || row.student.eligibilityNumber,
        Program: profile.program || row.student.program, Campus: profile.campus || row.student.campus, Semester: profile.semester || row.student.semester,
        Company: row.values?.company, Position: row.values?.position, Starts: row.values?.start, Ends: row.values?.end,
        Duration: row.duration && `${row.duration} calendar days`, 'Faculty mentor': row.mentor })
        .filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {config.instructions && <p className="ojt-instructions">{config.instructions}</p>}
      {row.remark && <Notice>{row.remark}</Notice>}
      {row.reminder && <Notice>{row.reminder}</Notice>}
      {locked && row.status === 'Submitted' && config.verify && <p>Submitted for review. Job access resumes after approval or exemption.</p>}
      {canEdit && !editing && <button className="secondary" onClick={() => setEditing(true)}>Update OJT details</button>}
    </section>
    {canEdit && editing && <form className="panel ojt-panel" onSubmit={save}>
      <header><h2>Submit OJT details</h2><p>{ready} of {total} required items ready</p>
        <progress aria-label="OJT form completion" value={ready} max={total} /></header>
      <label>OJT availability<select value={status} onChange={event => setStatus(event.target.value)}>
        {availability.map(option => <option key={option}>{option}</option>)}</select></label>
      {pending ? <label>Current situation<textarea rows={3} value={values.explanation || ''} onChange={event => setValues({ ...values, explanation: event.target.value })} /></label> :
        Object.entries(groups).map(([group, fields]) => <fieldset key={group}><legend>{group}</legend><div className="ojt-grid">
          {Object.entries(fields).map(([key, label]) => <label key={key}>{label}{required.includes(key) && ' *'}
            {key === 'description' ? <textarea rows={3} value={values[key] || ''} onChange={event => setValues({ ...values, [key]: event.target.value })} />
              : ['source', 'mode', 'stipendType'].includes(key) ? <select value={values[key] || ''} onChange={event => setValues({ ...values, [key]: event.target.value })}>
                <option value="">Choose</option>{(key === 'source' ? ['College provided', 'Self obtained'] : key === 'mode' ? ['On-site', 'Hybrid', 'Remote'] :
                  ['Paid', 'Unpaid']).map(option => <option key={option}>{option}</option>)}</select>
              : <input value={values[key] || ''} type={['start', 'end'].includes(key) ? 'date' : ['hours', 'stipend'].includes(key) ? 'number' : 'text'}
                  onChange={event => setValues({ ...values, [key]: event.target.value })} />}</label>)}</div>
          {group === 'Training' && duration > 0 && <p>{duration} calendar days</p>}
        </fieldset>)}
      <label className="ojt-check"><input type="checkbox" checked={declared} onChange={event => setDeclared(event.target.checked)} />I confirm that the submitted details are accurate.</label>
      <div className="ojt-actions"><button className="primary" type="submit" disabled={task.busy || documents.busy || !declared}>Submit for review</button>
        <button type="submit" value="draft" className="secondary" disabled={task.busy || documents.busy}>Save draft</button></div>
      {task.message && <Notice error>{task.message}</Notice>}
    </form>}
    <section className="panel ojt-panel"><h2>My documents</h2>
      {(canEdit && editing || Object.keys(row.documents || {}).length > 0) ? <div className="ojt-grid">{Object.entries(docs)
        .filter(([key]) => (canEdit && editing && (!pending || neededDocs.includes(key))) || row.documents?.[key]).map(([key, title]) => {
          const file = row.documents?.[key];
          return <div className="ojt-document" key={key}><strong>{title}{neededDocs.includes(key) && ' *'}</strong>
            {file && <p>{file.name} {'\u00b7'} {Math.ceil(file.bytes / 1024)} KB {'\u00b7'} {new Date(file.uploaded).toLocaleDateString('en-IN')}</p>}
            {canEdit && editing && <label className="ojt-drop" onDragOver={event => event.preventDefault()} onDrop={event => {
              event.preventDefault(); const selected = event.dataTransfer.files[0]; if (selected && !documents.busy) documents.operation('upload', key, selected);
            }}><span>{file ? 'Replace PDF' : 'Drop PDF or browse files'}</span><small>Up to {config.maxMb} MB</small>
              <input type="file" aria-label={title} accept=".pdf,application/pdf" disabled={documents.busy || task.busy} onChange={event => {
                const chosen = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (chosen) documents.operation('upload', key, chosen);
              }} /></label>}
            {file && <div className="ojt-actions"><button className="secondary" disabled={documents.busy} onClick={() => documents.operation('file', key)}>Preview</button>
              {canEdit && editing && <button className="text-button" disabled={documents.busy} onClick={() => {
                if (window.confirm(`Remove ${title.toLowerCase()}?`)) documents.operation('remove', key);
              }}>Remove</button>}</div>}
          </div>;
        })}</div> : <p>No supporting documents uploaded.</p>}
      <BrandLoading busy={documents.busy} compact label="Working on your documents" />
      {documents.message && <Notice error>{documents.message}</Notice>}
    </section>
    {documents.preview && <DocumentPreview file={documents.preview} close={documents.close} />}
  </div>;
}

export function StudentOjt({ identity, locked, onRefresh }: { identity: Identity; locked: boolean; onRefresh: () => void }) {
  const [data, setData] = useState<StudentData>();
  const [id, setId] = useState('');
  const task = useTask();
  const [history, setHistory] = useState<History[]>();
  async function load() {
    const result = await call<StudentData>(identity, 'mine');
    setData(result);
    setId(current => current && result.rows.some(row => row.campaign === current) ? current :
      result.rows.find(row => row.assigned && ['Active', 'Scheduled'].includes(row.config?.state || ''))?.campaign || result.rows[0]?.campaign || '');
  }
  useEffect(() => { void task.run(load); }, [identity]);
  const row = data?.rows.find(item => item.campaign === id);
  return <section className="ojt-stack">
    <PageHeader title={locked ? 'On-the-Job Training details required' : 'My OJT'}
      description={locked ? 'Complete the outstanding OJT requirements to restore job access.' : 'Manage submissions, documents and verification updates.'} />
    <BrandLoading busy={task.busy && !data} label="Loading your OJT requirements" />
    {task.message && <Notice error action={<button className="secondary" onClick={() => void task.run(load)}>Retry</button>}>{task.message}</Notice>}
    {!data?.rows.length && data && <EmptyState title="No OJT campaigns are assigned to your account." />}
    {data?.rows.length ? <label>Campaign<select value={id} onChange={event => { setId(event.target.value); setHistory(undefined); }}>
      {data.rows.map(item => <option value={item.campaign} key={item.campaign}>{item.config?.title} · {item.status}</option>)}</select></label> : null}
    {row && <StudentSubmission key={row.campaign} identity={identity} locked={locked} row={row} profile={data?.profile || {}}
      refresh={async () => { await load(); onRefresh(); }} />}
    {row && <button className="secondary" disabled={task.busy} onClick={() => void task.run(async () => {
      setHistory((await call<{ rows: History[] }>(identity, 'history', { campaignId: row.campaign })).rows);
    })}>View submission history</button>}
    {history && <section className="panel ojt-panel"><h2>Submission history</h2>{history.length ? <ul>{history.map(item =>
      <li key={item.id}>{item.next || item.action}{item.createdAt?._seconds && ` · ${new Date(item.createdAt._seconds * 1000).toLocaleDateString('en-IN')}`}</li>)}</ul> : <p>No recorded changes.</p>}</section>}
    {locked && <p>For help with an assignment or exemption, contact your Training and Placement cell.</p>}
  </section>;
}
function CohortDropdown({ label, choices, selected, onChange }: {
  label: string; choices: Choice[]; selected: string[]; onChange: (values: string[]) => void;
}) {
  const id = useId();
  const [search, setSearch] = useState('');
  const keyFor = (value: string) => label === 'Specific students' ? value : value.toLowerCase();
  const selectedKeys = new Set(selected.map(keyFor));
  const available = new Map(choices.map(choice => [keyFor(choice.value), choice]));
  for (const value of selected) {
    const key = keyFor(value);
    if (!available.has(key)) available.set(key, { value, label: value });
  }
  const shown = [...available.values()].filter(choice => choice.label.toLowerCase().includes(search.trim().toLowerCase()));
  return <div className="ojt-picker">
    <span id={id}>{label}</span>
    <details onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }} onKeyDown={event => {
      if (event.key === 'Escape') {
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }
    }}>
      <summary aria-labelledby={`${id} ${id}-value`}><span id={`${id}-value`}>
        {selected.length === 1 ? available.get(keyFor(selected[0]))?.label : selected.length ? `${selected.length} selected` : 'All'}
      </span></summary>
      <div className="ojt-picker-options">
        <input type="search" aria-label={`Search ${label.toLowerCase()}`} placeholder="Search options"
          value={search} onChange={event => setSearch(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') event.preventDefault(); }} />
        {selected.length > 0 && <button type="button" className="text-button" onClick={() => onChange([])}>Clear selection</button>}
        <div className="ojt-picker-list">
          {!shown.length && <p className="metadata">No matching options.</p>}
          {shown.map(choice => <label className="ojt-check" key={choice.value}>
            <input type="checkbox" checked={selectedKeys.has(keyFor(choice.value))} onChange={event => onChange(event.target.checked
              ? [...selected, choice.value] : selected.filter(value => keyFor(value) !== keyFor(choice.value)))} />
            <span>{choice.label}</span>
          </label>)}
        </div>
      </div>
    </details>
  </div>;
}

function CampaignForm({ initial, identity, save }: { initial: Campaign; identity: Identity; save: (campaign: Campaign) => Promise<void> }) {
  const { master } = useAcademicMaster();
  const [form, setForm] = useState(() => ({ ...initial, target: { ...initial.target,
    campuses: initial.target.campuses.map(campus => campusId(campus, master) || campus),
  } }));
  const [preview, setPreview] = useState<{ count: number; rows: StudentInfo[] }>();
  const task = useTask();
  const [cohort, setCohort] = useState<CohortStudent[]>();
  const [cohortError, setCohortError] = useState(false);
  const [cohortAttempt, setCohortAttempt] = useState(0);
  const target = form.target;
  useEffect(() => {
    let current = true;
    setCohortError(false);
    void call<{ rows: CohortStudent[] }>(identity, 'cohortOptions').then(({ rows }) => {
      if (current) setCohort(rows);
    }).catch(() => {
      if (current) setCohortError(true);
    });
    return () => { current = false; };
  }, [identity, cohortAttempt]);
  const students = cohort ?? [];
  const schoolScope = { campus: target.campuses };
  const programmeScope = { ...schoolScope, school: target.departments };
  const branchScope = { ...programmeScope, programme: target.programs.map(pair => pair.program) };
  const filterChoices = {
    campuses: activeAcademic(master.campuses).map(row => ({ value: row.id, label: row.label })),
    departments: academicOptions(master, 'school', schoolScope).map(row => ({ value: row.id, label: row.label })),
    specializations: academicOptions(master, 'branch', branchScope).map(row => ({ value: row.id, label: row.label })),
    batches: asChoices([...new Set(students.flatMap(row => row.batch ? [String(row.batch)] : []))].sort()),
    students: students.map(row => ({ value: row.uid, label: row.email && row.email !== row.name ? `${row.name} · ${row.email}` : row.name || row.uid }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  };
  const programChoices = academicOptions(master, 'programme', programmeScope).flatMap(program =>
    Array.from({ length: (program.semesters || 0) + 1 }, (_, semester) => ({ value: `${program.id}:${semester}`,
      label: semester ? `${program.label} · Semester ${semester}` : `${program.label} · All semesters` })));
  function change<Key extends keyof Campaign>(key: Key, value: Campaign[Key]) {
    setForm(old => ({ ...old, [key]: value })); setPreview(undefined);
  }
  function changeTarget(next: Cohort) {
    const departments = next.departments.filter(id => academicOptions(master, 'school', { campus: next.campuses }).some(row => row.id === id));
    const programmes = academicOptions(master, 'programme', { campus: next.campuses, school: departments });
    const programs = next.programs.filter(pair => programmes.some(row => row.id === pair.program && pair.semester <= (row.semesters || 0)));
    const branches = academicOptions(master, 'branch', { campus: next.campuses, school: departments, programme: programs.map(pair => pair.program) });
    change('target', { ...next, departments, programs, specializations: next.specializations.filter(id => branches.some(row => row.id === id)) });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (['Active', 'Scheduled'].includes(form.state) && (!preview || !window.confirm(`Apply this campaign to ${preview.count} students?`))) return;
    void task.run(() => save(form));
  }
  return <form className="panel ojt-panel" onSubmit={submit}>
    <h2>{initial.id ? 'Edit campaign' : 'New campaign'}</h2>
    <div className="ojt-grid">
      <label>Title<input value={form.title} required maxLength={120} onChange={event => change('title', event.target.value)} /></label>
      <label>Academic year<input value={form.year} required placeholder="2026–27" onChange={event => change('year', event.target.value)} /></label>
      <label>Opens on<input type="date" required value={form.openDate} onChange={event => change('openDate', event.target.value)} /></label>
      <label>Deadline<input type="date" required min={form.openDate} value={form.deadlineDate} onChange={event => change('deadlineDate', event.target.value)} /></label>
      <label>Campaign state<select value={form.state} onChange={event => change('state', event.target.value)}>{states.map(state => <option key={state}>{state}</option>)}</select></label>
      <label>Enforcement<select value={form.mode} onChange={event => change('mode', event.target.value)}>{modes.map(mode => <option key={mode}>{mode}</option>)}</select></label>
      <label>Unconfirmed OJT declaration<select value={form.pendingPolicy} onChange={event => change('pendingPolicy', event.target.value)}>
        <option value="never">OJT confirmation required</option><option value="temporary">Satisfies temporarily</option><option value="always">Satisfies the requirement</option></select></label>
      {form.pendingPolicy === 'temporary' && <label>Days before follow-up<input type="number" min={1} max={90} value={form.pendingDays} onChange={event => change('pendingDays', Number(event.target.value))} /></label>}
      <label>PDF limit (MB)<input type="number" min={1} max={5} value={form.maxMb} onChange={event => change('maxMb', Number(event.target.value))} /></label>
    </div>
    <label>Student instructions<textarea rows={3} maxLength={3500} value={form.instructions} onChange={event => change('instructions', event.target.value)} /></label>
    <fieldset><legend>Target students</legend><p>Select one or more options per filter. Leave a filter at All to include every value.</p>
      {cohortError ? <Notice error action={<button className="secondary" type="button" onClick={() => setCohortAttempt(value => value + 1)}>Retry</button>}>
        Could not load roster options.</Notice> : !cohort && <BrandLoading busy compact label="Loading roster options" />}
      <div className="ojt-grid">
        {Object.entries({ campuses: 'Campuses', departments: 'Departments', specializations: 'Specializations',
          batches: 'Graduation batches', students: 'Specific students' } as const).map(([key, label]) => {
          const field = key as keyof typeof filterChoices;
          return <CohortDropdown key={field} label={label} choices={filterChoices[field]} selected={target[field]}
            onChange={values => field === 'campuses' || field === 'departments' ? changeTarget({ ...target, [field]: values })
              : change('target', { ...target, [field]: values })} />;
        })}
        <CohortDropdown label="Programs and semesters" choices={programChoices}
          selected={target.programs.map(pair => `${pair.program}:${pair.semester}`)}
          onChange={values => changeTarget({ ...target, programs: values.map(value => {
            const separator = value.lastIndexOf(':');
            return { program: value.slice(0, separator), semester: Number(value.slice(separator + 1)) };
          }) })} />
      </div>
    </fieldset>
    <fieldset><legend>Access and verification</legend>
      {([['restrictJobs', 'Restrict student job features when this campaign blocks access'],
        ['verify', 'Require approval before restoring job access'],
        ['correctionBlocks', 'Require resubmission after corrections'], ['allowEdit', 'Allow students to revise submitted records']] as const)
        .map(([key, label]) => <label className="ojt-check" key={key}><input type="checkbox" checked={form[key]} onChange={event => change(key, event.target.checked)} />{label}</label>)}
    </fieldset>
    <fieldset><legend>Required for confirmed training</legend><div className="ojt-grid">
      <div>{Object.entries(statusFields).map(([key, label]) => <label key={key} className="ojt-check">
        <input type="checkbox" checked={form.requiredFields.includes(key)} onChange={event => change('requiredFields',
          event.target.checked ? [...form.requiredFields, key] : form.requiredFields.filter(item => item !== key))} />{label}</label>)}</div>
      <div>{Object.entries(docs).map(([key, label]) => <label key={key} className="ojt-check">
        <input type="checkbox" checked={form.requiredDocs.includes(key)} onChange={event => change('requiredDocs',
          event.target.checked ? [...form.requiredDocs, key] : form.requiredDocs.filter(item => item !== key))} />{label}</label>)}</div>
    </div></fieldset>
    <div className="ojt-actions"><button className="secondary" type="button" disabled={task.busy} onClick={() => void task.run(async () =>
      setPreview(await call(identity, 'preview', { campaign: form })))}>Preview cohort</button>
      <button className="primary" disabled={task.busy || (['Active', 'Scheduled'].includes(form.state) && !preview)}>Save campaign</button></div>
    {task.message && <Notice error>{task.message}</Notice>}
    {preview && <details open><summary>{preview.count} students matched</summary><ul>{preview.rows.map(row =>
      <li key={row.uid}>{row.name} · {row.program} {row.semester || ''} · {row.campus}</li>)}</ul></details>}
  </form>;
}

function RecordReview({ identity, row, campaign, refresh, close, manages, canReview, canDocuments, canManageJobAccess, offer, correction }: {
  identity: Identity; row: RecordRow; campaign: Campaign; refresh: () => Promise<void>; close: () => void; manages: boolean;
  canReview: boolean; canDocuments: boolean; canManageJobAccess: boolean; offer?: boolean; correction?: boolean;
}) {
  const { master } = useAcademicMaster();
  const task = useTask();
  const documents = useDocuments(identity, row, refresh);
  const [history, setHistory] = useState<History[]>();
  const [accessHistory, setAccessHistory] = useState<AccessEvent[]>();
  const [accessMode, setAccessMode] = useState<JobMode>();
  async function loadAccessHistory() {
    const result = await call<{ rows: AccessEvent[] }>(identity, 'jobAccessHistory', { campaignId: row.campaign, uid: row.uid });
    setAccessHistory(result.rows);
  }
  useEffect(() => { if (canManageJobAccess) void task.run(loadAccessHistory); }, [row.campaign, row.uid, canManageJobAccess]);
  useEffect(() => { if (offer && canDocuments && row.documents?.offer) documents.operation('file', 'offer'); }, [offer, row.uid]);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const combined = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'approveAndGrant';
    if (combined && !window.confirm('Approve the OJT submission and grant Job Portal access?')) return;
    const force = !combined && values.has('force');
    const status = combined ? 'Approved' : force ? 'Correction Required' : String(values.get('status'));
    if ((force || status === 'Exempted' || status === 'Not Submitted') && !window.confirm('Apply this change to the student’s OJT access?')) return;
    void task.run(async () => {
      await call(identity, 'review', { campaignId: row.campaign, uid: row.uid, status, remark: values.get('remark'), notes: values.get('notes'),
        mentor: values.get('mentor'), training: combined ? row.training : values.get('training'), force, deadline: values.get('deadline'),
        mode: values.get('mode'), expires: values.get('expires'),
        ...(combined ? { grantAccess: true, confirm: true } : {}),
        ...(force ? { requiredDocs: values.getAll('document'), requiredFields: values.getAll('field') } : {}) });
      await refresh();
      if (combined) await loadAccessHistory();
    });
  }
  return <ProfileDialog wide title={row.student.name}
    subtitle={`${row.student.program || '—'} · Semester ${row.student.semester || '—'} · ${campusLabel(row.student.campus, master)}`} onClose={close}>
    <section className="ojt-panel">
    <dl className="ojt-facts">
      <div><dt>Eligibility number</dt><dd>{row.student.eligibilityNumber || '—'}</dd></div>
      <div><dt>Department</dt><dd>{row.student.department || '—'}</dd></div>
      <div><dt>Graduation batch</dt><dd>{row.student.batch || '—'}</dd></div>
      <div><dt>Verification</dt><dd>{row.status}</dd></div>
      <div><dt>Training status</dt><dd>{row.training || 'Not confirmed'}</dd></div>
      <div><dt>Availability</dt><dd>{row.availability || '—'}</dd></div>
    </dl>
    {Object.entries(groups).map(([heading, fields]) => {
      const entries = Object.entries(fields).filter(([key]) => row.values?.[key]);
      return entries.length > 0 && <section className="ojt-record-section" key={heading}><h3>{heading}</h3>
        <dl className="ojt-facts">{entries.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{row.values?.[key]}</dd></div>)}</dl>
      </section>;
    })}
    {row.values?.explanation && <section className="ojt-record-section"><h3>Student explanation</h3><p>{row.values.explanation}</p></section>}
    {canDocuments && <section className="ojt-record-section"><h3>Documents</h3>
      {Object.keys(row.documents || {}).length ? <div className="ojt-actions">{Object.entries(row.documents || {}).map(([key, file]) =>
        <button key={key} className="secondary" disabled={documents.busy} onClick={() => documents.operation('file', key)}>
          Preview {docs[key as keyof typeof docs] || file.name}</button>)}</div> : <p className="metadata">No documents submitted.</p>}
    </section>}
    {documents.preview && <DocumentPreview file={documents.preview} close={documents.close} />}
    {documents.message && <Notice error>{documents.message}</Notice>}
    <JobAccessPanel access={row.jobAccess} editable={canManageJobAccess} history={accessHistory}
      requestHistory={() => void task.run(loadAccessHistory)} change={setAccessMode} />
    {accessMode && <JobAccessDialog mode={accessMode} student={row.student.name} close={() => setAccessMode(undefined)} apply={async remark => {
      await call(identity, 'jobAccess', { campaignId: row.campaign, uid: row.uid, mode: accessMode, remark, confirm: true });
      await Promise.all([refresh(), loadAccessHistory()]);
    }} />}
    {canReview && <form className="ojt-stack" onSubmit={save}>
      <h3>OJT verification</h3>
      <div className="ojt-grid"><label>Verification status<select name="status" defaultValue={correction ? 'Correction Required' : row.status}>
        {reviews.filter(status => manages ? !['Draft','Submitted'].includes(status) || status === row.status : !['Draft','Submitted','Exempted','Not Submitted'].includes(status)).map(status => <option key={status}>{status}</option>)}</select></label>
        <label>Training status<select name="training" defaultValue={row.training}>{lifecycle.map(status => <option key={status}>{status}</option>)}</select></label>
        {manages && <><label>Faculty mentor<input name="mentor" defaultValue={row.mentor} /></label><label>Exemption expiry<input name="expires" type="date" /></label></>}
      </div>
      <label>Student-visible reason or instructions<textarea name="remark" defaultValue={row.remark} maxLength={1400} /></label>
      <label>Internal notes<textarea name="notes" defaultValue={row.notes} maxLength={1800} /></label>
      {manages && <details><summary>Force an individual update</summary>
        <label className="ojt-check"><input type="checkbox" name="force" />Require this student to submit updated details</label>
        <div className="ojt-grid"><label>Enforcement<select name="mode" defaultValue="Mandatory">{modes.map(mode => <option key={mode}>{mode}</option>)}</select></label>
          <label>Student deadline<input name="deadline" type="date" defaultValue={row.override?.deadlineDate || campaign.deadlineDate} /></label></div>
        <div className="ojt-grid"><div>{Object.entries(statusFields).map(([key, label]) => <label className="ojt-check" key={key}>
          <input type="checkbox" name="field" value={key} defaultChecked={(row.override?.requiredFields || campaign.requiredFields).includes(key)} />{label}</label>)}</div>
          <div>{Object.entries(docs).map(([key, label]) => <label className="ojt-check" key={key}>
            <input type="checkbox" name="document" value={key} defaultChecked={(row.override?.requiredDocs || campaign.requiredDocs).includes(key)} />{label}</label>)}</div></div>
      </details>}
      <div className="ojt-actions"><button className="primary" disabled={task.busy}>Save review</button>
        {canManageJobAccess && ['Submitted', 'Under Review', 'Approved'].includes(row.status) &&
          <button type="submit" value="approveAndGrant" className="secondary" disabled={task.busy}>Approve OJT &amp; grant access</button>}
        <button type="button" className="secondary" disabled={task.busy} onClick={() => void task.run(async () => {
          setHistory((await call<{ rows: History[] }>(identity, 'history', { campaignId: row.campaign, uid: row.uid })).rows);
        })}>View history</button></div>
    </form>}
    {task.message && <Notice error>{task.message}</Notice>}
    {history && <ul>{history.map(event => <li key={event.id}>{event.action} {event.next || ''}</li>)}</ul>}
    </section>
  </ProfileDialog>;
}

export function AdminOjt({ identity }: { identity: Identity }) {
  const { master } = useAcademicMaster();
  const [tab, setTab] = useState(() => ojtLocation().tab);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [capabilities, setCapabilities] = useState({ manages: false, canReview: false, canDocuments: false, canExport: false, canManageJobAccess: false });
  const [id, setId] = useState(() => ojtLocation().campaign);
  const [records, setRecords] = useState<RecordRow[]>([]);
  const [filter, setFilter] = useState<Values>(() => ojtLocation().filters);
  const [applied, setApplied] = useState<Values>(() => ojtLocation().filters);
  const [selected, setSelected] = useState(() => ojtLocation().record);
  const [recordIntent, setRecordIntent] = useState<'offer' | 'correction'>();
  const [accessAction, setAccessAction] = useState<{ row: RecordRow; mode: JobMode }>();
  const [profile, setProfile] = useState<RecordRow>();
  const [checked, setChecked] = useState<string[]>([]);
  const [bulkMessage, setBulkMessage] = useState('');
  const [bulkConfirm, setBulkConfirm] = useState<{ operation: string; remark: string; expires: string }>();
  const [draft, setDraft] = useState<Campaign>();
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState('name');
  const recordRequest = useRef(0);
  const task = useTask();
  const campaign = campaigns.find(item => item.id === id);
  const studentTarget = new URLSearchParams(location.search).get('student') || '';
  async function loadRecords(campaignId: string) {
    const request = ++recordRequest.current;
    const result = await call<{ rows: RecordRow[] }>(identity, 'records', { campaignId });
    if (request === recordRequest.current) { setRecords(result.rows); setPage(0); setChecked([]); }
  }
  async function load() {
    const result = await call<{ rows: Campaign[] } & typeof capabilities>(identity, 'campaigns');
    setCampaigns(result.rows); setCapabilities(result);
    const next = result.rows.find(row => row.id === (ojtLocation().campaign || id))?.id || result.rows[0]?.id;
    if (next) { setId(next); await loadRecords(next); }
  }
  useEffect(() => {
    if (studentTarget) {
      setDraft({ ...emptyCampaign, target: { ...emptyCampaign.target, students: [studentTarget] } }); setTab('Campaigns');
    }
    void task.run(load);
  }, [identity, studentTarget]);
  function updateLocation(module: OjtModule, campaignId: string, record = '', replace = false, criteria = applied) {
    const location = new URL(window.location.href);
    location.searchParams.set('module', ojtModules[module][0]);
    if (campaignId) location.searchParams.set('campaign', campaignId);
    else location.searchParams.delete('campaign');
    if (record) location.searchParams.set('record', record);
    else location.searchParams.delete('record');
    location.searchParams.delete('student');
    for (const key of Object.keys(ojtLocation().filters)) location.searchParams.delete('f_' + key);
    for (const [key, value] of Object.entries(criteria)) if (value && key !== 'search') location.searchParams.set('f_' + key, value);
    if (location.href !== window.location.href) window.history[replace ? 'replaceState' : 'pushState'](null, '', location);
  }
  useEffect(() => {
    function onHistory() {
      const next = ojtLocation();
      const restoredCampaign = next.campaign || campaigns[0]?.id;
      setTab(next.tab); setSelected(next.record); setRecordIntent(undefined);
      setApplied(current => ({ ...next.filters, search: current.search || '' }));
      setFilter(current => ({ ...next.filters, search: current.search || '' }));
      setPage(0); setChecked([]);
      if (restoredCampaign && id !== restoredCampaign) {
        setId(restoredCampaign);
        setRecords([]);
        void task.run(() => loadRecords(restoredCampaign));
      }
    }
    window.addEventListener('popstate', onHistory);
    return () => window.removeEventListener('popstate', onHistory);
  }, [identity, id, campaigns]);
  function changeTab(next: OjtModule) {
    setSelected(''); setTab(next); setPage(0); setChecked([]);
    updateLocation(next, id);
  }
  function openRecord(row: RecordRow, intent?: 'offer' | 'correction') {
    setRecordIntent(intent); setSelected(row.uid); updateLocation(tab, id, row.uid);
  }
  const applicable = records.filter(row => row.assigned);
  const submitted = applicable.filter(row => row.submitted);
  const confirmed = applicable.filter(row => row.availability && !row.pending);
  const companies = new Map<string, { name: string; active: number; completed: number; industry: string }>();
  records.forEach(row => {
    const name = row.values?.company;
    if (!name || row.status !== 'Approved') return;
    const key = name.trim().toLowerCase();
    const value = companies.get(key) || { name, active: 0, completed: 0, industry: row.values?.industry || '' };
    if (row.training === 'Ongoing') value.active++;
    if (row.training === 'Completed') value.completed++;
    companies.set(key, value);
  });
  const totals = [['Eligible students', applicable.length], ['Submitted', submitted.length],
    ['Pending submissions', applicable.filter(row => ['Not Submitted', 'Draft', 'Correction Required', 'Rejected'].includes(row.status)).length], ['Confirmed OJT', confirmed.length],
    ['Without confirmed OJT', applicable.length - confirmed.length], ['Approved', applicable.filter(row => row.status === 'Approved').length],
    ['Pending verification', applicable.filter(row => ['Submitted', 'Under Review'].includes(row.status)).length],
    ['Job access allowed', applicable.filter(row => row.jobAccess?.effective === 'allowed').length],
    ['Job access restricted', applicable.filter(row => row.jobAccess?.effective === 'restricted').length],
    ['Corrections needed', applicable.filter(row => row.status === 'Correction Required').length],
    ['Overdue', applicable.filter(row => ['Not Submitted', 'Draft', 'Correction Required', 'Rejected'].includes(row.status) && Date.now() >= (row.override?.deadline || campaign?.deadline || Infinity)).length]];
  function bulkUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!checked.length || task.busy) return;
    setBulkConfirm({ operation: String(form.get('operation') || ''), remark: String(form.get('remark') || ''), expires: String(form.get('expires') || '') });
  }
  function executeBulk() {
    if (!bulkConfirm || task.busy) return;
    void task.run(async () => {
      const result = await call<{ succeeded: number; failed: number; failures?: { uid: string; message: string }[] }>(identity, 'bulk',
        { campaignId: id, students: checked, ...bulkConfirm, confirm: true });
      const reasons = result.failures?.map(failure => `${records.find(row => row.uid === failure.uid)?.student.name || failure.uid}: ${failure.message}`) || [];
      setBulkMessage([`${result.succeeded} updated. ${result.failed} failed.`, ...reasons].join(' '));
      setBulkConfirm(undefined);
      await loadRecords(id);
    });
  }
  const activeRow = records.find(row => row.uid === selected);
  const pending = (row: RecordRow) => ['Not Submitted', 'Draft', 'Correction Required', 'Rejected'].includes(row.status);
  const verify = (row: RecordRow) => ['Submitted', 'Under Review'].includes(row.status);
  const normalized = (value: unknown) => String(value ?? '').trim().toLowerCase().slice(0, 180);
  const sorted = records.filter(row => (tab === 'Pending submissions' ? pending(row) : tab === 'Verification queue' ? verify(row) : true)
    && (!applied.status || row.status === applied.status)
    && (!applied.access || 'mode:' + row.jobAccess?.mode === applied.access || 'effective:' + row.jobAccess?.effective === applied.access)
    && (['campus', 'program', 'department', 'batch', 'semester'] as const).every(field =>
      !applied[field] || (field === 'campus' ? campusId(row.student.campus, master) === applied.campus
        : normalized(row.student[field]) === normalized(applied[field])))
    && (!applied.search || normalized([row.student.name, row.student.eligibilityNumber, row.values?.company].join(' ')).includes(normalized(applied.search))))
    .sort((a, b) => (sort === 'status' ? a.status : a.student.name).localeCompare(sort === 'status' ? b.status : b.student.name));
  const visible = sorted.slice(page * 20, page * 20 + 20);
  const allChecked = visible.length > 0 && visible.every(row => checked.includes(row.uid));
  async function exportRecords(format: 'csv' | 'xlsx', selected?: string[]) {
    const result = await call<{ csv?: string; content?: string }>(identity, 'export', { campaignId: id, format,
      selected: selected || sorted.map(row => row.uid), filter: applied });
    const file = format === 'xlsx'
      ? new Blob([decode(result.content || '')], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
      : new Blob(['\ufeff', result.csv || ''], { type: 'text/csv;charset=utf-8' });
    download(file, `ojt-${selected ? 'selected' : 'records'}.${format}`);
  }
  return <section className="ojt-stack">
    <header className="ojt-page-header"><div><h1>OJT Management</h1><p>Manage training records, campaigns and student compliance.</p></div>
      {capabilities.manages && <button type="button" className="primary" onClick={() => {
        setDraft({ ...emptyCampaign }); changeTab('Campaigns');
      }}>New campaign</button>}</header>
    <OjtNavigation active={tab} modules={(Object.keys(ojtModules) as OjtModule[]).filter(module =>
      (module !== 'Campaigns' || capabilities.manages) && (module !== 'Reports & exports' || capabilities.canExport))}
      counts={{ 'Pending submissions': records.filter(pending).length, 'Verification queue': records.filter(verify).length }} navigate={changeTab} />
    <BrandLoading busy={task.busy} compact label="Loading OJT records" />
    {task.message && <Notice error action={<button className="secondary" onClick={() => void task.run(load)}>Retry</button>}>{task.message}</Notice>}
    {campaigns.length > 0 && <div className="ojt-campaign-toolbar"><label>Campaign<select value={id} onChange={event => {
      const next = event.target.value; setId(next); setSelected(''); setRecords([]); updateLocation(tab, next);
      void task.run(() => loadRecords(next));
    }} disabled={task.busy}>{campaigns.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
      {campaign && <div className="ojt-actions"><span className="metadata">{campaign.year}</span><span className="ojt-status">{campaign.state}</span></div>}
      <button type="button" className="secondary" disabled={task.busy} onClick={() => void task.run(load)}>Refresh</button>
    </div>}
    {tab === 'Campaigns' && capabilities.manages && <>
      <div className="ojt-actions">
        {campaign && <><button className="secondary" onClick={() => setDraft(campaign)}>Edit selected</button>
          <button className="secondary" onClick={() => setDraft({ ...campaign, id: undefined, title: campaign.title + ' copy', state: 'Draft' })}>Duplicate selected</button></>}</div>
      {draft && <CampaignForm key={draft.id || draft.title || 'new'} initial={draft} identity={identity} save={async form => {
        await call(identity, 'campaign', { id: form.id, campaign: form, confirm: true });
        setDraft(undefined); await load();
      }} />}
    </>}
    {!task.busy && (tab === 'Campaigns' && !capabilities.manages || tab === 'Reports & exports' && !capabilities.canExport) &&
      <Notice>You need the corresponding OJT permission to open this module.</Notice>}
    {tab !== 'Campaigns' && !campaign && !task.busy && <EmptyState title="No OJT campaigns yet." action={capabilities.manages && <button className="secondary" onClick={() => changeTab('Campaigns')}>Open campaigns</button>} />}
    {tab === 'Overview' && campaign && <OjtOverview metrics={totals} records={applicable} />}
    {tab === 'Company directory' && campaign && <section className="panel ojt-panel"><h2>Companies in approved records</h2>
      {companies.size ? <ul>{[...companies.values()].map(item => <li key={item.name}><strong>{item.name}</strong> · {item.industry || 'Sector unavailable'} · {item.active} ongoing · {item.completed} completed</li>)}</ul>
        : <p>No approved company records yet.</p>}</section>}
    {campaign && (['Student records', 'Pending submissions', 'Verification queue'].includes(tab) || tab === 'Reports & exports' && capabilities.canExport) &&
      <section className="panel ojt-panel">
        <h2>{tab}</h2>
        <form className="ojt-stack" onSubmit={event => {
          event.preventDefault(); setApplied(filter); setSelected(''); setPage(0); setChecked([]); updateLocation(tab, id, '', false, filter);
        }}>
          <div className="ojt-grid">
            <label>Student name, ID or company<input value={filter.search || ''} onChange={event => setFilter({ ...filter, search: event.target.value })} /></label>
            {Object.entries({ campus: activeAcademic(master.campuses), department: academicOptions(master, 'school', { campus: filter.campus }),
              program: academicOptions(master, 'programme', { campus: filter.campus, school: filter.department }),
              semester: Array.from({ length: Math.max(0, ...academicOptions(master, 'programme',
                { campus: filter.campus, school: filter.department, programme: filter.program }).map(row => row.semesters || 0)) }, (_, index) =>
                ({ id: String(index + 1), label: String(index + 1) })),
              batch: [...new Set(records.map(row => row.student.batch).filter(Boolean))].sort().map(value => ({ id: String(value), label: String(value) })),
            }).map(([key, choices]) => <label key={key}>{({ campus: 'Campus', department: 'School', program: 'Programme', semester: 'Semester', batch: 'Graduation batch' })[key as 'campus']}
              <select value={filter[key] || ''} onChange={event => setFilter({ ...filter, [key]: event.target.value,
                ...(key === 'campus' ? { department: '', program: '', semester: '' } : key === 'department' ? { program: '', semester: '' } :
                  key === 'program' ? { semester: '' } : {}) })}>
                <option value="">All</option>{choices.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</select></label>)}
            <label>Submission status<select value={filter.status || ''} onChange={event => setFilter({ ...filter, status: event.target.value })}>
              <option value="">All statuses</option>{reviews.map(status => <option key={status}>{status}</option>)}</select></label>
            <label>Job Portal access<select value={filter.access || ''} onChange={event => setFilter({ ...filter, access: event.target.value })}>
              <option value="">All students</option><option value="effective:allowed">Access allowed</option><option value="effective:restricted">Access restricted</option>
              <option value="mode:granted">Manually granted</option><option value="mode:restricted">Manually restricted</option><option value="mode:automatic">Automatic policy</option>
            </select></label>
            <label>Sort records<select value={sort} onChange={event => { setSort(event.target.value); setPage(0); }}><option value="name">Student name</option><option value="status">Submission status</option></select></label>
          </div>
          <div className="ojt-actions"><button className="primary" disabled={task.busy}>Apply filters</button>
            {capabilities.canExport && <><button type="button" className="secondary" disabled={task.busy} onClick={() => void task.run(() => exportRecords('csv'))}>
              Export filtered CSV</button><button type="button" className="secondary" disabled={task.busy}
                onClick={() => void task.run(() => exportRecords('xlsx'))}>Export filtered Excel</button></>}</div>
        </form>
        <p className="metadata">{sorted.length} records</p>
        {checked.length > 0 && (capabilities.manages || capabilities.canExport) && <OjtBulkToolbar count={checked.length} busy={task.busy}
          {...capabilities} mentors={[...new Set(records.flatMap(row => row.mentor ? [row.mentor] : []))].sort()}
          apply={bulkUpdate} download={() => void task.run(() => exportRecords('csv', checked))} clear={() => setChecked([])} />}
        {bulkConfirm && <ProfileDialog title="Confirm bulk action" subtitle={`${checked.length} selected students`}
          onClose={() => { if (!task.busy) setBulkConfirm(undefined); }}>
          {task.message && <Notice error>{task.message}</Notice>}
          <p>Confirm “{bulkActionLabel[bulkConfirm.operation]}” for these students.</p>
          <div className="ojt-actions"><button className="primary" disabled={task.busy} onClick={executeBulk}>Confirm action</button>
            <button className="secondary" disabled={task.busy} onClick={() => setBulkConfirm(undefined)}>Cancel</button></div>
        </ProfileDialog>}
        {bulkMessage && <Notice>{bulkMessage}</Notice>}
        {!task.busy && !sorted.length && <EmptyState title="No student records match this view." />}
        <div className="ojt-table" tabIndex={0} aria-label="Student OJT records"><table><thead><tr>
          <th scope="col"><input type="checkbox" aria-label="Select all students on this page" checked={allChecked}
            disabled={!visible.length || task.busy || (!capabilities.manages && !capabilities.canExport)} onChange={() => setChecked(previous => allChecked
              ? previous.filter(uid => !visible.some(row => row.uid === uid))
              : [...new Set([...previous, ...visible.map(row => row.uid)])].slice(0, 25))} /></th>
          {['Student', 'Academic group', 'Company & position', 'Dates', 'Stipend', 'Offer letter', 'Submission', 'Training', 'Job Portal access', 'Actions'].map(col => <th scope="col" key={col}>{col}</th>)}</tr></thead>
          <tbody>{visible.map(row => <tr key={row.uid}><td><input type="checkbox" aria-label={`Select ${row.student.name}`}
            checked={checked.includes(row.uid)} disabled={task.busy || (!capabilities.manages && !capabilities.canExport) || (!checked.includes(row.uid) && checked.length >= 25)}
            onChange={() => setChecked(previous => previous.includes(row.uid) ? previous.filter(uid => uid !== row.uid) : [...previous, row.uid])} /></td>
            <td><strong>{row.student.name}</strong><br />{row.student.eligibilityNumber}</td>
            <td>{row.student.program} {row.student.semester || ''}<br />{campusLabel(row.student.campus, master)}</td><td>{row.values?.company || '—'}<br />{row.values?.position}</td>
            <td>{row.values?.start || '—'}<br />{row.values?.end}{row.duration ? ` · ${row.duration} days` : ''}</td>
            <td>{row.values?.stipendType || '—'} {row.values?.stipend} {row.values?.currency}</td>
            <td>{row.documents?.offer ? 'Uploaded' : 'Missing'}</td><td><span className="ojt-status">{row.status}</span>{!row.assigned && ' · historical'}</td><td>{row.training || '—'}</td>
            <td><AccessIndicator access={row.jobAccess} /></td>
            <td><details className="ojt-row-actions" onBlur={event => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }} onKeyDown={event => {
              if (event.key !== 'Escape' || !event.currentTarget.open) return;
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary')?.focus();
            }} onClick={event => {
              if (event.target instanceof Element && event.target.closest('button')) event.currentTarget.open = false;
            }}><summary aria-label={`Actions for ${row.student.name}`}>⋯</summary>
              <div><button type="button" onClick={() => openRecord(row)}>Open record</button>
                {capabilities.canDocuments && row.documents?.offer && <button type="button" onClick={() => openRecord(row, 'offer')}>View offer letter</button>}
                {capabilities.canReview && <button type="button" onClick={() => openRecord(row, 'correction')}>Request update</button>}
                {capabilities.canManageJobAccess && <button type="button" onClick={() => setProfile(row)}>View student profile</button>}
                {capabilities.canManageJobAccess && (Object.keys(policyActions) as JobMode[]).filter(mode => mode !== row.jobAccess?.mode).map(mode =>
                  <button key={mode} type="button" onClick={() => setAccessAction({ row, mode })}>{policyActions[mode]}</button>)}
              </div>
            </details></td></tr>)}</tbody></table></div>
        <div className="ojt-actions"><button className="secondary" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page + 1}</span><button className="secondary" disabled={(page + 1) * 20 >= sorted.length} onClick={() => setPage(page + 1)}>Next</button></div>
      </section>}
    {activeRow && campaign && <RecordReview key={activeRow.uid + activeRow.status} identity={identity} row={activeRow} campaign={campaign}
      offer={recordIntent === 'offer'} correction={recordIntent === 'correction'} refresh={() => loadRecords(id)}
      close={() => { setSelected(''); updateLocation(tab, id, '', true); }} {...capabilities} />}
    {accessAction && <JobAccessDialog mode={accessAction.mode} student={accessAction.row.student.name} close={() => setAccessAction(undefined)}
      apply={async remark => {
        await call(identity, 'jobAccess', { campaignId: id, uid: accessAction.row.uid, mode: accessAction.mode, remark, confirm: true });
        await loadRecords(id);
      }} />}
    {profile && <ProfileDialog title={profile.student.name} onClose={() => setProfile(undefined)}>
      <StudentDetails identity={identity} row={{ uid: profile.uid, email: '' }} autoPreview />
    </ProfileDialog>}
  </section>;
}

export function StudentOjtSummary({ identity }: { identity: Identity }) {
  const [row, setRow] = useState<Pick<RecordRow, 'status' | 'training' | 'duration' | 'values'>>();
  useEffect(() => {
    let current = true;
    void call<{ row?: Pick<RecordRow, 'status' | 'training' | 'duration' | 'values'> }>(identity, 'summary')
      .then(result => { if (current) setRow(result.row); }).catch(() => {});
    return () => { current = false; };
  }, [identity]);
  return <section className="panel profile-info-card">
    <h2>On-the-Job Training</h2>
    {row && <dl className="ojt-facts">{Object.entries({
      Company: row.values?.company, Position: row.values?.position, Starts: row.values?.start, Ends: row.values?.end,
      Duration: row.duration && `${row.duration} days`, Verification: row.status, Training: row.training,
    }).filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    <a className="secondary" href="/ojt">View OJT details</a>
  </section>;
}

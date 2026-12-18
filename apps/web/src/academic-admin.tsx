import { useEffect, useState, type FormEvent } from 'react';
import { getFunctions, httpsCallable } from 'firebase/functions';
import type { Identity } from './firebase';
import { AcademicPathPicker, useAcademicMaster, type AcademicGroup, type AcademicMaster, type AcademicRecord } from './academic-master';
import { AcademicMappings } from './academic-mappings';
import { BrandLoading, Notice } from './ui';
import { ProfileDialog } from './profile-dialog';
import './ojt.css';

const modules = { campuses: 'Campuses', schools: 'Schools', programmes: 'Programmes', branches: 'Branches', mappings: 'Academic mappings' } as const;
type Module = keyof typeof modules;
type MigrationRow = { uid: string; name: string; email: string; update: Record<string, string | number>; issues: string[];
  existing: { campus: string; program: string; branch: string; semester: number } };
type MigrationPage = { rows: MigrationRow[]; next: string | null };
type Initialisation = { revision: number; missing: { group: string; label: string }[]; existing: { group: string; label: string }[];
  duplicates: { group: string; label: string; reason: string }[]; verificationLeads: { campus: string; programme: string; branch: string; source: string }[] };

export function AcademicAdmin({ identity }: { identity: Identity }) {
  const { master, reload } = useAcademicMaster();
  const [pending, setPending] = useState<AcademicMaster>();
  const [module, setModule] = useState<Module>('campuses');
  const [editor, setEditor] = useState<Partial<AcademicRecord>>();
  const [initialisation, setInitialisation] = useState<Initialisation>();
  const [page, setPage] = useState<MigrationPage>();
  const [cursor, setCursor] = useState<string>();
  const [resolution, setResolution] = useState<MigrationRow>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const catalog = pending || master;

  async function run(work: () => Promise<void>) {
    setBusy(true); setNotice(''); setError('');
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Academic catalogue request failed.'); }
    finally { setBusy(false); }
  }
  async function call<T>(action: string, data = {}) {
    return (await httpsCallable<object, T>(getFunctions(identity.auth.app), 'academicMaster')({ action, ...data })).data;
  }
  useEffect(() => {
    const uid = new URLSearchParams(location.search).get('student');
    if (uid) void run(async () => setResolution(await call<MigrationRow>('inspect', { uid })));
  }, [identity]);
  function saveRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || module === 'mappings') return;
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) || '').trim();
    const id = editor.id || value('id');
    if (!editor.id && catalog[module].some(item => item.id === id)) { setError('Choose a unique record ID.'); return; }
    const next: AcademicRecord = { id, label: value('label'), aliases: value('aliases').split('\n').map(alias => alias.trim()).filter(Boolean),
      active: fields.has('active'),
      ...(module === 'campuses' ? { name: value('name'), centre: value('centre') } : {}),
      ...(module === 'branches' ? { programmeIds: fields.getAll('programmeIds').map(String) } : {}),
      ...(module === 'programmes' ? { semesters: Number(fields.get('semesters')) } : {}) };
    setError('');
    setPending({ ...catalog, [module]: [...catalog[module].filter(item => item.id !== id), next] });
    setEditor(undefined);
  }
  function store() {
    void run(async () => {
      await call('save', { catalog, revision: catalog.revision || 0 });
      setPending(undefined); reload(); setNotice('Academic master saved.');
    });
  }
  function migrate(action: 'preview' | 'apply', after = cursor) {
    if (action === 'apply' && !window.confirm('Add verified IDs and flag unresolved values for the students in this page?')) return;
    void run(async () => {
      const result = await call<MigrationPage>(action, { cursor: after, confirm: action === 'apply' });
      setPage(result); setCursor(after);
      if (action === 'apply') setNotice('Academic IDs and review flags updated. Original academic values remain in the student records.');
    });
  }
  function resolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!resolution || !window.confirm('Apply this academic correction to the selected student?')) return;
    const data = new FormData(event.currentTarget);
    void run(async () => {
      await call('resolve', { uid: resolution.uid, campus: data.get('campus'), school: data.get('schoolId'),
        programme: data.get('programmeId'), branch: data.get('branchId'), semester: Number(data.get('semester')), confirm: true });
      setResolution(undefined);
      setPage(await call<MigrationPage>('preview', { cursor }));
      setNotice('Academic correction saved.');
    });
  }
  return <section className="ojt-stack">
    <header className="ojt-page-header"><div><h1>Academic Master Data</h1><p>Manage university campuses, programmes and the combinations students can select.</p></div>
      <div className="ojt-actions">
        <button type="button" className="secondary" disabled={busy || Boolean(pending)} onClick={() =>
          void run(async () => setInitialisation(await call<Initialisation>('initializePreview')))}>Initialize University Catalogue</button>
        <button type="button" className="primary" disabled={busy} onClick={store}>Save catalogue</button>
      </div></header>
    <p className="metadata">{catalog.campuses.length} campuses · {catalog.schools.length} schools · {catalog.programmes.length} programmes · {catalog.branches.length} branches · {catalog.mappings.length} campus mappings</p>
    <nav className="ojt-tabs" aria-label="Academic master sections">{(Object.keys(modules) as Module[]).map(key =>
      <button type="button" key={key} aria-current={module === key ? 'page' : undefined} onClick={() => { setModule(key); setEditor(undefined); setError(''); }}>
        {modules[key]}</button>)}</nav>
    {busy && <BrandLoading busy compact label="Updating academic master data" />}
    {notice && <Notice>{notice}</Notice>}{error && !editor && <Notice error>{error}</Notice>}
    {module === 'mappings' ? <AcademicMappings master={catalog} update={mappings => setPending({ ...catalog, mappings })} />
      : <section className="panel ojt-panel">
      <div className="ojt-actions"><h2>{modules[module]}</h2><button className="secondary" type="button" onClick={() => setEditor({ active: true })}>Add record</button></div>
      <div className="ojt-table"><table><thead><tr><th>ID</th><th>Display name</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        {catalog[module as AcademicGroup].map(record => <tr key={record.id}><td>{record.id}</td><td>{record.label}</td><td>{record.active ? 'Active' : 'Inactive'}</td>
          <td><button className="secondary" type="button" onClick={() => setEditor(record)}>Edit</button></td></tr>)}
      </tbody></table></div>
    </section>}
    {editor && <ProfileDialog title={editor.id ? `Edit ${editor.label}` : 'Add academic record'} onClose={() => setEditor(undefined)}>
      <form className="ojt-stack" onSubmit={saveRecord}>
        <label>Stable ID<input name="id" required readOnly={Boolean(editor.id)} defaultValue={editor.id} pattern="[A-Za-z0-9_-]+" maxLength={50} /></label>
        <label>Display name<input name="label" required defaultValue={editor.label} maxLength={120} /></label>
        {module === 'campuses' && <><label>Campus name<input name="name" defaultValue={editor.name} maxLength={120} /></label>
          <label>Centre name<input name="centre" defaultValue={editor.centre} maxLength={120} /></label></>}
        {module === 'programmes' && <label>Programme semesters<input name="semesters" type="number" min={1} max={16} defaultValue={editor.semesters} required /></label>}
        {module === 'branches' && <fieldset><legend>Applicable programmes</legend>{catalog.programmes.map(programme =>
          <label className="ojt-check" key={programme.id}><input type="checkbox" name="programmeIds" value={programme.id}
            defaultChecked={editor.programmeIds?.includes(programme.id)} />{programme.label}</label>)}</fieldset>}
        <label>Legacy aliases, one per line<textarea name="aliases" defaultValue={editor.aliases?.join('\n')} /></label>
        <label className="ojt-check"><input type="checkbox" name="active" defaultChecked={editor.active} />Active</label>
        {error && <Notice error>{error}</Notice>}<button type="submit" className="primary">Apply edit</button>
      </form>
    </ProfileDialog>}
    {initialisation && <ProfileDialog wide title="Initialize University Catalogue" onClose={() => { if (!busy) setInitialisation(undefined); }}>
      <div className="ojt-stack">
        <p>{initialisation.missing.length} missing entries · {initialisation.existing.length} existing entries · {initialisation.duplicates.length} potential conflicts</p>
        {error && <Notice error>{error}</Notice>}
        <details open><summary>Missing approved entries</summary><ul>{initialisation.missing.map((row, index) => <li key={index}>{row.group} · {row.label}</li>)}</ul></details>
        <details><summary>Existing records</summary><ul>{initialisation.existing.map((row, index) => <li key={index}>{row.group} · {row.label}</li>)}</ul></details>
        {initialisation.duplicates.length > 0 && <details open><summary>Potential duplicates</summary><ul>
          {initialisation.duplicates.map((row, index) => <li key={index}>{row.label} · {row.reason}</li>)}</ul></details>}
        <details open><summary>Locations for administrative verification</summary><ul>
          {initialisation.verificationLeads.map(row => <li key={row.branch}>{row.campus} · {row.programme} · {row.branch} <a href={row.source} target="_blank" rel="noreferrer">University reference</a></li>)}
        </ul></details>
        <button type="button" className="primary" disabled={busy} onClick={() => void run(async () => {
          const result = await call<Initialisation>('initializeApply', { revision: initialisation.revision, confirm: true });
          setInitialisation(undefined); setPending(undefined); reload();
          setNotice(`${result.missing.length} catalogue entries added. ${result.duplicates.length} potential conflicts skipped.`);
        })}>Import approved entries</button>
      </div>
    </ProfileDialog>}
    <section className="panel ojt-panel">
      <h2>Legacy academic records</h2><p>Preview one page at a time. Unrecognized or ambiguous fields go to administrative review.</p>
      <div className="ojt-actions"><button className="secondary" type="button" disabled={busy} onClick={() => { setCursor(undefined); migrate('preview', ''); }}>Preview migration</button>
        {page && <button className="primary" type="button" disabled={busy} onClick={() => migrate('apply')}>Apply this page</button>}
        {page?.next && <button className="secondary" type="button" disabled={busy} onClick={() => migrate('preview', page.next || '')}>Next page</button>}</div>
      {page && <p role="status">{page.rows.filter(row => !row.issues.length).length} resolved · {page.rows.filter(row => row.issues.length).length} need review on this page</p>}
      {page && <div className="ojt-table"><table><thead><tr><th>Student</th><th>Resolved IDs</th><th>Review flags</th><th>Action</th></tr></thead><tbody>
        {page.rows.map(row => <tr key={row.uid}><td>{row.name || row.email}</td><td>{Object.values(row.update).join(' · ') || '—'}</td>
          <td>{row.issues.join('; ') || 'Ready'}</td><td>{row.issues.length > 0 && <button type="button" className="secondary" onClick={() => setResolution(row)}>
            Resolve academic details</button>}</td></tr>)}</tbody></table></div>}
    </section>
    {resolution && <ProfileDialog title="Resolve academic details" subtitle={resolution.name || resolution.email}
      onClose={() => { if (!busy) setResolution(undefined); }}>
      <form className="ojt-stack" onSubmit={resolve}>
        <p>{resolution.issues.join('; ')}</p>
        <div className="ojt-grid"><AcademicPathPicker existing={resolution.existing} /></div>
        {error && <Notice error>{error}</Notice>}
        <button className="primary" disabled={busy}>Save correction</button>
      </form>
    </ProfileDialog>}
  </section>;
}

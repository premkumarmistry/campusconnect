import { useEffect, useState, type FormEvent } from 'react';
import {
  collection, doc, getDocs, limit, query, serverTimestamp, setDoc, startAfter, where, writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore/lite';
import type { Identity } from './firebase';
import { StudentDetails } from './job-interest';
import { BrandLoading, Notice } from './ui';
import { approveRosterRequests } from './roster-approval';
import { parseRosterFile, validateRosterRows, type RosterEntry } from './roster-file';
import { activeAcademic, campusId, campusLabel, findAcademic, filterAcademicPaths, useAcademicMaster, type AcademicMaster } from './academic-master';
import './roster-import.css';

type Matched = RosterEntry & { pending?: QueryDocumentSnapshot; approved?: QueryDocumentSnapshot };
const pageSize = 25;
const rosterPath = (identity: Identity, collegeId: string) => collection(identity.db, 'colleges', collegeId, 'studentRoster');
function academicImport(row: RosterEntry, master: AcademicMaster) {
  const campus = findAcademic(master.campuses, row.campus), school = findAcademic(master.schools, row.school);
  const program = findAcademic(master.programmes, row.program);
  const branch = findAcademic(master.branches.filter(record => !program || !record.programmeIds?.length || record.programmeIds.includes(program.id)), row.branch);
  const mapped = Boolean(campus && school && program && branch &&
    filterAcademicPaths(master, { campus: campus.id, school: school.id, programme: program.id, branch: branch.id }).length);
  const semester = Number(row.semester);
  return { campusId: campus?.active ? campus.id : '', schoolId: mapped ? school!.id : '', programmeId: program?.active ? program.id : '',
    branchId: mapped ? branch!.id : '', academicYear: mapped && Number.isInteger(semester) && semester >= 1 && semester <= (program?.semesters || 0)
      ? Math.ceil(semester / 2) : 0, academicReview: !(mapped && Number.isInteger(semester) && semester >= 1 && semester <= (program?.semesters || 0)) };
}
const stored = (row: RosterEntry, uid: string, master: AcademicMaster) => ({
  ...Object.fromEntries(Object.entries(row).filter(([key, value]) => ['email', 'name', 'branch', 'batch'].includes(key) || value)),
  ...Object.fromEntries(Object.entries(academicImport(row, master)).filter(([key, value]) => key === 'academicReview' || value)),
  branchKey: row.branch.toLowerCase(), updatedAt: serverTimestamp(), updatedBy: uid,
});

async function readRoster(identity: Identity, collegeId: string, branch: string, batch: string, cursor?: QueryDocumentSnapshot) {
  const page = (await getDocs(query(rosterPath(identity, collegeId),
    ...(branch.trim() ? [where('branchKey', '==', branch.trim().toLowerCase())] : []),
    ...(batch ? [where('batch', '==', Number(batch))] : []),
    ...(cursor ? [startAfter(cursor)] : []), limit(pageSize)))).docs;
  if (!page.length) return { rows: [], cursor: undefined };
  const emails = page.map(item => item.id);
  const [pending, approved] = await Promise.all([
    getDocs(query(collection(identity.db, 'studentRequests'), where('collegeId', '==', collegeId),
      where('email', 'in', emails), limit(50))),
    getDocs(query(collection(identity.db, 'memberships'), where('collegeId', '==', collegeId),
      where('role', '==', 'student'), where('active', '==', true), where('email', 'in', emails), limit(50))),
  ]);
  const index = (items: QueryDocumentSnapshot[]) => new Map(items.map(item => [item.get('email'), item]));
  const requests = index(pending.docs);
  const memberships = index(approved.docs);
  return {
    rows: page.map(item => ({ email: item.id, name: String(item.get('name')), branch: String(item.get('branch')),
      campus: String(item.get('campus') || ''), school: String(item.get('school') || ''), program: String(item.get('program') || ''),
      semester: String(item.get('semester') || ''),
      batch: Number(item.get('batch')), pending: requests.get(item.id), approved: memberships.get(item.id) })),
    cursor: page.length === pageSize ? page.at(-1) : undefined,
  };
}

function status(row: Matched) {
  if (row.approved) return 'Approved';
  if (row.pending?.get('emailVerified') === true) return 'Ready to approve';
  return row.pending ? 'Awaiting email verification' : 'Awaiting registration';
}
const eligible = (row: Matched) => !row.approved && row.pending?.get('emailVerified') === true;

export function ImportedRoster({ identity, collegeId, onChange }: {
  identity: Identity; collegeId: string; onChange: () => void;
}) {
  const { master } = useAcademicMaster();
  const [rows, setRows] = useState<Matched[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot>();
  const [filter, setFilter] = useState({ branch: '', batch: '' });
  const [draft, setDraft] = useState(filter);
  const [busy, setBusy] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof parseRosterFile>>>();
  const [fileName, setFileName] = useState('');
  const [editing, setEditing] = useState<Matched>();
  const [view, setView] = useState('');
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [loadFailed, setLoadFailed] = useState(false);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setNotice(undefined);
    try { await work(); }
    catch (error) {
      const reason = error instanceof Error ? error.message : '';
      setNotice({ text: reason.startsWith('Firebase:') || !reason
        ? 'The roster could not be updated. Check access and try again.' : reason, error: true });
    } finally { setBusy(false); }
  }

  async function load(filters = filter, next?: QueryDocumentSnapshot) {
    try {
      const page = await readRoster(identity, collegeId, filters.branch, filters.batch, next);
      setRows(current => next ? [...current, ...page.rows] : page.rows);
      setCursor(page.cursor);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
      throw new Error('The imported roster could not be loaded. Try refreshing.');
    }
  }
  useEffect(() => { void run(() => load()); }, [identity, collegeId]);

  const ready = rows.filter(eligible);
  function apply(filters: typeof filter) {
    void run(async () => { await load(filters); setFilter(filters); setSelection([]); setEditing(undefined); setView(''); });
  }

  function commitImport() {
    if (!preview?.entries.length || preview.errors.length) return;
    void run(async () => {
      const uid = identity.auth.currentUser?.uid;
      if (!uid) throw new Error('Sign in again before importing.');
      const batch = writeBatch(identity.db);
      for (const row of preview.entries) batch.set(doc(rosterPath(identity, collegeId), row.email), stored(row, uid, master), { merge: true });
      await batch.commit();
      const count = preview.entries.length;
      setPreview(undefined); setFileName(''); setSelection([]);
      const filters = { branch: '', batch: '' };
      setFilter(filters); setDraft(filters);
      setNotice({ text: `${count} roster entries saved. Verified students are ready for review.` });
      await load(filters);
    });
  }

  function approve() {
    const requests = ready.filter(row => selection.includes(row.email)).flatMap(row => row.pending ?? []);
    if (!requests.length) return;
    void run(async () => {
      const outcome = await approveRosterRequests(identity, collegeId, requests);
      setSelection(outcome.failed);
      if (outcome.approved.length) onChange();
      setNotice({ text: `${outcome.approved.length} approved. ${outcome.failed.length} could not be approved.`,
        error: outcome.failed.length > 0 });
      await load();
    });
  }

  function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    void run(async () => {
      const { entries, errors } = validateRosterRows([['Email', 'Name', 'Branch', 'Batch'],
        [editing.email, editing.name, editing.branch, editing.batch]]);
      if (errors.length) throw new Error(errors[0]);
      const uid = identity.auth.currentUser?.uid;
      if (!uid) throw new Error('Sign in again before saving.');
      await setDoc(doc(rosterPath(identity, collegeId), editing.email), stored({ ...editing, ...entries[0] }, uid, master), { merge: true });
      setEditing(undefined); setView('');
      setNotice({ text: 'Roster details saved.' });
      await load();
    });
  }

  return <div className="roster-import">
    {notice && <Notice error={notice.error}>{notice.text}</Notice>}
    <details open={preview ? true : undefined} className="roster-import-block">
      <summary>Upload student roster</summary>
      <p>Use Email, Branch and Batch (graduation year). Optionally include Name, Campus, School, Programme and Semester. Unresolved academic values will be flagged.</p>
      <div className="roster-import-actions">
        <label>Excel or CSV file<input type="file" accept=".xlsx,.csv" disabled={busy} onChange={event => {
          const input = event.currentTarget;
          const file = input.files?.[0];
          input.value = '';
          if (!file) return;
          setPreview(undefined); setFileName(file.name);
          void run(async () => setPreview(await parseRosterFile(file)));
        }} /></label>
        <a download="CampusConnect_Student_Roster.csv" href="data:text/csv;charset=utf-8,Email%2CName%2CBranch%2CBatch%0D%0A">Download CSV template</a>
      </div>
      {preview && <section aria-label="Import preview">
        <h3>{fileName}</h3>
        <p>{preview.entries.length} valid rows · {preview.errors.length} issues.</p>
        {preview.errors.length > 0 && <ul>{preview.errors.slice(0, 12).map(error => <li key={error}>{error}</li>)}</ul>}
        {preview.entries.length > 0 && <ul>{preview.entries.slice(0, 5).map(row =>
          <li key={row.email}>{row.email} · {row.branch} · {row.batch}
            {row.campus && ` · ${campusLabel(row.campus, master)}`}
            {academicImport(row, master).academicReview && ' · Academic review required'}</li>)}</ul>}
        <div className="roster-import-actions">
          <button type="button" disabled={busy || !preview.entries.length || preview.errors.length > 0} onClick={commitImport}>Save roster entries</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => { setPreview(undefined); setFileName(''); }}>Discard preview</button>
        </div>
      </section>}
    </details>

    <form className="roster-import-actions" onSubmit={event => { event.preventDefault(); apply(draft); }}>
      <label>Branch<select value={draft.branch} onChange={event => setDraft({ ...draft, branch: event.target.value })}>
        <option value="">All branches</option>{activeAcademic(master.branches).map(row => <option key={row.id} value={row.label}>{row.label}</option>)}</select></label>
      <label>Batch<input type="number" min={2000} max={2100} value={draft.batch} placeholder="Graduation year" onChange={event => setDraft({ ...draft, batch: event.target.value })} /></label>
      <button disabled={busy}>Apply filters</button>
      <button type="button" className="secondary" disabled={busy} onClick={() => {
        const clear = { branch: '', batch: '' }; setDraft(clear); apply(clear);
      }}>Clear filters</button>
      <button type="button" className="secondary" disabled={busy} onClick={() => apply(filter)}>Refresh</button>
    </form>
    <div className="roster-import-actions">
      <button type="button" className="secondary" disabled={busy || !ready.length} onClick={() => setSelection(ready.map(row => row.email))}>Select verified students</button>
      <button type="button" disabled={busy || !ready.some(row => selection.includes(row.email))} onClick={approve}>
        Approve selected ({ready.filter(row => selection.includes(row.email)).length})
      </button>
    </div>
    <BrandLoading busy={busy} compact label="Working on the roster" />
    {!busy && <p className="metadata" role="status">{`${rows.length} loaded · ${ready.length} ready to approve`}</p>}
    {!busy && !loadFailed && !rows.length && <p>No imported students match these filters.</p>}
    {editing && <form className="roster-import-block roster-import-actions" onSubmit={saveEdit}>
      <h3>Edit roster entry</h3>
      <label>Email<input value={editing.email} readOnly /></label>
      <label>Name<input maxLength={100} value={editing.name} onChange={event => setEditing({ ...editing, name: event.target.value })} /></label>
      <label>Branch<select required value={editing.branch} onChange={event => setEditing({ ...editing, branch: event.target.value })}>
        {editing.branch && !activeAcademic(master.branches).some(row => row.label === editing.branch) &&
          <option value={editing.branch}>{editing.branch} (historical)</option>}
        {activeAcademic(master.branches).map(row => <option key={row.id} value={row.label}>{row.label}</option>)}</select></label>
      <label>Batch<input type="number" required min={2000} max={2100} value={editing.batch || ''} onChange={event => setEditing({ ...editing, batch: Number(event.target.value) })} /></label>
      <button disabled={busy}>Save changes</button>
      <button type="button" className="secondary" onClick={() => setEditing(undefined)}>Cancel</button>
    </form>}
    <ul className="roster-list roster-directory">
      {rows.map(row => <li key={row.email}>
        <div className="roster-person">
          {eligible(row) && <input type="checkbox" aria-label={`Select ${row.email}`} checked={selection.includes(row.email)} disabled={busy}
            onChange={() => setSelection(current => current.includes(row.email) ? current.filter(email => email !== row.email) : [...current, row.email])} />}
          <div><strong>{row.name || row.email}</strong>
            {row.name && <span className="metadata">{row.email}</span>}
            <span className="metadata">{row.branch} · {row.batch} · {status(row)}</span></div>
        </div>
        <div className="roster-import-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => setEditing(row)}>Edit roster entry</button>
          {row.approved && <button type="button" className="secondary" onClick={() => setView(view === row.email ? '' : row.email)}>
            {view === row.email ? 'Hide profile' : 'View profile'}</button>}
        </div>
        {view === row.email && row.approved && <div className="roster-profile"><StudentDetails identity={identity} row={{ uid: row.approved.id, email: row.email }} /></div>}
      </li>)}
    </ul>
    {cursor && <button type="button" className="secondary" disabled={busy} onClick={() => void run(() => load(filter, cursor))}>Load more</button>}
  </div>;
}

import { useEffect, useState } from 'react';
import { ProfileDialog } from './profile-dialog';
import { campusLabel, findAcademic, useAcademicMaster } from './academic-master';
import {
  collection, doc, documentId, getDoc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, startAfter, Timestamp, where,
  type DocumentData, type QueryDocumentSnapshot,
} from 'firebase/firestore/lite';
import type { Identity } from './firebase';
import { ProfileAttachments } from './profile-attachments';
import { BrandLoading, EmptyState, Notice, PageHeader } from './ui';

const pageSize = 30;

export function PublishedInterestDirectory({ identity, collegeId }: { identity: Identity; collegeId: string }) {
  const [jobs, setJobs] = useState<QueryDocumentSnapshot[]>([]);
  const [selected, setSelected] = useState<QueryDocumentSnapshot>();
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [more, setMore] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    const source = collection(identity.db, 'colleges', collegeId, 'publishedJobs');
    void getDocs(query(source, orderBy('publishedAt', 'desc'), limit(pageSize))).then(result => {
      if (current) { setJobs(result.docs); setMore(result.docs.length === pageSize); }
    }).catch(() => { if (current) setMessage('Could not load job reports.'); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, [identity, collegeId, attempt]);

  async function loadMore() {
    const last = jobs.at(-1);
    if (!last) return;
    setBusy(true); setMessage('');
    try {
      const source = collection(identity.db, 'colleges', collegeId, 'publishedJobs');
      const page = await getDocs(query(source, orderBy('publishedAt', 'desc'), startAfter(last), limit(pageSize)));
      setJobs(previous => [...previous, ...page.docs]);
      setMore(page.docs.length === pageSize);
    } catch { setMessage('Could not load more reports.'); }
    finally { setBusy(false); }
  }

  return <section><PageHeader title="Interest reports" />
    <div className="panel">
      {selected ? <JobInterest key={selected.id} identity={identity} collegeId={collegeId} jobId={selected.id}
        title={String(selected.get('title'))} onBack={() => setSelected(undefined)} /> : <>
        {message && <Notice error action={<button className="secondary" onClick={() => {
          setMessage(''); setBusy(true); setAttempt(value => value + 1);
        }}>Retry</button>}>{message}</Notice>}
        <BrandLoading busy={busy} label="Loading reports" />
        {!busy && !message && !jobs.length && <EmptyState title="No published jobs to report on." />}
        <ul className="roster-list">{jobs.map(job => <li key={job.id}><div><strong>{String(job.get('title'))}</strong>
          <p className="metadata">{String(job.get('company'))}</p></div>
          <button className="secondary" onClick={() => setSelected(job)}>View report</button></li>)}</ul>
        {more && <button className="secondary" disabled={busy} onClick={() => void loadMore()}>Load more</button>}
      </>}
    </div>
  </section>;
}
type Row = { uid: string; email: string; requestedAt?: Date };
type StatusFilter = 'all' | 'requested' | 'unrecorded';
const dateFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
});
const profileFields = [
  ['Full name', 'name'], ['Eligibility number', 'eligibilityNumber'], ['Contact number', 'contactNumber'],
  ['Campus', 'campus'], ['Program', 'program'],
  ['Current semester', 'semester'], ['Branch', 'branch'], ['Graduation year', 'batch'],
] as const;

async function readInterestPage(identity: Identity, collegeId: string, jobId: string, cursor?: QueryDocumentSnapshot) {
  const records = collection(identity.db, 'colleges', collegeId, 'publishedJobs', jobId, 'interests');
  const page = await getDocs(cursor ? query(records, startAfter(cursor), limit(pageSize)) : query(records, limit(pageSize)));
  if (page.empty) return { rows: [], cursor: undefined };
  const requests = collection(identity.db, 'colleges', collegeId, 'publishedJobs', jobId, 'linkRequests');
  const matching = await getDocs(query(requests, where(documentId(), 'in', page.docs.map((item) => item.id)), limit(pageSize)));
  const firstRequests = new Map(matching.docs.map((item) => [item.id, item.get('requestedAt')]));
  const rows = await Promise.all(page.docs.map(async (item) => {
    const email = item.get('email');
    const time = firstRequests.get(item.id);
    const requestedAt = time instanceof Timestamp ? time.toDate() : undefined;
    if (typeof email === 'string' && email) return { uid: item.id, email, requestedAt };
    // Older interest records omitted email. Read the small membership record for those rows.
    const member = await getDoc(doc(identity.db, 'memberships', item.id)).catch(() => undefined);
    const legacyEmail = member?.data()?.email;
    return { uid: item.id, email: typeof legacyEmail === 'string' ? legacyEmail : '', requestedAt };
  }));
  return { rows, cursor: page.size === pageSize ? page.docs.at(-1) : undefined };
}

function matchesFilter(row: Row, filter: StatusFilter) {
  return filter === 'all' || Boolean(row.requestedAt) === (filter === 'requested');
}

function csvCell(value: string) {
  const safe = /^\s*[=+@-]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

function downloadReport(title: string, rows: Row[]) {
  const lines = [
    ['Student email', 'Employer link request', 'First request (India time)'],
    ...rows.map((row) => [row.email, row.requestedAt ? 'Recorded' : 'No record',
      row.requestedAt ? dateFormat.format(row.requestedAt) : '']),
  ];
  const csv = lines.map((line) => line.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  link.download = `${slug || 'job'}-student-interest.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function StudentDetails({ identity, row, autoPreview }: {
  identity: Identity; row: Pick<Row, 'uid' | 'email'>; autoPreview?: boolean;
}) {
  const { master } = useAcademicMaster();
  const [profile, setProfile] = useState<DocumentData | null>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setProfile(undefined);
    setError(false);
    void getDoc(doc(identity.db, 'students', row.uid)).then((snapshot) => {
      if (current) setProfile(snapshot.data() ?? null);
    }).catch(() => {
      if (current) setError(true);
    });
    return () => { current = false; };
  }, [identity, row.uid, attempt]);

  if (error) return <p role="alert">Could not load the student profile. <button className="text-button"
    onClick={() => setAttempt((value) => value + 1)}>Retry</button></p>;
  if (profile === undefined) return <BrandLoading busy compact label="Loading student profile" />;
  if (profile === null) return <p>This student’s profile is unavailable.</p>;

  const email = typeof profile.email === 'string' ? profile.email : row.email;
  return (
    <>
    <dl className="interest-profile">
      {email && <div><dt>Institutional email</dt><dd>{email}</dd></div>}
      {profileFields.map(([label, key]) => {
        const raw = profile[key];
        const value = key === 'campus' && typeof raw === 'string' ? campusLabel(raw, master) :
          key === 'branch' && typeof raw === 'string' ? findAcademic(master.branches, raw)?.label || raw : raw;
        return (typeof value === 'string' || typeof value === 'number') && value !== ''
          ? <div key={key}><dt>{label}</dt><dd>{value}</dd></div> : null;
      })}
    </dl>
    <ProfileAttachments identity={identity} uid={row.uid} autoPreview={autoPreview} />
    </>
  );
}

export function JobInterest({ identity, collegeId, jobId, title, onBack }: {
  identity: Identity; collegeId: string; jobId: string; title: string; onBack: () => void;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot>();
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Row>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState('');
  const visibleRows = rows.filter((row) => matchesFilter(row, statusFilter));
  const requestedCount = rows.filter((row) => row.requestedAt).length;

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    setSelected(undefined);
    void readInterestPage(identity, collegeId, jobId).then((page) => {
      if (!current) return;
      setRows(page.rows);
      setCursor(page.cursor);
    }).catch(() => {
      if (current) setError('Could not load student interest.');
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [identity, collegeId, jobId, attempt]);

  async function loadMore() {
    if (!cursor) return;
    setLoading(true);
    setError('');
    try {
      const page = await readInterestPage(identity, collegeId, jobId, cursor);
      setRows((current) => [...current, ...page.rows]);
      setCursor(page.cursor);
    } catch {
      setError('Could not load more students. Try again.');
    } finally {
      setLoading(false);
    }
  }

  async function exportCsv() {
    const uid = identity.auth.currentUser?.uid;
    if (!uid) return;
    setExporting(true);
    setNotice('');
    setError('');
    try {
      const collected = new Map<string, Row>();
      let after: QueryDocumentSnapshot | undefined;
      do {
        const page = await readInterestPage(identity, collegeId, jobId, after);
        for (const row of page.rows) {
          if (matchesFilter(row, statusFilter)) collected.set(row.uid, row);
        }
        after = page.cursor;
      } while (after);
      const reportRows = [...collected.values()];
      if (!reportRows.length) {
        setNotice('No students match the export filter.');
        return;
      }
      await setDoc(doc(collection(identity.db, 'colleges', collegeId, 'publishedJobs', jobId, 'reportExports')), {
        exportedBy: uid, exportedAt: serverTimestamp(), rowCount: reportRows.length, statusFilter,
      });
      downloadReport(title, reportRows);
      setNotice(`Exported ${reportRows.length} student ${reportRows.length === 1 ? 'record' : 'records'}.`);
    } catch {
      setError('The CSV could not be exported. Try again.');
    } finally {
      setExporting(false);
    }
  }

  return (
    <section aria-label="Student interest">
      <h2>{title}</h2>
      <p className="metadata">View student interest and employer link requests. Employers handle application submissions.</p>
      <dl className="report-metrics" aria-label={cursor ? 'Counts for loaded records' : 'Report counts'}>
        <div><dt>{cursor ? 'Interested students loaded' : 'Interested students'}</dt><dd>{rows.length}</dd></div>
        <div><dt>{cursor ? 'Link requests in loaded records' : 'Employer link requests'}</dt><dd>{requestedCount}</dd></div>
      </dl>
      <div className="account-actions">
        <label>Link status
          <select value={statusFilter} disabled={exporting} onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}>
            <option value="all">All interested students</option>
            <option value="requested">Link requested</option>
            <option value="unrecorded">No request recorded</option>
          </select>
        </label>
        <button className="primary" disabled={loading || exporting || rows.length === 0} onClick={() => void exportCsv()}>
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
        <button className="text-button" disabled={exporting} onClick={onBack}>Back to jobs</button>
        <button className="text-button" disabled={loading || exporting} onClick={() => setAttempt((value) => value + 1)}>Refresh</button>
      </div>
      <BrandLoading busy={loading} label="Loading interested students" />
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice error>{error}</Notice>}
      {!loading && !error && visibleRows.length === 0 && <EmptyState title={rows.length
        ? cursor ? 'No matches in the loaded records. Load more students to continue.' : 'No students match this filter.'
        : 'No students have recorded interest yet.'} />}
      {visibleRows.length > 0 && <div className="records-scroll"><table className="records-table">
        <thead><tr><th scope="col">Student email</th><th scope="col">Employer link</th><th scope="col">First request</th></tr></thead>
        <tbody>
        {visibleRows.map((row) => <tr key={row.uid}>
          <td>
            <button className="text-button" aria-haspopup="dialog" onClick={() => setSelected(row)}>
              {row.email || 'View student profile'}
            </button>
          </td>
          <td><span className={row.requestedAt ? 'tag tag--eligible' : 'metadata'}>
            {row.requestedAt ? 'Link requested' : 'No request recorded'}</span></td>
          <td>{row.requestedAt ? dateFormat.format(row.requestedAt) : '—'}</td>
        </tr>)}
        </tbody>
      </table></div>}
      {selected && <ProfileDialog title="Student profile" subtitle={selected.email} onClose={() => setSelected(undefined)}>
        <StudentDetails identity={identity} row={selected} autoPreview />
      </ProfileDialog>}
      {cursor && <button className="text-button" disabled={loading || exporting} onClick={() => void loadMore()}>Load more students</button>}
    </section>
  );
}

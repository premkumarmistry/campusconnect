import { useEffect, useState } from 'react';
import {
  collection, doc, getDocs, limit, query, startAfter, where, writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore/lite';
import type { Identity } from './firebase';
import { StudentDetails } from './job-interest';
import { BrandLoading, EmptyState, Notice, PageHeader, SegmentedControl } from './ui';

type Status = 'pending' | 'approved';
const pageSize = 50;

async function readPage(identity: Identity, collegeId: string, status: Status, cursor?: QueryDocumentSnapshot) {
  const approved = status === 'approved';
  const constraints = [
    where('collegeId', '==', collegeId),
    ...(approved ? [where('role', '==', 'student'), where('active', '==', true)] : []),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(pageSize),
  ];
  return (await getDocs(query(collection(identity.db, approved ? 'memberships' : 'studentRequests'), ...constraints))).docs;
}

function RosterList({ identity, collegeId, status, onApproved }: {
  identity: Identity; collegeId: string; status: Status; onApproved?: () => void;
}) {
  const [rows, setRows] = useState<QueryDocumentSnapshot[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot>();
  const [isLoading, setIsLoading] = useState(true);
  const [approving, setApproving] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string>();
  const term = search.trim().toLowerCase();
  const visible = rows.filter((row) => String(row.get('email')).toLowerCase().includes(term));

  useEffect(() => {
    let current = true;
    setIsLoading(true);
    setLoadError(false);
    void readPage(identity, collegeId, status).then((page) => {
      if (!current) return;
      setRows(page);
      setCursor(page.length === pageSize ? page.at(-1) : undefined);
    }).catch(() => {
      if (current) setLoadError(true);
    }).finally(() => {
      if (current) setIsLoading(false);
    });
    return () => { current = false; };
  }, [identity, collegeId, status, refresh]);

  async function loadMore() {
    if (!cursor) return;
    setIsLoading(true);
    setNotice(undefined);
    try {
      const page = await readPage(identity, collegeId, status, cursor);
      setRows((previous) => [...previous, ...page]);
      setCursor(page.length === pageSize ? page.at(-1) : undefined);
    } catch {
      setNotice({ text: 'More students could not be loaded. Try again.', error: true });
    } finally {
      setIsLoading(false);
    }
  }

  async function approve(row: QueryDocumentSnapshot) {
    const email = row.data().email;
    setApproving(row.id);
    setNotice(undefined);
    try {
      const batch = writeBatch(identity.db);
      batch.set(doc(identity.db, 'memberships', row.id), {
        email, collegeId, active: true, role: 'student',
      });
      batch.delete(doc(identity.db, 'studentRequests', row.id));
      await batch.commit();
      setRows((previous) => previous.filter((item) => item.id !== row.id));
      setNotice({ text: `${email} was approved.` });
      onApproved?.();
    } catch {
      setNotice({ text: 'Approval failed. Refresh the list and try again.', error: true });
    } finally {
      setApproving(undefined);
    }
  }

  if (loadError) {
    return <Notice error action={<button className="secondary"
      onClick={() => setRefresh((value) => value + 1)}>Retry</button>}>The roster could not be loaded.</Notice>;
  }

  return (
    <>
      {notice && <Notice error={notice.error}>{notice.text}</Notice>}
      <div className="roster-toolbar">
        <label>Find a loaded student by email
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
            placeholder="Search email" />
        </label>
        <button className="secondary" disabled={isLoading || approving !== undefined} onClick={() => {
          setSelected(undefined);
          setNotice(undefined);
          setRefresh((value) => value + 1);
        }}>Refresh roster</button>
      </div>
      <BrandLoading busy={isLoading} label="Loading student roster…" />
      {!isLoading && rows.length === 0 && <EmptyState title={status === 'pending' ? 'No pending students.' : 'No approved students.'} />}
      {rows.length > 0 && (
        <>
        <p className="metadata" aria-live="polite">{visible.length} shown · {rows.length} loaded</p>
        {visible.length === 0 && <EmptyState title="No loaded students match that email." />}
        <ul className="roster-list roster-directory">
          {visible.map((row) => {
            const email = String(row.data().email);
            const verified = row.data().emailVerified !== false;
            return <li key={row.id}>
              <div className="roster-person">
                <span className="roster-avatar" aria-hidden="true">{email.charAt(0).toUpperCase()}</span>
                <div>
                  <strong>{email}</strong>
                  <span className="metadata">{status === 'approved' ? 'Approved' : verified ? 'Email verified' : 'Awaiting email verification'}</span>
                </div>
              </div>
              {status === 'pending' && verified && <button className="primary" type="button"
                aria-label={`Approve ${email}`} disabled={approving !== undefined || isLoading}
                onClick={() => void approve(row)}>{approving === row.id ? 'Approving…' : 'Approve'}</button>}
              {status === 'approved' && <button className="secondary" type="button"
                aria-label={`${selected === row.id ? 'Hide' : 'View'} profile for ${email}`}
                aria-expanded={selected === row.id}
                onClick={() => setSelected(selected === row.id ? undefined : row.id)}>
                {selected === row.id ? 'Hide profile' : 'View profile'}
              </button>}
              {status === 'approved' && selected === row.id && <div className="roster-profile">
                <StudentDetails identity={identity} row={{ uid: row.id, email }} />
              </div>}
            </li>;
          })}
        </ul>
        </>
      )}
      <div className="account-actions">
        {cursor && <button className="text-button" disabled={isLoading || approving !== undefined}
          onClick={() => void loadMore()}>Load more</button>}
      </div>
    </>
  );
}

export function StudentRoster({ identity, collegeId }: { identity: Identity; collegeId: string }) {
  const [status, setStatus] = useState<Status>('pending');
  const [hasOpenedApproved, setHasOpenedApproved] = useState(false);
  const [approvedVersion, setApprovedVersion] = useState(0);
  return (
    <section aria-label="Student roster">
      <PageHeader title="Student management" description="Review pending requests and approved students." />
      <div className="panel section-body">
        <SegmentedControl<Status> label="Roster status" value={status} onChange={(next) => {
          setStatus(next);
          if (next === 'approved') setHasOpenedApproved(true);
        }}
          options={[{ value: 'pending', label: 'Pending' }, { value: 'approved', label: 'Approved' }]} />
        {status === 'pending' && <p className="metadata">Confirm the student is eligible before approving access.</p>}
        <div hidden={status !== 'pending'}>
          <RosterList identity={identity} collegeId={collegeId} status="pending"
            onApproved={() => setApprovedVersion((version) => version + 1)} />
        </div>
        {hasOpenedApproved && <div hidden={status !== 'approved'}>
          <RosterList key={approvedVersion} identity={identity} collegeId={collegeId} status="approved" />
        </div>}
      </div>
    </section>
  );
}

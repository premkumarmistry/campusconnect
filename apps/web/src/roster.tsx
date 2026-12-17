import { useEffect, useState } from 'react';
import { approveRosterRequests } from './roster-approval';
import { ImportedRoster } from './roster-import';
import {
  collection, doc, getDocs, limit, query, startAfter, where,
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
  const [checked, setChecked] = useState<string[]>([]);
  const term = search.trim().toLowerCase();
  const visible = rows.filter((row) => String(row.get('email')).toLowerCase().includes(term));

  const verifiedVisible = visible.filter(row => row.get('emailVerified') === true);
  const checkedVisible = verifiedVisible.filter(row => checked.includes(row.id));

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

  async function approve(requests: QueryDocumentSnapshot[], key: string) {
    setApproving(key);
    setNotice(undefined);
    try {
      const { approved, failed } = await approveRosterRequests(identity, collegeId, requests);
      setRows((previous) => previous.filter(item => !approved.includes(item.id)));
      setChecked(previous => previous.filter(id => !approved.includes(id)));
      setNotice({ text: failed.length ? `${approved.length} approved. ${failed.length} could not be approved. Refresh and try again.`
        : `${approved.length} student${approved.length === 1 ? '' : 's'} approved.`, error: failed.length > 0 });
      if (approved.length) onApproved?.();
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
          setChecked([]);
          setNotice(undefined);
          setRefresh((value) => value + 1);
        }}>Refresh roster</button>
      </div>
      {status === 'pending' && verifiedVisible.length > 0 && <div className="roster-import-actions">
        <button type="button" className="secondary" disabled={Boolean(approving) || isLoading}
          onClick={() => setChecked(verifiedVisible.map(row => row.id))}>Select visible verified students</button>
        <button type="button" disabled={!checkedVisible.length || Boolean(approving) || isLoading}
          onClick={() => void approve(checkedVisible, 'bulk')}>Approve selected ({checkedVisible.length})</button>
        {checked.length > 0 && <button type="button" className="secondary" onClick={() => setChecked([])}>Clear selection</button>}
      </div>}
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
                 {status === 'pending' && row.get('emailVerified') === true && <input type="checkbox"
                  aria-label={`Select ${email} for approval`} disabled={Boolean(approving)} checked={checked.includes(row.id)}
                  onChange={() => setChecked(previous => previous.includes(row.id)
                    ? previous.filter(id => id !== row.id) : [...previous, row.id])} />}
                <span className="roster-avatar"  aria-hidden="true">{email.charAt(0).toUpperCase()}</span>
                <div>
                  <strong>{email}</strong>
                  <span className="metadata">{status === 'approved' ? 'Approved' : verified ? 'Email verified' : 'Awaiting email verification'}</span>
                </div>
              </div>
              {status === 'pending' && verified && <button className="primary" type="button"
                aria-label={`Approve ${email}`} disabled={approving !== undefined || isLoading}
                onClick={() => void approve([row], row.id)}>{approving === row.id ? 'Approving…' : 'Approve'}</button>}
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
  const [status, setStatus] = useState<Status | 'imported'>('pending');
  const [hasOpenedApproved, setHasOpenedApproved] = useState(false);
  const [approvedVersion, setApprovedVersion] = useState(0);
  const [pendingVersion, setPendingVersion] = useState(0);
  return (
    <section aria-label="Student roster">
      <PageHeader title="Student management" description="Import the roster, approve verified students and manage records by branch or batch." />
      <div className="panel section-body">
        <SegmentedControl<Status | 'imported'> label="Roster status" value={status} onChange={(next) => {
          setStatus(next);
          if (next === 'approved') setHasOpenedApproved(true);
        }}
          options={[{ value: 'pending', label: 'Pending' }, { value: 'approved', label: 'Approved' }, { value: 'imported', label: 'Import & manage' }]} />
        {status === 'pending' && <p className="metadata">Confirm the student is eligible before approving access.</p>}
        <div hidden={status !== 'pending'}>
          <RosterList key={pendingVersion} identity={identity} collegeId={collegeId} status="pending"
            onApproved={() => setApprovedVersion((version) => version + 1)} />
        </div>
        {status === 'imported' && <ImportedRoster identity={identity} collegeId={collegeId} onChange={() => {
          setPendingVersion(version => version + 1); setApprovedVersion(version => version + 1);
        }} />}
        {hasOpenedApproved && <div hidden={status !== 'approved'}>
          <RosterList key={approvedVersion} identity={identity} collegeId={collegeId} status="approved" />
        </div>}
      </div>
    </section>
  );
}

import { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, limit, orderBy, query, startAfter,
  type QueryDocumentSnapshot } from 'firebase/firestore/lite';
import type { Identity } from './firebase';
import { formatDeadline, type Job } from './jobs';
import { publishedJob } from './opportunities';
import { BrandLoading, EmptyState, Notice, PageHeader } from './ui';

type Entry = { id: string; recordedAt: string; job?: Job };
const pageSize = 20;

export function OpportunityHistory({ identity, collegeId, bookmarks = false }: {
  identity: Identity; collegeId: string; bookmarks?: boolean;
}) {
  const uid = identity.auth.currentUser!.uid;
  const [entries, setEntries] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot>();
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [request, setRequest] = useState<{ after?: QueryDocumentSnapshot }>({});

  useEffect(() => {
    let current = true;
    const history = collection(identity.db, 'colleges', collegeId, 'studentHistories', uid, bookmarks ? 'bookmarks' : 'opportunities');
    const jobs = collection(identity.db, 'colleges', collegeId, 'publishedJobs');
    const page = query(history, orderBy('recordedAt', 'desc'), limit(pageSize),
      ...(request.after ? [startAfter(request.after)] : []));
    void getDocs(page).then(async ({ docs }) => {
      const result = await Promise.all(docs.map(async (item): Promise<Entry> => {
        const job = await getDoc(doc(jobs, item.id));
        return { id: item.id, recordedAt: item.data().recordedAt.toDate().toISOString(),
          job: job.exists() ? publishedJob(job.id, job.data()) : undefined };
      }));
      if (!current) return;
      setEntries((previous) => request.after ? [...previous, ...result] : result);
      setCursor(docs[docs.length - 1]);
      setHasMore(docs.length === pageSize);
    }).catch(() => {
      if (current) setError(true);
    }).finally(() => {
      if (current) setBusy(false);
    });
    return () => { current = false; };
  }, [identity, collegeId, uid, request, bookmarks]);

  function load(after?: QueryDocumentSnapshot) {
    setBusy(true);
    setError(false);
    setRequest({ after });
  }

  const now = Date.now();
  return <section>
    <PageHeader title={bookmarks ? 'Saved Jobs' : 'Applied Jobs'} description={bookmarks
      ? 'Revisit jobs you’ve bookmarked.' : 'Track jobs you’ve marked as interested and check their deadlines.'} />
    {!bookmarks && entries.length > 0 && <p className="history-note">Submit each application on the employer’s site.</p>}
    {!busy && !error && entries.length === 0 &&
      <EmptyState title="No saved opportunities yet" action={<a className="secondary" href="/">Explore jobs</a>} />}
    <ul className={bookmarks ? 'job-list' : 'opportunity-timeline'}>
      {entries.map(({ id, job, recordedAt }) => {
        const remaining = job?.deadlineAt ? Date.parse(job.deadlineAt) - now : undefined;
        const closed = job?.closed || (remaining !== undefined && remaining <= 0);
        const closingSoon = !closed && job?.applicationEnabled && remaining !== undefined && remaining <= 72 * 60 * 60 * 1000;
        return (
        <li className="panel job-card" key={id}>
          {job && <p className="company">{job.company}</p>}
          <h2>{job?.title ?? 'Opportunity unavailable'}</h2>
          <p className="metadata">{bookmarks ? 'Saved' : 'Interest recorded'} {formatDeadline(recordedAt)}</p>
          {job?.deadlineAt && !closed && <p className={closingSoon ? 'deadline-reminder' : 'metadata'}>
            {closingSoon ? 'Closing soon' : 'Deadline'} · {formatDeadline(job.deadlineAt)} (India time)
          </p>}
          {job && <div className="card-footer">
            <span className="tag">{closed
              ? 'Applications closed' : job.applicationEnabled ? 'Applications open' : 'Applications unavailable'}</span>
            <a className="secondary" href={`/j/${id}`}>View job</a>
          </div>}
        </li>
        );
      })}
    </ul>
    <BrandLoading busy={busy} label="Loading your opportunities" />
    {error && <Notice error>Could not load your opportunities.{' '}
      <button className="text-button" onClick={() => load(request.after)}>Try again</button></Notice>}
    {hasMore && !error && <button className="secondary" disabled={busy} onClick={() => load(cursor)}>Load more</button>}
  </section>;
}

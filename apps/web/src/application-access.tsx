import { BrandLoading } from './ui';
import { useEffect, useState } from 'react';
import { doc, getDoc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore/lite';
import type { Identity } from './firebase';

export function ApplicationAccess({ identity, collegeId, jobId, deadlineAt }: {
  identity: Identity; collegeId: string; jobId: string; deadlineAt?: string;
}) {
  const [interested, setInterested] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const uid = identity.auth.currentUser?.uid;
  const email = identity.auth.currentUser?.email;
  const isClosed = () => Boolean(deadlineAt && Date.now() > Date.parse(deadlineAt));

  useEffect(() => {
    if (!uid) return;
    let current = true;
    setInterested(undefined);
    setError('');
    const reference = doc(identity.db, 'colleges', collegeId, 'publishedJobs', jobId, 'interests', uid);
    void getDoc(reference).then((record) => {
      if (current) setInterested(record.exists());
    }).catch(() => {
      if (current) setError('Could not check your interest status.');
    });
    return () => { current = false; };
  }, [identity, collegeId, jobId, uid, attempt]);

  async function recordInterest() {
    if (!uid || !email || isClosed()) return;
    setBusy(true);
    setError('');
    const reference = doc(identity.db, 'colleges', collegeId, 'publishedJobs', jobId, 'interests', uid);
    try {
      const history = doc(identity.db, 'colleges', collegeId, 'studentHistories', uid, 'opportunities', jobId);
      const batch = writeBatch(identity.db);
      batch.set(reference, { email });
      batch.set(history, { recordedAt: serverTimestamp() });
      await batch.commit();
      setInterested(true);
    } catch {
      // Another tab or an earlier attempt may have committed the unique record.
      const recorded = await getDoc(reference).then((record) => record.exists()).catch(() => false);
      if (recorded) setInterested(true);
      else setError('Could not record interest. Refresh the opportunity and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function openApplication() {
    if (!uid || isClosed()) return;
    setBusy(true);
    setError('');
    try {
      const request = doc(identity.db, 'colleges', collegeId, 'publishedJobs', jobId, 'linkRequests', uid);
      if (!(await getDoc(request)).exists()) {
        try {
          await setDoc(request, { requestedAt: serverTimestamp() });
        } catch (error) {
          // Another tab may have recorded the first request while this one was in flight.
          if (!(await getDoc(request)).exists()) throw error;
        }
      }
      const destination = await getDoc(doc(identity.db, 'colleges', collegeId, 'jobDestinations', jobId));
      const url = new URL(destination.data()?.url);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid destination');
      window.location.assign(url.href);
    } catch {
      setError('Could not open the application. The deadline or your access may have changed. Refresh the job and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="publication" aria-label="Application access">
      <h2>Apply</h2>
      {interested && <p role="status">Interest recorded. Submit your application on the employer’s site.</p>}
      {isClosed() ? <p>The application deadline has passed.</p> : (
        <>
          {interested === undefined && !error && <BrandLoading busy compact label="Checking application access" />}
          {interested !== undefined && (
            <button className="primary" type="button" disabled={busy}
              onClick={() => void (interested ? openApplication() : recordInterest())}>
              {busy ? 'Please wait…' : interested ? 'Open employer application' : 'I’m interested'}
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error} {interested === undefined &&
        <button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Retry</button>}</p>}
    </section>
  );
}

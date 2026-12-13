import { useEffect, useState } from 'react';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore/lite';
import type { Identity } from './firebase';

export function JobBookmark({ identity, collegeId, jobId }: { identity: Identity; collegeId: string; jobId: string }) {
  const uid = identity.auth.currentUser!.uid;
  const [saved, setSaved] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    setSaved(undefined);
    setError('');
    const reference = doc(identity.db, 'colleges', collegeId, 'studentHistories', uid, 'bookmarks', jobId);
    void getDoc(reference).then((record) => {
      if (current) setSaved(record.exists());
    }).catch(() => {
      if (current) setError('Could not load the bookmark.');
    });
    return () => { current = false; };
  }, [identity, collegeId, uid, jobId, attempt]);

  async function toggle() {
    setBusy(true);
    setError('');
    const reference = doc(identity.db, 'colleges', collegeId, 'studentHistories', uid, 'bookmarks', jobId);
    try {
      if (saved) await deleteDoc(reference);
      else await setDoc(reference, { recordedAt: serverTimestamp() });
      setSaved(!saved);
    } catch {
      const current = await getDoc(reference).catch(() => undefined);
      if (current && current.exists() !== saved) setSaved(current.exists());
      else setError('Could not update the bookmark. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="account-actions">
    {saved !== undefined && <button className="secondary" type="button" disabled={busy} aria-pressed={saved}
      onClick={() => void toggle()}>{busy ? 'Saving…' : saved ? 'Remove from Saved Jobs' : 'Save job'}</button>}
    {error && <p role="alert">{error}{saved === undefined && (
      <> <button className="text-button" onClick={() => setAttempt((value) => value + 1)}>Try again</button></>
    )}</p>}
  </div>;
}

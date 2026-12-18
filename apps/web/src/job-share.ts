import { doc, getDoc, setDoc } from 'firebase/firestore/lite';
import type { Identity } from './firebase';

const shortCode = /^~[A-Za-z0-9_-]{9}$/;

export async function createJobShareCode(identity: Identity, collegeId: string, jobId: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(jobId));
  const encoded = btoa(String.fromCharCode(...new Uint8Array(digest))).replaceAll('+', '-').replaceAll('/', '_');
  for (const offset of [0, 9, 18, 27]) {
    const code = '~' + encoded.slice(offset, offset + 9);
    const ref = doc(identity.db, 'colleges', collegeId, 'jobShareCodes', code);
    const entry = await getDoc(ref);
    if (entry.exists()) {
      if (entry.get('jobId') === jobId) return code;
      continue;
    }
    try {
      await setDoc(ref, { jobId });
      return code;
    } catch (error) {
      const latest = await getDoc(ref);
      if (!latest.exists()) throw error;
      if (latest.get('jobId') === jobId) return code;
    }
  }
  throw new Error('No available short code');
}

export async function resolveJobShareCode(identity: Identity, collegeId: string, token: string) {
  if (!shortCode.test(token)) return token;
  const share = await getDoc(doc(identity.db, 'colleges', collegeId, 'jobShareCodes', token));
  return share.exists() ? String(share.get('jobId')) : undefined;
}

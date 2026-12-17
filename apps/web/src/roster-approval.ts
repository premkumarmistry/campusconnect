import { writeBatch, doc, type QueryDocumentSnapshot } from 'firebase/firestore/lite';
import type { Identity } from './firebase';

export async function approveRosterRequests(identity: Identity, collegeId: string, rows: QueryDocumentSnapshot[]) {
  const approved: string[] = [];
  const failed: string[] = [];
  for (let offset = 0; offset < rows.length; offset += 5) {
    await Promise.all(rows.slice(offset, offset + 5).map(async row => {
      const email = String(row.get('email'));
      try {
        const batch = writeBatch(identity.db);
        batch.set(doc(identity.db, 'memberships', row.id), { email, collegeId, active: true, role: 'student' });
        batch.delete(doc(identity.db, 'studentRequests', row.id));
        await batch.commit();
        approved.push(row.id);
      } catch {
        failed.push(email);
      }
    }));
  }
  return { approved, failed };
}

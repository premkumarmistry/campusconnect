import { useState, type FormEvent } from 'react';
import { ProfileDialog } from './profile-dialog';
import { Notice } from './ui';

export type JobMode = 'automatic' | 'granted' | 'restricted';
export type JobAccess = { mode: JobMode; effective: 'allowed' | 'restricted'; changedAt?: number };
export type AccessEvent = { id: string; actor: string; actorName?: string; date: number; mode: JobMode; previous: JobMode;
  reason: string; source: 'individual' | 'bulk' };
export const policyLabels = { automatic: 'Automatic', granted: 'Admin granted', restricted: 'Admin restricted' } as const;
export const policyActions = { automatic: 'Restore automatic policy', granted: 'Grant Job Portal access', restricted: 'Revoke Job Portal access' } as const;

export function AccessIndicator({ access }: { access?: JobAccess }) {
  return access ? <div className="ojt-access-indicator"><span className="ojt-status" data-access={access.effective}>
    {access.effective === 'allowed' ? 'Allowed' : 'Restricted'}</span><small>{policyLabels[access.mode]}</small></div>
    : <span className="metadata">Pending evaluation</span>;
}

export function JobAccessDialog({ mode, student, close, apply }: {
  mode: JobMode; student: string; close: () => void; apply: (reason: string) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const reason = String(new FormData(event.currentTarget).get('reason') || '').trim();
    if (mode === 'restricted' && !reason) { setError('Enter a reason for restricting access.'); return; }
    setBusy(true); setError('');
    try { await apply(reason); close(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not update access.'); }
    finally { setBusy(false); }
  }
  return <ProfileDialog title={policyActions[mode]} subtitle={student} onClose={() => { if (!busy) close(); }}>
    <form className="ojt-stack" onSubmit={submit}>
      <p>This policy applies across all OJT campaigns for this student. Their OJT verification and training status will stay as recorded.</p>
      <label>Administrative reason {mode !== 'restricted' && '(optional)'}
        <textarea name="reason" maxLength={1400} rows={3} required={mode === 'restricted'} disabled={busy} /></label>
      {error && <Notice error>{error}</Notice>}
      <div className="ojt-actions"><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Confirm change'}</button>
        <button type="button" className="secondary" disabled={busy} onClick={close}>Cancel</button></div>
    </form>
  </ProfileDialog>;
}

export function JobAccessPanel({ access, editable, history, requestHistory, change }: {
  access?: JobAccess; editable: boolean; history?: AccessEvent[]; requestHistory: () => void; change: (mode: JobMode) => void;
}) {
  const last = history?.[0];
  return <section className="ojt-access-panel">
    <h3>Job Portal access</h3><AccessIndicator access={access} />
    {last && <dl className="ojt-facts">
      <div><dt>Updated</dt><dd>{last.date ? new Date(last.date).toLocaleString('en-IN') : '—'}</dd></div>
      <div><dt>Administrator</dt><dd>{last.actorName || last.actor}</dd></div>
      <div><dt>Administrative reason</dt><dd>{last.reason || '—'}</dd></div>
    </dl>}
    {editable && <div className="ojt-actions">
      {(Object.keys(policyActions) as JobMode[]).filter(mode => mode !== access?.mode).map(mode =>
        <button type="button" className="secondary" key={mode} onClick={() => change(mode)}>{policyActions[mode]}</button>)}
      <button type="button" className="text-button" onClick={requestHistory}>Access history</button>
    </div>}
    {history && (history.length ? <ul className="ojt-access-history">{history.map(item => <li key={item.id}>
      <strong>{policyLabels[item.previous]} → {policyLabels[item.mode]}</strong>
      <span>{item.date ? new Date(item.date).toLocaleString('en-IN') : '—'} · {item.source} · {item.actorName || item.actor}</span>
      {item.reason && <span>{item.reason}</span>}
    </li>)}</ul> : <p className="metadata">No administrative access changes recorded.</p>)}
  </section>;
}

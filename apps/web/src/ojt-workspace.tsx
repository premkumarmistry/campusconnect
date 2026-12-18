import { useState, type FormEvent } from 'react';
import { policyActions } from './ojt-access';

export const ojtModules = {
  Overview: ['overview', 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z'],
  Campaigns: ['campaigns', 'M3 11v4h5l10 4V7L8 11H3z M8 15l2 6 M21 10v6'],
  'Student records': ['records', 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M22 21v-2a4 4 0 0 0-3-4'],
  'Pending submissions': ['pending', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M12 7v5l3 2'],
  'Verification queue': ['verification', 'M12 22C6 19 4 15 4 10V5l8-3 8 3v5c0 5-2 9-8 12z M8 12l3 3 5-6'],
  'Company directory': ['companies', 'M4 21V3h11v18m0-11h5v11M2 21h20M8 7h3M8 11h3M8 15h3'],
  'Reports & exports': ['reports', 'M4 3v18h17M8 17v-5m5 5V8m5 9V5'],
} as const;
export type OjtModule = keyof typeof ojtModules;
export function ojtLocation() {
  const params = new URLSearchParams(location.search);
  const tab = (Object.keys(ojtModules) as OjtModule[]).find(key => ojtModules[key][0] === params.get('module')) ||
    (params.has('student') ? 'Campaigns' : 'Overview');
  const filters = Object.fromEntries(['search', 'campus', 'department', 'program', 'semester', 'batch', 'status', 'access']
    .flatMap(key => params.get('f_' + key) ? [[key, params.get('f_' + key)!]] : []));
  return { tab, campaign: params.get('campaign') || '', record: params.get('record') || '', filters };
}

export function OjtNavigation({ active, modules, counts, navigate }: {
  active: OjtModule; modules: OjtModule[]; counts: Partial<Record<OjtModule, number>>; navigate: (module: OjtModule) => void;
}) {
  return <nav className="ojt-tabs" aria-label="OJT modules">{modules.map(module => <button type="button" key={module}
    aria-current={active === module ? 'page' : undefined} onClick={() => navigate(module)}>
    <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round"><path d={ojtModules[module][1]} /></svg>
    {module}{Boolean(counts[module]) && <small>{counts[module]}</small>}
  </button>)}</nav>;
}

export function OjtOverview({ metrics, records }: {
  metrics: (string | number)[][];
  records: { uid: string; student: { name: string; department: string; program: string }; submitted?: number;
    activityAt?: number; status: string; jobAccess?: { changedAt?: number; mode: string } }[];
}) {
  const submitted = records.filter(row => row.submitted).length;
  function breakdown(field: 'department' | 'program') {
    const totals = new Map<string, { enrolled: number; submitted: number }>();
    for (const row of records) {
      const value = row.student[field] || 'Unspecified';
      const group = totals.get(value) ?? { enrolled: 0, submitted: 0 };
      group.enrolled++;
      if (row.submitted) group.submitted++;
      totals.set(value, group);
    }
    return [...totals].sort(([a], [b]) => a.localeCompare(b));
  }
  const activity = [...records].filter(row => row.activityAt).sort((a, b) => (b.activityAt || 0) - (a.activityAt || 0)).slice(0, 6);
  const access = [...records].filter(row => row.jobAccess?.changedAt)
    .sort((a, b) => (b.jobAccess?.changedAt || 0) - (a.jobAccess?.changedAt || 0)).slice(0, 6);
  return <div className="ojt-stack">
    <section className="panel ojt-panel"><h2>Campaign compliance</h2>
      <dl className="ojt-facts ojt-counts">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {records.length > 0 && <label>Submission progress · {submitted} of {records.length}
        <progress value={submitted} max={records.length} /></label>}
    </section>
    <div className="ojt-grid ojt-overview-grid">
      {(['department', 'program'] as const).map(field => <section className="panel ojt-panel" key={field}>
        <h3>{field === 'department' ? 'Department compliance' : 'Program compliance'}</h3>
        {records.length ? <ul className="ojt-activity-list">{breakdown(field).map(([name, totals]) =>
          <li key={name}><span>{name}</span><strong>{totals.submitted}/{totals.enrolled} submitted</strong></li>)}</ul>
          : <p className="metadata">No assignments yet.</p>}
      </section>)}
      <section className="panel ojt-panel"><h3>Recently updated records</h3>
        {activity.length ? <ul className="ojt-activity-list">{activity.map(row => <li key={row.uid}><strong>{row.student.name}</strong>
          <span>{row.status} · {new Date(row.activityAt!).toLocaleDateString('en-IN')}</span></li>)}</ul>
          : <p className="metadata">No recent activity.</p>}
      </section>
      <section className="panel ojt-panel"><h3>Recent Job Portal access changes</h3>
        {access.length ? <ul className="ojt-activity-list">{access.map(row => <li key={row.uid}><strong>{row.student.name}</strong>
          <span>{row.jobAccess?.mode === 'granted' ? 'Admin granted' : row.jobAccess?.mode === 'restricted' ? 'Admin restricted' : 'Automatic restored'}
            {' · '}{new Date(row.jobAccess?.changedAt || 0).toLocaleDateString('en-IN')}</span></li>)}</ul>
          : <p className="metadata">No recent access changes.</p>}
      </section>
    </div>
  </div>;
}

const bulkActions = {
  reminder: 'Post in-app reminder', correction: 'Request OJT update', exemption: 'Grant exemption',
  removeExemption: 'Remove exemption', mentor: 'Assign faculty mentor',
};
export const bulkActionLabel: Record<string, string> = { ...bulkActions,
  grant: policyActions.granted, revoke: policyActions.restricted, automatic: policyActions.automatic };
export function OjtBulkToolbar({ count, busy, manages, canManageJobAccess, canExport, mentors, apply, download, clear }: {
  count: number; busy: boolean; manages: boolean; canManageJobAccess: boolean; canExport: boolean;
  mentors: string[]; apply: (event: FormEvent<HTMLFormElement>) => void; download: () => void; clear: () => void;
}) {
  const [operation, setOperation] = useState('reminder');
  const label = operation === 'mentor' ? 'Faculty mentor' : operation === 'reminder' ? 'Reminder message' : 'Reason';
  return <form className="ojt-bulk-toolbar ojt-stack" onSubmit={apply}>
    <strong>{count} selected</strong>
    {manages && <div className="ojt-grid">
      <label>Bulk action<select name="operation" value={operation} disabled={busy} onChange={event => setOperation(event.target.value)}>
        {Object.entries(bulkActions).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
        {canManageJobAccess && <optgroup label="Job Portal access">
          <option value="grant">{policyActions.granted}</option><option value="revoke">{policyActions.restricted}</option>
          <option value="automatic">{policyActions.automatic}</option>
        </optgroup>}
      </select></label>
      <label key={operation}>{label}<input name="remark" list={operation === 'mentor' ? 'ojt-mentors' : undefined}
        required={!['grant', 'automatic'].includes(operation)} maxLength={1400} disabled={busy} /></label>
      {operation === 'mentor' && <datalist id="ojt-mentors">{mentors.map(mentor => <option key={mentor} value={mentor} />)}</datalist>}
      {operation === 'exemption' && <label>Exemption expiry <input name="expires" type="date" disabled={busy} /></label>}
    </div>}
    <div className="ojt-actions">
      {manages && <button className="primary" disabled={busy}>Apply action</button>}
      {canExport && <button type="button" className="secondary" onClick={download} disabled={busy}>Export selected CSV</button>}
      <button type="button" className="text-button" onClick={clear} disabled={busy}>Clear selection</button>
    </div>
  </form>;
}

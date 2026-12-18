import { useEffect, useState, type FormEvent } from 'react';
import { sendPasswordResetEmail } from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';
import type { Identity } from './firebase';
import { BrandLoading, Notice, PageHeader } from './ui';
import { StudentDetails } from './job-interest';
import { ProfileDialog } from './profile-dialog';
import { activeAcademic, academicYears, campusLabel, useAcademicMaster } from './academic-master';
import './access-workspace.css';

type Values = Record<string, string>;
type Role = { id?: string; name: string; description: string; category: string; active: boolean;
  scope: { kind: string; values: string[] }; permissions: string[]; assigned?: number };
type Boot = { admin: boolean; registry: Record<string, string[]>; grants: string[] };
type Row = { id: string; email: string; name: string; number: string; role: string; legacyRole: string; department: string;
  batch?: number; academic?: number; program: string; status: string; verified: boolean | null; registered: string;
  lastLogin: string; alumni: boolean; actions: string[]; campus?: string };
type Audit = { id: string; actor: string; action: string; target: string; date: number; result: string };
type Directory = { rows: Row[]; count: number; counts: { total: number; active: number; recent: number; unverified: number;
  byDepartment: Record<string, number>; byRole: Record<string, number>; byStatus: Record<string, number> };
  roleCount: number | null; pendingCount: number | null; next?: string };
type Detail = { row: Row; actions: string[]; roles?: Role[]; events?: Audit[] };
type Pending = { rows: { id: string; email: string; verified: boolean; rejection: string }[]; next?: string };
type Outcome = { succeeded: string[]; failed: { id: string; message: string }[] };
const emptyRole: Role = { name: '', description: '', category: 'Custom', active: true, scope: { kind: 'institution', values: [] }, permissions: [] };
const scopes: Record<string, string> = { institution: 'Institution', department: 'Department', batch: 'Graduation batch', academic: 'Academic year', own: 'Own record' };
const states = ['Active', 'Suspended', 'Deactivated', 'Archived'];
const format = (value: string | number) => value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—';
const toggle = (values: string[], id: string) => values.includes(id) ? values.filter(value => value !== id) : [...values, id];
const allowsStatus = (value: string, grants: string[]) =>
  grants.includes(value === 'Suspended' ? 'users.suspend' : value === 'Archived' ? 'users.archive' : 'users.deactivate');

async function call<T>(identity: Identity, action: string, values = {}) {
  return (await httpsCallable<object, T>(getFunctions(identity.auth.app), 'userAccess', { timeout: 125000 })({ action, ...values })).data;
}
function csvDownload(csv: string, filename: string) {
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function AuditTable({ rows }: { rows: Audit[] }) {
  return rows.length ? <div className="access-scroll" tabIndex={0} aria-label="Activity records"><table>
    <thead><tr>{['Time', 'Action', 'Actor', 'Target', 'Result'].map(label => <th key={label}>{label}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}><td>{format(row.date)}</td><td>{row.action}</td>
      <td>{row.actor}</td><td>{row.target}</td><td>{row.result}</td></tr>)}</tbody></table></div> : <p>No activity recorded here.</p>;
}
function RolePicker({ roles, initial }: { roles: Role[]; initial: string[] }) {
  return <fieldset><legend>Custom access roles</legend>
    {roles.filter(role => role.id && (role.active || initial.includes(role.id))).map(role => <label className="access-check" key={role.id}>
      <input type="checkbox" name="role" value={role.id} defaultChecked={initial.includes(role.id!)} disabled={!role.active} />
      {role.name} · {scopes[role.scope.kind]}{role.scope.values.length ? ' · ' + role.scope.values.join(', ') : ''}
    </label>)}
  </fieldset>;
}
function RoleEditor({ role, roles, boot, busy, close, save, remove }: {
  role: Role; roles: Role[]; boot: Boot; busy: boolean; close: () => void; save: (role: Role) => void; remove: (id: string) => void;
}) {
  const [value, setValue] = useState(role);
  const [scope, setScope] = useState(role.scope.values.join(', '));
  const [compare, setCompare] = useState('');
  const [search, setSearch] = useState('');
  const other = roles.find(item => item.id === compare);
  return <form className="access-panel" onSubmit={event => {
    event.preventDefault();
    if (!value.id || window.confirm(`Apply these permissions to ${value.assigned ?? 0} assigned accounts?`)) {
      save({ ...value, scope: { kind: value.scope.kind, values: scope.split(',') } });
    }
  }}>
    <h3>{value.id ? 'Edit role' : 'Create role'}</h3>
    <div className="access-grid">
      <label>Name<input value={value.name} required onChange={event => setValue({ ...value, name: event.target.value })} /></label>
      <label>Category<input value={value.category} onChange={event => setValue({ ...value, category: event.target.value })} /></label>
      <label>Scope<select value={value.scope.kind} onChange={event => setValue({ ...value, scope: { ...value.scope, kind: event.target.value } })}>
        {Object.entries(scopes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      {!['institution', 'own'].includes(value.scope.kind) && <label>Scope values, separated by commas<input required value={scope} onChange={event => setScope(event.target.value)} /></label>}
      <label>Search permissions<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
      <label>Compare with<select value={compare} onChange={event => setCompare(event.target.value)}><option value="">Choose role</option>
        {roles.filter(item => item.id !== value.id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
    </div>
    <label>Description<textarea value={value.description} onChange={event => setValue({ ...value, description: event.target.value })} /></label>
    <label className="access-check"><input type="checkbox" checked={value.active} onChange={event => setValue({ ...value, active: event.target.checked })} />Active</label>
    <p>{value.permissions.length} selected · {Object.values(boot.registry).flat().length} available · {value.assigned ?? 0} assigned users</p>
    {Object.entries(boot.registry).map(([module, actions]) => {
      const visible = actions.filter(action => `${module}.${action}`.includes(search.trim().toLowerCase()));
      const enabled = (action: string) => module !== 'roles' && !(module === 'users' && ['create', 'assign_role'].includes(action));
      const all = actions.filter(enabled).map(action => `${module}.${action}`);
      return visible.length > 0 && <details className="access-permission" key={module} open><summary>{module}</summary>
        <div className="access-actions"><button type="button" className="secondary" disabled={!all.length}
          onClick={() => setValue({ ...value, permissions: [...new Set([...value.permissions, ...all])] })}>Select module</button>
          <button type="button" className="secondary" disabled={!all.length}
            onClick={() => setValue({ ...value, permissions: value.permissions.filter(item => !item.startsWith(module + '.')) })}>Clear module</button></div>
        <div className="access-grid">{visible.map(action => {
          const grant = `${module}.${action}`;
          const checked = value.permissions.includes(grant);
          return <label key={grant} className="access-check"><input type="checkbox" disabled={!enabled(action)} checked={checked}
            onChange={() => setValue({ ...value, permissions: toggle(value.permissions, grant) })} />
            {action.replaceAll('_', ' ')}{!enabled(action) && ' (system)'}{other && other.permissions.includes(grant) !== checked && ' · differs'}</label>;
        })}</div></details>;
    })}
    <div className="access-actions"><button disabled={busy}>Save role</button>
      <button type="button" className="secondary" onClick={() => { setValue(role); setScope(role.scope.values.join(', ')); }}>Reset</button>
      <button type="button" className="secondary" onClick={close}>Cancel</button>
      {value.id && <><button type="button" className="secondary" onClick={() => setValue({ ...value, id: undefined, name: value.name + ' copy', assigned: 0 })}>Duplicate</button>
        <button type="button" className="secondary" disabled={busy || Boolean(value.assigned)} onClick={() => {
          if (window.confirm(`Delete ${value.name}?`)) remove(value.id!);
        }}>Delete unused role</button></>}
    </div>
  </form>;
}

export function AccessWorkspace({ identity }: { identity: Identity }) {
  const { master } = useAcademicMaster();
  const [boot, setBoot] = useState<Boot>();
  const [tab, setTab] = useState('Overview');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [directory, setDirectory] = useState<Directory>();
  const [draft, setDraft] = useState<Values>({});
  const [filter, setFilter] = useState<Values>({});
  const [pages, setPages] = useState<(string | undefined)[]>([undefined]);
  const [checked, setChecked] = useState<string[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [editor, setEditor] = useState<Role>();
  const [detail, setDetail] = useState<Detail>();
  const [detailTab, setDetailTab] = useState('Account');
  const [kind, setKind] = useState('status');
  const [pending, setPending] = useState<Pending>();
  const [requests, setRequests] = useState<string[]>([]);
  const [events, setEvents] = useState<Audit[]>([]);
  const [auditNext, setAuditNext] = useState<string>();
  const [search, setSearch] = useState('');
  const [columns, setColumns] = useState(['Department', 'Batch', 'Verified', 'Last login']);
  const has = (permission: string) => Boolean(boot?.grants.includes(permission));
  async function run(work: () => Promise<void>) {
    setBusy(true); setNotice(undefined);
    try { await work(); }
    catch (error) {
      setNotice({ text: error instanceof Error && error.message !== 'internal' ? error.message : 'The operation could not be completed.', error: true });
    } finally { setBusy(false); }
  }
  async function loadDirectory(criteria: Values, cursor?: string) {
    setDirectory(await call<Directory>(identity, 'directory', { filter: criteria, cursor }));
  }
  async function loadRoles() { setRoles((await call<{ rows: Role[] }>(identity, 'roles')).rows); }
  async function loadPending(cursor?: string) { setPending(await call<Pending>(identity, 'pending', { cursor })); }
  async function loadAudit(cursor?: string) {
    const result = await call<{ rows: Audit[]; next?: string }>(identity, 'audit', { cursor, search });
    setEvents(previous => cursor ? [...previous, ...result.rows] : result.rows); setAuditNext(result.next);
  }
  async function init() {
    const info = await call<Boot>(identity, 'bootstrap');
    setBoot(info);
    if (info.grants.includes('users.view')) await loadDirectory({});
  }
  useEffect(() => { void run(init); }, [identity]);
  const tabs = [
    'Overview', ...(has('users.view') ? ['All users', 'Departments'] : []),
    ...(has('roles.view') ? ['Role matrix'] : []), ...(has('users.approve') || has('users.reject') ? ['Approvals'] : []),
    ...(has('users.create') ? ['Invitations'] : []), ...(has('audit.view') ? ['Audit log'] : []),
  ];
  function switchTab(next: string) {
    setTab(next); setDetail(undefined); setChecked([]);
    if (['Role matrix', 'Invitations'].includes(next)) void run(loadRoles);
    if (next === 'Approvals') void run(() => loadPending());
    if (next === 'Audit log') void run(() => loadAudit());
    if (['All users', 'Departments', 'Overview'].includes(next) && has('users.view')) void run(() => loadDirectory(filter, pages.at(-1)));
  }
  function apply(criteria: Values) {
    setDraft(criteria);
    void run(async () => { await loadDirectory(criteria); setFilter(criteria); setPages([undefined]); setChecked([]); });
  }
  function page(next: (string | undefined)[]) {
    void run(async () => { await loadDirectory(filter, next.at(-1)); setPages(next); setChecked([]); });
  }
  function showOutcome(result: Outcome) {
    setNotice({ text: `${result.succeeded.length} updated; ${result.failed.length} skipped.${result.failed[0] ? ' ' + result.failed[0].message : ''}`,
      error: Boolean(result.failed.length) });
  }
  function update(ids: string[], operation: string, values = {}) {
    void run(async () => {
      showOutcome(await call<Outcome>(identity, 'update', { ids, kind: operation, ...values }));
      if (detail) setDetail(await call<Detail>(identity, 'profile', { id: detail.row.id }));
      await loadDirectory(filter, pages.at(-1));
    });
  }
  function bulkUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (kind === 'assignment') {
      if (window.confirm('Replace selected users’ custom role assignments?')) update(checked, kind, { roles: form.getAll('role') });
    } else if (kind === 'metadata') update(checked, kind, {
      ...(form.get('department') ? { department: form.get('department') } : {}),
      batch: form.get('batch'), academic: form.get('academic'),
    });
    else if (window.confirm(`Update status for ${checked.length} selected accounts?`)) update(checked, kind, { status: form.get('status') });
  }
  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const current = event.currentTarget;
    const data = new FormData(current);
    void run(async () => {
      const result = await call<{ email: string }>(identity, 'invite', { name: data.get('name'), email: data.get('email'), roles: data.getAll('role') });
      try { await sendPasswordResetEmail(identity.auth, result.email); }
      catch { setNotice({ text: 'Account created. The setup email failed. Send it from the account’s Security tab.', error: true }); return; }
      current.reset(); setNotice({ text: 'Staff account created and setup email sent.' });
    });
  }
  const filters = { search: 'Name, email or ID', role: 'Role', campus: 'Campus', department: 'Department', program: 'Programme', batch: 'Graduation year',
    academic: 'Academic year', status: 'Status', verified: 'Email verified', registered: 'Registered since', activity: 'Last login since', alumni: 'Alumni' };
  const filterOptions: Record<string, string[]> = { role: ['student', 'staff', 'coordinator', 'admin'], status: states,
    verified: ['true', 'false'], alumni: ['true', 'false'],
    department: [...new Set([...activeAcademic(master.schools), ...activeAcademic(master.branches)].map(row => row.label))].sort(),
    campus: activeAcademic(master.campuses).map(row => row.id), program: activeAcademic(master.programmes).map(row => row.id), academic: academicYears() };
  const rows = directory?.rows || [];
  return <div className="access-workspace">
    <PageHeader title="User & Access Management" description="Manage institutional accounts, scoped permissions and administrative activity." />
    {import.meta.env.VITE_OJT_ENABLED === 'true' && has('ojt.view') && <a className="secondary" href="/tnp/ojt">OJT Management</a>}
    {boot && <nav className="access-actions" aria-label="Access workspace">{tabs.map(item =>
      <button className="secondary" aria-pressed={tab === item} key={item} disabled={busy} onClick={() => switchTab(item)}>{item}</button>)}</nav>}
    {!detail && <div aria-live="polite"><BrandLoading busy={busy} compact={Boolean(boot)} label={boot ? "Working" : "Loading access workspace"} />{notice && <Notice error={notice.error}>{notice.text}</Notice>}</div>}
    {!boot && !busy && <button onClick={() => void run(init)}>Retry loading access</button>}
    {tab === 'Overview' && boot && <section className="panel access-panel">
      <h2>Institution accounts</h2>
      {directory ? <><dl className="access-grid">{Object.entries({
        'Visible accounts': directory.counts.total, Active: directory.counts.active, Unverified: directory.counts.unverified,
        'Registered in last 30 days': directory.counts.recent, Students: directory.counts.byRole.student ?? 0,
        Staff: (directory.counts.byRole.staff ?? 0) + (directory.counts.byRole.coordinator ?? 0),
        Administrators: directory.counts.byRole.admin ?? 0, Suspended: directory.counts.byStatus.Suspended ?? 0,
        Deactivated: directory.counts.byStatus.Deactivated ?? 0, Archived: directory.counts.byStatus.Archived ?? 0,
        'Pending approval': directory.pendingCount, 'Active custom roles': directory.roleCount,
      }).filter(([, value]) => value != null).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <h3>Department distribution</h3><ul>{Object.entries(directory.counts.byDepartment).map(([name, count]) => <li key={name}>{name} · {count}</li>)}</ul></>
      : <p>Your assigned roles determine which sections you can open.</p>}
    </section>}
    {['All users', 'Departments'].includes(tab) && <section className="panel access-panel">
      <h2>{tab === 'Departments' ? 'Department directory' : 'User directory'}</h2>
      {tab === 'Departments' && <div className="access-actions">{Object.entries(directory?.counts.byDepartment || {}).filter(([name]) => name !== 'Unassigned')
        .map(([name, count]) => <button className="secondary" disabled={busy} key={name} onClick={() => apply({ department: name })}>{name} ({count})</button>)}</div>}
      <form onSubmit={event => { event.preventDefault(); apply(draft); }}>
        <div className="access-grid">{Object.entries(filters).map(([key, label]) => <label key={key}>{label}
          {filterOptions[key] ? <select value={draft[key] || ''} onChange={event => setDraft({ ...draft, [key]: event.target.value })}>
            <option value="">Any</option>{filterOptions[key].map(value => <option key={value} value={value}>{key === 'campus' ? campusLabel(value, master)
              : value === 'true' ? 'Yes' : value === 'false' ? 'No' : value}</option>)}</select>
            : <input type={['registered', 'activity'].includes(key) ? 'date' : 'search'} value={draft[key] || ''}
                onChange={event => setDraft({ ...draft, [key]: event.target.value })} />}</label>)}</div>
        <div className="access-actions"><button disabled={busy}>Apply filters</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => apply({})}>Clear filters</button>
          {has('users.export') && <button type="button" className="secondary" disabled={busy} onClick={() => void run(async () =>
            csvDownload((await call<{ csv: string }>(identity, 'export', { filter })).csv, 'CampusConnect_Users.csv'))}>Export matches</button>}</div>
      </form>
      <details><summary>Table columns</summary><div className="access-actions">{['Department', 'Batch', 'Verified', 'Last login', 'Registered'].map(column =>
        <label className="access-check" key={column}><input type="checkbox" checked={columns.includes(column)}
          onChange={() => setColumns(toggle(columns, column))} />{column}</label>)}</div></details>
      <div className="access-actions"><strong>{directory?.count ?? 0} matches</strong>
        <button className="secondary" disabled={busy || !rows.length} onClick={() => setChecked(rows.map(row => row.id))}>Select page</button>
        {checked.length > 0 && <button className="secondary" onClick={() => setChecked([])}>Clear selection ({checked.length})</button>}</div>
      {checked.length > 0 && boot && (has('users.edit') || states.some(value => allowsStatus(value, boot.grants)) || has('roles.assign')) &&
        <form className="access-actions" onSubmit={bulkUpdate}>
          <label>Bulk operation<select value={kind} onChange={event => {
            setKind(event.target.value); if (event.target.value === 'assignment') void run(loadRoles);
          }}>
            {states.some(value => allowsStatus(value, boot.grants)) && <option value="status">Account status</option>}
            {has('users.edit') && <option value="metadata">Academic and department data</option>}
            {has('roles.assign') && <option value="assignment">Replace custom role assignments</option>}</select></label>
          {kind === 'status' && <label>New status<select name="status">
            {states.filter(value => allowsStatus(value, boot.grants)).map(value => <option key={value}>{value}</option>)}</select></label>}
          {kind === 'metadata' && <><label>Department<select name="department"><option value="">Keep current</option>
            {filterOptions.department.map(value => <option key={value}>{value}</option>)}</select></label>
            <label>Batch<input name="batch" type="number" min={2000} max={2100} /></label>
            <label>Academic year<select name="academic"><option value="">Keep current</option>
              {filterOptions.academic.map(value => <option key={value}>{value}</option>)}</select></label></>}
          {kind === 'assignment' && <RolePicker roles={roles} initial={[]} />}
          <button disabled={busy}>Apply to selected</button>
        </form>}
      {!rows.length && !busy ? <p>No matching users.</p> : <div className="access-scroll" tabIndex={0} aria-label="User directory"><table>
        <thead><tr><th>Select</th><th>User</th><th>Role</th><th>Status</th>{columns.map(column => <th key={column}>{column}</th>)}<th>Actions</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}><td><input type="checkbox" checked={checked.includes(row.id)} aria-label={`Select ${row.email}`}
          onChange={() => setChecked(toggle(checked, row.id))} /></td><td><strong>{row.name || row.email}</strong>
          <span>{row.name ? row.email : ''}{row.number ? ' · ' + row.number : ''}</span></td><td>{row.role}</td><td>{row.status}</td>
          {columns.map(column => <td key={column}>{({ Department: row.department, Batch: row.batch, Registered: format(row.registered),
            Verified: row.verified == null ? '—' : row.verified ? 'Yes' : 'No', 'Last login': format(row.lastLogin) })[column] || '—'}</td>)}
          <td><button className="secondary" disabled={busy} onClick={() => void run(async () => {
            setDetail(await call<Detail>(identity, 'profile', { id: row.id })); setDetailTab('Account');
            if (has('roles.assign')) await loadRoles();
          })}>Open account</button></td></tr>)}</tbody>
      </table></div>}
      <div className="access-actions"><button className="secondary" disabled={busy || pages.length < 2}
        onClick={() => page(pages.slice(0, -1))}>Previous</button><span>Page {pages.length}</span>
        <button className="secondary" disabled={busy || !directory?.next} onClick={() => page([...pages, directory?.next])}>Next</button></div>
    </section>}
    {tab === 'Role matrix' && boot && <section className="panel access-panel">
      <h2>Custom access roles</h2><div className="access-actions"><button disabled={busy} onClick={() => setEditor(emptyRole)}>Create role</button>
        <a href="/tnp/users/roles">Existing module roles</a></div>
      <div className="access-actions">{roles.map(role => <button key={role.id} className="secondary" onClick={() => setEditor(role)}>
        {role.name} · {scopes[role.scope.kind]} · {role.assigned ?? 0} assigned{role.active ? '' : ' · Disabled'}</button>)}</div>
      {!roles.length && <p>No custom access roles yet.</p>}
      {editor && <RoleEditor key={editor.id || 'new'} role={editor} roles={roles} boot={boot} busy={busy} close={() => setEditor(undefined)}
        save={role => void run(async () => { await call(identity, 'saveRole', role); await loadRoles(); setEditor(undefined); setNotice({ text: 'Role saved.' }); })}
        remove={id => void run(async () => { await call(identity, 'deleteRole', { id }); await loadRoles(); setEditor(undefined); setNotice({ text: 'Role deleted.' }); })} />}
    </section>}
    {tab === 'Invitations' && <form className="panel access-panel" onSubmit={invite}>
      <h2>Invite staff member</h2><div className="access-grid"><label>Name<input name="name" required maxLength={120} /></label>
        <label>Email<input name="email" required type="email" maxLength={120} /></label></div>
      <RolePicker roles={roles} initial={[]} /><button disabled={busy}>Create account and send setup email</button>
    </form>}
    {tab === 'Approvals' && <section className="panel access-panel"><h2>Pending registrations</h2>
      {boot?.admin && <a href="/tnp/users/students">Open bulk student import and roster</a>}
      {pending?.rows.map(row => <label className="access-check" key={row.id}><input type="checkbox" checked={requests.includes(row.id)}
        onChange={() => setRequests(toggle(requests, row.id))} />{row.email} · {row.verified ? 'Verified' : 'Awaiting verification'}
        {row.rejection && ` · Rejected: ${row.rejection}`}</label>)}
      {pending && !pending.rows.length && <p>No pending registrations.</p>}
      <form className="access-actions" onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        if (!requests.length) return;
        void run(async () => {
          showOutcome(await call<Outcome>(identity, 'registration', { decision: 'reject', reason: form.get('reason'), ids: requests }));
          setRequests([]); await loadPending();
        });
      }}>
        {has('users.approve') && <button type="button" disabled={busy || !pending?.rows.some(row => requests.includes(row.id) && row.verified)} onClick={() => void run(async () => {
          showOutcome(await call<Outcome>(identity, 'registration', { decision: 'approve', ids: pending?.rows.filter(row => row.verified && requests.includes(row.id)).map(row => row.id) }));
          setRequests([]); await loadPending();
        })}>Approve verified selection</button>}
        {has('users.reject') && <><label>Rejection reason<input name="reason" required maxLength={800} /></label>
          <button className="secondary" disabled={busy || !requests.length}>Reject selection</button></>}
        {pending?.next && <button type="button" className="secondary" disabled={busy} onClick={() => {
          setRequests([]); void run(() => loadPending(pending.next));
        }}>Next page</button>}
      </form>
    </section>}
    {tab === 'Audit log' && <section className="panel access-panel"><h2>Administrative activity</h2>
      <form className="access-actions" onSubmit={event => { event.preventDefault(); void run(() => loadAudit()); }}>
        <label>Action, actor or target<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <button disabled={busy}>Search</button>
        {has('audit.export') && <button type="button" className="secondary" disabled={busy} onClick={() => void run(async () =>
          csvDownload((await call<{ csv: string }>(identity, 'auditExport', { search })).csv, 'CampusConnect_Audit.csv'))}>Export audit CSV</button>}
      </form><AuditTable rows={events} />
      {auditNext && <button className="secondary" disabled={busy} onClick={() => void run(() => loadAudit(auditNext))}>Load older events</button>}
    </section>}
    {detail && <ProfileDialog title={detail.row.name || detail.row.email}
      subtitle={[detail.row.email, detail.row.role, detail.row.status].join(' · ')} onClose={() => setDetail(undefined)}>
      <div aria-live="polite"><BrandLoading busy={busy} compact label="Updating account" />
        {notice && <Notice error={notice.error}>{notice.text}</Notice>}</div>
      {import.meta.env.VITE_OJT_ENABLED === 'true' && boot?.admin && detail.row.role === 'student' &&
        <a className="secondary" href={'/tnp/ojt?student=' + encodeURIComponent(detail.row.id)}>Create individual OJT requirement</a>}
      {boot?.admin && detail.row.role === 'student' && <a className="secondary" href={'/tnp/academic-master?student=' + encodeURIComponent(detail.row.id)}>
        Review student academics</a>}
      <div className="access-actions">{['Account', 'Effective access', 'Security', ...(boot?.admin ? ['Activity'] : [])].map(item =>
        <button key={item} className="secondary" aria-pressed={detailTab === item} onClick={() => setDetailTab(item)}>{item}</button>)}</div>
      {detailTab === 'Account' && <><form key={detail.row.id + detail.row.name + detail.row.department} onSubmit={event => {
        event.preventDefault(); const data = new FormData(event.currentTarget);
        update([detail.row.id], 'metadata', { ...Object.fromEntries(data), alumni: data.has('alumni') });
      }}>
        <fieldset disabled={!detail.actions.includes('users.edit') || busy}><legend>Directory details</legend>
          <div className="access-grid">{Object.entries({ name: 'Name', number: 'Student or employee ID', department: 'Department',
            batch: 'Graduation year', academic: 'Academic year' }).map(([key, label]) => {
              const value = String(detail.row[key as keyof Row] ?? '');
              return <label key={key}>{label}{filterOptions[key] ? <select name={key} defaultValue={value}>
                <option value="">Not set</option>{value && !filterOptions[key].includes(value) && <option>{value}</option>}
                {filterOptions[key].map(option => <option key={option}>{option}</option>)}</select>
                : <input name={key} defaultValue={value} />}</label>;
            })}
            <label className="access-check"><input type="checkbox" name="alumni" defaultChecked={detail.row.alumni} />Alumni</label></div>
          {detail.actions.includes('users.edit') && <button>Save directory details</button>}
        </fieldset>
      </form>{detail.row.role === 'student' && <StudentDetails identity={identity}
        row={{ uid: detail.row.id, email: detail.row.email }} autoPreview />}</>}
      {detailTab === 'Effective access' && <>
        <p>{detail.row.role === 'admin' ? 'System administrator · Institution-wide access' : `Account role · ${detail.row.role}${detail.row.legacyRole ? ' · ' + detail.row.legacyRole : ''}`}</p>
        {detail.roles?.map(role => <div key={role.id}><strong>{role.name} · {scopes[role.scope.kind]}{role.scope.values.length ? ' · ' + role.scope.values.join(', ') : ''}</strong>
          <p>{role.active ? role.permissions.join(', ') : 'Role disabled'}</p></div>)}
        {detail.actions.includes('roles.assign') && ['staff', 'coordinator'].includes(detail.row.role) && <form onSubmit={event => {
          event.preventDefault(); update([detail.row.id], 'assignment', { roles: new FormData(event.currentTarget).getAll('role') });
        }}><RolePicker roles={roles} initial={detail.roles?.flatMap(role => role.id ?? []) || []} />
          <button disabled={busy}>Save role assignments</button></form>}
      </>}
      {detailTab === 'Security' && <>
        <p>Email {detail.row.verified ? 'verified' : 'unverified'} · Registered {format(detail.row.registered)} · Last sign-in {format(detail.row.lastLogin)}</p>
        <div className="access-actions">
          {detail.actions.includes('security.revoke') && <button className="secondary" disabled={busy} onClick={() => {
            if (window.confirm('Revoke refresh tokens for this user?')) update([detail.row.id], 'revoke');
          }}>Revoke sessions</button>}
          {boot?.admin && <button className="secondary" disabled={busy} onClick={() => void run(async () => {
            await sendPasswordResetEmail(identity.auth, detail.row.email); setNotice({ text: 'Password setup email sent.' });
          })}>Send password setup email</button>}
          {states.filter(value => value !== detail.row.status && allowsStatus(value, detail.actions)).map(value =>
            <button className="secondary" key={value} disabled={busy} onClick={() => {
              if (window.confirm(`Set this account to ${value}?`)) update([detail.row.id], 'status', { status: value });
            }}>Set {value.toLowerCase()}</button>)}
        </div>
      </>}
      {detailTab === 'Activity' && <AuditTable rows={detail.events || []} />}
    </ProfileDialog>}
  </div>;
}

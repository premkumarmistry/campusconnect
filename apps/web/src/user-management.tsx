import { useEffect, useState, type FormEvent } from 'react';
import { collection, doc, getDocs, limit, query, setDoc, startAfter, updateDoc, where, writeBatch,
  type Query, type QueryDocumentSnapshot } from 'firebase/firestore/lite';
import { FirebaseError } from 'firebase/app';
import { sendPasswordResetEmail } from 'firebase/auth';
import { createStaffLogin, type Identity } from './firebase';
import { BrandLoading, EmptyState, Notice, PageHeader } from './ui';

export const permissions = {
  ojt: 'OJT Management',
  resumes: 'Resume Bank',
  jobs: 'Create, publish and manage jobs',
  reports: 'View interest reports, student profiles and export CSV',
  students: 'Review and approve student registrations',
} as const;
export type Permission = keyof typeof permissions;
export function readPermissions(value: unknown): Permission[] {
  return (Object.keys(permissions) as Permission[]).filter(key => Array.isArray(value) && value.includes(key));
}
type Role = { id: string; name: string; permissions: Permission[] };

async function readDirectory(source: Query) {
  const rows: QueryDocumentSnapshot[] = [];
  let last: QueryDocumentSnapshot | undefined;
  do {
    const result = await getDocs(last ? query(source, startAfter(last), limit(50)) : query(source, limit(50)));
    rows.push(...result.docs);
    last = result.docs.length === 50 ? result.docs.at(-1) : undefined;
  } while (last);
  return rows;
}

export function UserManagement({ identity, collegeId, rolesOnly }: {
  identity: Identity; collegeId: string; rolesOnly: boolean;
}) {
  const [roles, setRoles] = useState<Role[]>();
  const [staff, setStaff] = useState<QueryDocumentSnapshot[]>([]);
  const [selected, setSelected] = useState<Role>();
  const [name, setName] = useState('');
  const [grants, setGrants] = useState<Permission[]>([]);
  const [email, setEmail] = useState('');
  const [candidates, setCandidates] = useState<QueryDocumentSnapshot[]>([]);
  const [target, setTarget] = useState('');
  const [roleId, setRoleId] = useState('');
  const [staffFilter, setStaffFilter] = useState('');
  const [staffAction, setStaffAction] = useState<'create' | 'assign'>('create');
  const [loginMode, setLoginMode] = useState<'setup' | 'manual'>('setup');
  const [loadingDirectory, setLoadingDirectory] = useState(true);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const roleCollection = collection(identity.db, 'colleges', collegeId, 'staffRoles');

  useEffect(() => {
    let current = true;
    setLoadingDirectory(true);
    const rolesRef = collection(identity.db, 'colleges', collegeId, 'staffRoles');
    const staffQuery = query(collection(identity.db, 'memberships'), where('collegeId', '==', collegeId),
      where('role', 'in', ['admin', 'coordinator', 'staff']));
    void Promise.all([readDirectory(rolesRef), rolesOnly ? Promise.resolve([]) : readDirectory(staffQuery)])
      .then(([list, members]) => {
        if (!current) return;
        setRoles(list.map(item => ({ id: item.id, name: String(item.get('name')), permissions: readPermissions(item.get('permissions')) }))
          .sort((a, b) => a.name.localeCompare(b.name)));
        setStaff(members);
      }).catch(() => { if (current) setMessage({ text: 'Could not load the directory. Try refreshing.', error: true }); }).finally(() => { if (current) setLoadingDirectory(false); });
    return () => { current = false; };
  }, [identity, collegeId, rolesOnly, revision]);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setMessage(undefined);
    try { setMessage({ text: await action() }); }
    catch (error) {
      const code = error instanceof FirebaseError ? error.code : '';
      setMessage({ text: code === 'auth/email-already-in-use'
        ? 'This login already exists. Send a password reset or look up the verified registration.'
        : code === 'auth/weak-password' || code === 'auth/password-does-not-meet-requirements'
          ? 'The password does not meet the sign-in policy. Choose a stronger password.'
          : 'The action could not be completed. Check the details and try again.', error: true });
    }
    finally { setBusy(false); }
  }

  function edit(role?: Role) {
    setSelected(role); setName(role?.name ?? ''); setGrants(role?.permissions ?? []);
  }

  function saveRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return;
    void run(async () => {
      await setDoc(selected ? doc(roleCollection, selected.id) : doc(roleCollection),
        { name: name.trim(), permissions: grants });
      edit();
      setRevision(value => value + 1);
      return 'Role saved.';
    });
  }

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCandidates([]);
    setTarget('');
    void run(async () => {
      const found = await getDocs(query(collection(identity.db, 'studentRequests'),
        where('collegeId', '==', collegeId), where('email', '==', email.trim()), where('emailVerified', '==', true), limit(10)));
      setCandidates(found.docs);
      setTarget(found.docs[0]?.id ?? '');
      return found.size ? 'Verified registration found.' : 'No pending verified registration matches this email.';
    });
  }

  function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || !roleId || !roles?.some(item => item.id === roleId)) return;
    void run(async () => {
      const reference = doc(identity.db, 'memberships', target);
      const candidate = candidates.find(item => item.id === target);
      if (candidate) {
        const batch = writeBatch(identity.db);
        batch.set(reference, { email: candidate.get('email'), collegeId, active: true, role: 'staff', roleId });
        batch.delete(doc(identity.db, 'studentRequests', target));
        await batch.commit();
        setEmail(''); setCandidates([]);
      } else {
        await updateDoc(reference, { role: 'staff', roleId });
      }
      setTarget(''); setRoleId('');
      setRevision(value => value + 1);
      return 'Staff role assigned.';
    });
  }

  function provision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const address = String(values.get('staffEmail') ?? '').trim();
    const password = loginMode === 'manual' ? String(values.get('initialPassword') ?? '') : undefined;
    void run(async () => {
      const result = await createStaffLogin(identity, address, password);
      form.reset();
      if (!result.setupEmailSent) return 'Login created, but the setup email did not send. Use “Send password reset” below to retry.';
      if (!result.verifiedEmailSent) return 'Login created. Ask the staff member to sign in and request an email verification link.';
      return password ? 'Login created and verification email sent. Share the initial password privately. After verification and first sign-in, assign a role.'
        : 'Login created. Setup and verification emails sent. Assign a role after the staff member verifies and signs in.';
    });
  }

  function sendReset(address: string) {
    if (!address) return;
    void run(async () => {
      await sendPasswordResetEmail(identity.auth, address);
      return 'If this email has an account, a password reset link has been sent.';
    });
  }

  const chosen = staff.find(member => member.id === target) ?? candidates.find(item => item.id === target);
  const visibleStaff = staff.filter(member => [member.id, member.get('email'), member.get('role'),
    roles?.find(role => role.id === member.get('roleId'))?.name]
    .some(value => String(value ?? '').toLowerCase().includes(staffFilter.trim().toLowerCase())));
  return <section className="management-workspace">
    <nav className="management-tabs" aria-label="User Management sections">
      <a href="/tnp/users/staff" aria-current={!rolesOnly ? 'page' : undefined}>Staff directory</a>
      <a href="/tnp/users/roles" aria-current={rolesOnly ? 'page' : undefined}>Roles &amp; permissions</a>
      <a href="/tnp/users/students">Students</a>
    </nav>
    <PageHeader title={rolesOnly ? 'Roles and permissions' : 'Staff management'} description={rolesOnly
      ? 'Define what staff can do in your college workspace.' : 'Create logins, send password resets, and assign workspace access.'}
      action={<button className="secondary" type="button" disabled={busy} onClick={() => setRevision(value => value + 1)}>Refresh</button>} />
    <BrandLoading busy={loadingDirectory} label={rolesOnly ? "Loading roles" : "Loading staff directory"} />
    {message && <Notice error={message.error}>{message.text}</Notice>}
    {rolesOnly ? <div className="management-grid management-workbench">
      <section className="panel"><h2>Custom roles</h2>
        {roles?.length ? <ul className="roster-list">{roles.map(role => <li key={role.id}><div><strong>{role.name}</strong>
          <p className="metadata">{role.permissions.map(permission => permissions[permission]).join(' · ') || 'No permissions'}</p></div>
          <button className="secondary" type="button" onClick={() => edit(role)}>Edit role</button></li>)}</ul>
          : roles && <EmptyState title="No custom roles yet." />}
      </section>
      <form className="panel management-form" onSubmit={saveRole}>
        <h2>{selected ? 'Edit role' : 'Create role'}</h2>
        <label>Role name<input required maxLength={60} value={name} onChange={event => setName(event.target.value)} /></label>
        <fieldset className="management-permissions"><legend>Permissions</legend>
          {(Object.keys(permissions) as Permission[]).map(permission => <label key={permission}>
            <input type="checkbox" checked={grants.includes(permission)} onChange={event => setGrants(event.target.checked
              ? [...grants, permission] : grants.filter(value => value !== permission))} />{permissions[permission]}
          </label>)}
        </fieldset>
        <div className="account-actions"><button className="primary" disabled={busy}>Save role</button>
          {selected && <button type="button" className="secondary" onClick={() => edit()}>Cancel</button>}</div>
      </form>
    </div> : <div className="management-grid management-workbench">
      <section className="panel management-directory"><div className="management-section-title"><h2>Staff directory</h2>
        {roles && <span className="tag">{staff.length} accounts</span>}</div>
        <label>Search staff<input type="search" placeholder="Email, ID, or role" value={staffFilter}
          onChange={event => setStaffFilter(event.target.value)} /></label>
        {visibleStaff.length ? <ul className="management-staff-list">{visibleStaff.map(member => {
          const address = String(member.get('email'));
          const role = roles?.find(item => item.id === member.get('roleId'))?.name ?? String(member.get('role'));
          return <li key={member.id}>
            <span className="roster-avatar" aria-hidden="true">{address.charAt(0).toUpperCase()}</span>
            <div className="management-staff-identity"><strong>{address}</strong>
              <p><span className="tag">{role}</span></p><small className="metadata">ID · {member.id}</small></div>
            {member.get('role') !== 'admin' && <div className="management-staff-actions">
              <button className="secondary" type="button" disabled={busy} onClick={() => {
                setStaffAction('assign'); setCandidates([]); setTarget(member.id); setRoleId(String(member.get('roleId') ?? ''));
              }}>Assign role</button>
              <button className="text-button" type="button" disabled={busy} onClick={() => sendReset(address)}>Send reset link</button>
            </div>}
          </li>;
        })}</ul> : roles && <EmptyState title={staffFilter ? 'No matching staff.' : 'No staff found.'} />}
      </section>
      <section className="panel management-form management-actions-panel">
        <div className="segmented" role="group" aria-label="Staff account actions">
          <button type="button" aria-pressed={staffAction === 'create'} disabled={busy} onClick={() => setStaffAction('create')}>Create login</button>
          <button type="button" aria-pressed={staffAction === 'assign'} disabled={busy} onClick={() => setStaffAction('assign')}>Assign access</button>
        </div>
        {staffAction === 'create' ? <form onSubmit={provision}>
          <h2>Create staff login</h2>
          <label>Staff email (sign-in ID)<input name="staffEmail" type="email" autoComplete="off" required disabled={busy} /></label>
          <label>Password setup<select value={loginMode} disabled={busy}
            onChange={event => setLoginMode(event.target.value === 'manual' ? 'manual' : 'setup')}>
            <option value="setup">Send a password-setup email</option><option value="manual">Set an initial password</option>
          </select></label>
          {loginMode === 'manual' && <label>Initial password<input name="initialPassword" type="password"
            autoComplete="new-password" minLength={8} required disabled={busy} /></label>}
          <p className="metadata">{loginMode === 'manual' ? 'Share the initial password privately. It stays valid until the recipient changes it.'
            : 'The recipient chooses their password using the email link.'} Staff access starts after verification and role assignment.</p>
          <button className="primary" disabled={busy}>Create staff login</button>
          <button className="text-button" type="button" disabled={busy} onClick={event => {
            const input = event.currentTarget.form?.elements.namedItem('staffEmail');
            if (input instanceof HTMLInputElement && input.reportValidity()) sendReset(input.value.trim());
          }}>Send password reset</button>
        </form> : <>
        <form onSubmit={search}><h2>Find a verified registration</h2>
          <p className="metadata">After verifying their email, the staff member should sign in once so the registration appears here.</p>
          <label>Registered email<input type="email" required value={email} onChange={event => {
            setEmail(event.target.value); setCandidates([]); setTarget('');
          }} /></label>
          <button className="secondary" disabled={busy}>Find registration</button>
        </form>
        {chosen && <form onSubmit={assign}><h2>Assign role</h2><p>{String(chosen.get('email'))}</p>
          <label>Staff role<select required value={roleId} onChange={event => setRoleId(event.target.value)}>
            <option value="">Select role</option>{roles?.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}</select></label>
          {candidates.length > 1 && <label>Registration<select value={target} onChange={event => setTarget(event.target.value)}>
            {candidates.map(item => <option key={item.id} value={item.id}>{item.id}</option>)}</select></label>}
          {roles?.length ? <button className="primary" disabled={busy || !roleId}>Confirm assignment</button>
            : <a href="/tnp/users/roles">Create a role first</a>}
        </form>}
        </>}
      </section>
    </div>}
  </section>;
}

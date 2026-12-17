import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { FirebaseError } from 'firebase/app';
import {
  createUserWithEmailAndPassword, onIdTokenChanged, reload, sendEmailVerification, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut, type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore/lite';
import type { Identity } from './firebase';
import { StudentRoster } from './roster';
import { JobDrafts } from './job-drafts';
import { LiveOverview } from './live-overview';
import { PublishedInterestDirectory } from './job-interest';
import { readPermissions, UserManagement, type Permission } from './user-management';
import { campuses } from './campuses';
import { attachmentBlob, ProfileAttachments, type AttachmentKind } from './profile-attachments';
import { CareersPhoto, Notice, PageHeader, PortalBrand, PortalFrame, type NavigationItem } from './ui';

const profileFields = [
  { key: 'name', label: 'Full name', limit: 100 },
  { key: 'branch', label: 'Branch', limit: 80 },
] as const;

const AccessWorkspace = lazy(async () => ({ default: (await import('./access-workspace')).AccessWorkspace }));
const CareerProfile = lazy(async () => ({ default: (await import('./career-bank')).CareerProfile }));
const ResumeBank = lazy(async () => ({ default: (await import('./career-bank')).ResumeBank }));

const programSemesters = { BTech: 8, MTech: 4, BBA: 6, MBA: 4, BDesign: 6, MDesign: 8 } as const;
type Program = keyof typeof programSemesters;

function getProgram(value: string) {
  const normalized = value.replace(/[.\s-]/g, '').toLowerCase();
  return (Object.keys(programSemesters) as Program[]).find((program) => program.toLowerCase() === normalized);
}

const yearFormat = new Intl.DateTimeFormat('en-IN', { year: 'numeric', timeZone: 'Asia/Kolkata' });

type ProfileFields = Record<(typeof profileFields)[number]['key'], string>;
type Profile = ProfileFields & { program: string; batch: number; semester?: number;
  eligibilityNumber?: string; campus?: string; contactNumber?: string };
type Access =
  | { kind: 'loading' }
  | { kind: 'denied'; reason?: string }
  | { kind: 'error'; message: string }
  | { kind: 'staff'; role: 'coordinator' | 'admin' | 'staff'; collegeId: string; permissions: Permission[]; managedAccess?: boolean }
  | { kind: 'student'; profile: Profile | null; collegeId: string; files: Record<AttachmentKind, boolean>; photo?: Blob };

const emptyFields: ProfileFields = { name: '', branch: '' };

function profileDetailsComplete(profile: Profile | null) {
  if (!profile) return false;
  const program = getProgram(profile.program);
  return Boolean(profileFields.every(({ key, limit }) =>
    typeof profile[key] === 'string' && profile[key].trim() && profile[key].length <= limit)
    && typeof profile.eligibilityNumber === 'string' && profile.eligibilityNumber.trim() && profile.eligibilityNumber.length <= 40
    && campuses.some((campus) => campus === profile.campus)
    && typeof profile.contactNumber === 'string' && /^\+?\d{7,15}$/.test(profile.contactNumber)
    && program === profile.program && profile.semester && Number.isInteger(profile.semester)
    && profile.semester >= 1 && profile.semester <= programSemesters[program]
    && Number.isInteger(profile.batch) && profile.batch >= 2000 && profile.batch <= 2100);
}

function accessErrorMessage(error: unknown) {
  const code = error instanceof FirebaseError ? error.code : '';
  switch (code) {
    case 'permission-denied':
      return 'Firestore denied access. Ask the project administrator to check the CampusConnect rules on the configured database.';
    case 'not-found':
      return 'The configured Firestore database could not be found. Ask the project administrator to check its database ID in Firebase Console.';
    case 'unauthenticated':
      return 'Your session could not be verified. Sign out and sign in again.';
    default:
      return 'CampusConnect could not reach Firestore. Check your connection and try again.';
  }
}

async function syncStudentRequest({ db }: Identity, user: User) {
  const email = user.email;
  if (!email) return;
  const requestRef = doc(db, 'studentRequests', user.uid);
  const pending = (await getDoc(requestRef)).data();
  const emailVerified = user.emailVerified;
  if (pending?.email !== email || pending?.emailVerified !== emailVerified) {
    await setDoc(requestRef, { collegeId: 'rtmssu', email, emailVerified });
  }
}

async function readAccess(identity: Identity, user: User): Promise<Access> {
  const { db } = identity;
  const memberRef = doc(db, 'memberships', user.uid);
  let member = (await getDoc(memberRef)).data();
  if (!member && user.email) {
    try {
      await syncStudentRequest(identity, user);
    } catch (error) {
      // A roster approval may have committed after we read the membership.
      member = (await getDoc(memberRef)).data();
      if (!member) throw error;
    }
  }
  if (!member && import.meta.env.VITE_USER_ACCESS_ENABLED !== 'false') {
    const decision = await getDoc(doc(db, 'colleges', 'rtmssu', 'registrationDecisions', user.uid)).catch(() => undefined);
    if (decision?.get('status') === 'Rejected') return { kind: 'denied', reason: String(decision.get('reason') || '') };
  }
  if (!member || member.active !== true || member.email !== user.email
    || typeof member.collegeId !== 'string' || !member.collegeId) {
    return { kind: 'denied' };
  }
  if (member.role === 'admin') {
    return { kind: 'staff', role: 'admin', collegeId: member.collegeId, permissions: ['jobs', 'reports', 'students'], managedAccess: true };
  }
  if (member.role === 'coordinator' || (member.role === 'staff' && typeof member.roleId === 'string')) {
    const [legacy, managed] = await Promise.all([
      member.role === 'staff' ? getDoc(doc(identity.db, 'colleges', member.collegeId, 'staffRoles', member.roleId)) : Promise.resolve(undefined),
      getDoc(doc(identity.db, 'colleges', member.collegeId, 'accessAssignments', user.uid)).catch(() => undefined),
    ]);
    if (member.role === 'staff' && !legacy?.exists() && !managed?.exists()) return { kind: 'denied' };
    return { kind: 'staff', role: member.role, collegeId: member.collegeId,
      permissions: member.role === 'coordinator' ? ['jobs'] : readPermissions(legacy?.get('permissions')),
      managedAccess: managed?.exists() };
  }
  if (member.role !== 'student') return { kind: 'denied' };
  const [record, photo, resume] = await Promise.all([
    getDoc(doc(db, 'students', user.uid)),
    getDoc(doc(db, 'students', user.uid, 'attachments', 'photo')),
    getDoc(doc(db, 'students', user.uid, 'attachments', 'resume')),
  ]);
  const careerResume = import.meta.env.VITE_RESUME_BANK_ENABLED === 'true' && !resume.exists()
    ? (await getDoc(doc(db, 'students', user.uid, 'careerStatus', 'resume'))).exists() : false;
  const data = record.data();
  const profile = data ? { ...data, program: typeof data.program === 'string' ? data.program : '' } as Profile : null;
  return { kind: 'student', profile, collegeId: member.collegeId,
    files: { photo: photo.exists(), resume: resume.exists() || careerResume }, photo: attachmentBlob(photo.data() ?? {}, 'photo') };
}

function Credentials({ identity, sharedJob }: { identity: Identity; sharedJob: boolean }) {
  const [mode, setMode] = useState<'sign-in' | 'register' | 'reset'>('sign-in');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const register = mode === 'register';
  const reset = mode === 'reset';
  const title = register ? 'Create an account' : reset ? 'Set or reset your password' : 'Sign in';

  function switchMode(next: typeof mode) {
    setError('');
    setNotice('');
    setMode(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email')).trim();
    const password = String(form.get('password'));
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (reset) {
        await sendPasswordResetEmail(identity.auth, email);
        setNotice('If an account exists, Firebase will send a link to set your password.');
      } else if (register) {
        await createUserWithEmailAndPassword(identity.auth, email, password);
      } else {
        await signInWithEmailAndPassword(identity.auth, email, password);
      }
    } catch {
      setError(reset ? 'The request failed. Check your email address and try again.'
        : register ? 'Account creation failed. Check your email and password, or try signing in.'
          : 'Sign-in failed. Check your credentials and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-layout">
      <aside className="auth-feature">
        <PortalBrand href="/" />
        <div className="auth-feature-copy">
          <CareersPhoto className="auth-photo" />
          <p className="auth-feature-title">Your next opportunity starts here.</p>
          <p>Find off-campus openings shared by your Training &amp; Placement cell.</p>
        </div>
      </aside>
      <section className="panel auth-panel account">
      {sharedJob && <Notice>Sign in to view the shared opportunity. CampusConnect will return you to the job.</Notice>}
      <PageHeader title={mode === 'sign-in' ? 'Welcome back' : title}
        description="Sign in with your institutional email. CampusConnect verifies your student or TNP access automatically." />
      <form onSubmit={submit}>
        <label>Institutional email<input type="email" name="email" autoComplete="username" required /></label>
        {!reset && <div className="auth-password">
          <label>Password<input type={showPassword ? 'text' : 'password'} name="password" required
            minLength={register ? 8 : undefined} autoComplete={register ? 'new-password' : 'current-password'} /></label>
          <button className="text-button" type="button" onClick={() => setShowPassword((visible) => !visible)}>
            {showPassword ? 'Hide' : 'Show'} password
          </button>
        </div>}
        {error && <Notice error>{error}</Notice>}
        {notice && <Notice>{notice}</Notice>}
        <button className="primary" type="submit" disabled={busy}>
          {reset ? 'Send password link' : register ? 'Create account' : 'Sign in'}
        </button>
      </form>
      <div className="account-actions">
        {mode === 'sign-in' ? (
          <>
            <button className="text-button" type="button" disabled={busy} onClick={() => switchMode('register')}>Create an account</button>
            <button className="text-button" type="button" disabled={busy} onClick={() => switchMode('reset')}>Set or reset password</button>
          </>
        ) : <button className="text-button" type="button" disabled={busy} onClick={() => switchMode('sign-in')}>Back to sign in</button>}
      </div>
      </section>
    </div>
  );
}

function VerifyEmail({ user }: { user: User }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    let checking = false;
    async function refreshVerification() {
      if (checking || document.hidden) return;
      checking = true;
      try {
        await reload(user);
        if (active && user.emailVerified) await user.getIdToken(true);
      } catch {
        // The manual check displays errors and can be retried.
      } finally {
        checking = false;
      }
    }
    const refresh = () => void refreshVerification();
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [user]);

  async function verify(send: boolean) {
    setBusy(true);
    setMessage('');
    try {
      if (send) {
        await sendEmailVerification(user);
        setMessage('Verification email sent. Open the link in your inbox, then check again here.');
      } else {
        await reload(user);
        await user.getIdToken(true);
        if (!user.emailVerified) setMessage('Verification is still pending.');
      }
    } catch {
      setMessage('The verification request failed. Try again shortly.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel detail account">
      <PageHeader title="Verify your email" description="Confirm your institutional email address to continue." />
      <div className="account-actions">
        <button className="primary" disabled={busy} onClick={() => void verify(true)}>Send verification email</button>
        <button className="text-button" disabled={busy} onClick={() => void verify(false)}>Check verification</button>
      </div>
      {message && <Notice>{message}</Notice>}
    </section>
  );
}

function ProfileForm({ identity, user, profile, files, photo, onSave, onAttachmentChange }: {
  identity: Identity; user: User; profile: Profile | null; onSave: (profile: Profile) => void;
  files: Record<AttachmentKind, boolean>; photo?: Blob;
  onAttachmentChange: (kind: AttachmentKind, uploaded: boolean, file?: Blob) => void;
}) {
  const detailsComplete = profileDetailsComplete(profile);
  const complete = detailsComplete && files.photo && files.resume;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [saveError, setSaveError] = useState(false);
  const [editing, setEditing] = useState(!detailsComplete);
  const [step, setStep] = useState<'personal' | 'academic'>('personal');
  const [photoUrl, setPhotoUrl] = useState('');
  useEffect(() => {
    if (!photo) { setPhotoUrl(''); return; }
    const url = URL.createObjectURL(photo);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  const [program, setProgram] = useState<Program | ''>(() => getProgram(profile?.program ?? '') ?? '');
  const [semester, setSemester] = useState(() =>
    program && profile?.semester && profile.semester >= 1 && profile.semester <= programSemesters[program]
      ? String(profile.semester) : '');
  const year = Number(yearFormat.format());
  const years = Array.from({ length: 5 }, (_, index) => year + index);

  function nextStep(form: HTMLFormElement) {
    const personal = form.querySelector('#profile-personal');
    const inputs = personal?.querySelectorAll('input') ?? [];
    for (const input of inputs) {
      if (!input.reportValidity()) return;
    }
    setMessage('');
    setStep('academic');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step === 'personal') {
      nextStep(event.currentTarget);
      return;
    }
    const invalid = [...event.currentTarget.querySelectorAll('input, select')].find(input =>
      (input instanceof HTMLInputElement || input instanceof HTMLSelectElement) && !input.validity.valid);
    if (invalid && (invalid instanceof HTMLInputElement || invalid instanceof HTMLSelectElement)) {
      const inPersonal = Boolean(invalid.closest('#profile-personal'));
      setStep(inPersonal ? 'personal' : 'academic');
      requestAnimationFrame(() => invalid.reportValidity());
      return;
    }
    const form = new FormData(event.currentTarget);
    const fields = { ...emptyFields };
    for (const { key } of profileFields) fields[key] = String(form.get(key)).trim();
    const batch = Number(form.get('batch'));
    const eligibilityNumber = String(form.get('eligibilityNumber') ?? '').trim();
    const contactNumber = String(form.get('contactNumber') ?? '').replace(/[\s()-]/g, '');
    const campus = campuses.find((value) => value === form.get('campus'));
    const selectedSemester = Number(semester);
    const currentYear = Number(yearFormat.format());
    if (Object.values(fields).some((value) => !value) || !program || !eligibilityNumber || !campus
      || !/^\+?\d{7,15}$/.test(contactNumber)
      || !Number.isInteger(selectedSemester) || selectedSemester < 1 || selectedSemester > programSemesters[program]
      || !Number.isInteger(batch) || batch < currentYear || batch > currentYear + 4 || !user.email) {
      setSaveError(true);
      setMessage('Check your details. Enter a contact number with 7–15 digits and select the campus, semester and graduation year.');
      if (Object.values(fields).some((value) => !value) || !eligibilityNumber || !/^\+?\d{7,15}$/.test(contactNumber)) setStep('personal');
      return;
    }
    const next = { ...fields, eligibilityNumber, contactNumber, campus, program, semester: selectedSemester, batch };
    setBusy(true);
    setMessage('');
    setSaveError(false);
    try {
      await setDoc(doc(identity.db, 'students', user.uid), { ...next, email: user.email, updatedAt: serverTimestamp() });
      if (identity.auth.currentUser?.uid === user.uid) onSave(next);
      setMessage('Profile saved.');
      setEditing(false);
    } catch {
      setSaveError(true);
      setMessage('The profile could not be saved. Check your connection and access, then try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="student-profile">
      <header className={editing ? 'profile-banner' : 'panel professional-profile'}>
        {!editing && <div className="professional-cover" aria-hidden="true" />}
        <div className="professional-intro">
          {photoUrl ? <img className="professional-avatar" src={photoUrl} alt="" />
            : <span className="profile-monogram" aria-hidden="true">{(profile?.name || user.email || 'S').charAt(0).toUpperCase()}</span>}
          <div><h1>{editing ? (complete ? 'Edit student profile' : 'Complete your student profile') : profile?.name || 'Student profile'}</h1>
            {!editing && <p className="professional-headline">{[profile?.program, profile?.branch].filter(Boolean).join(' · ')}</p>}
            <p>{[profile?.campus && `${profile.campus} campus`, profile?.batch && `Class of ${profile.batch}`].filter(Boolean).join(' · ') || user.email}</p>
          </div>
        </div>
        {!editing && <button type="button" className="primary profile-edit-toggle" onClick={() => {
          setProgram(getProgram(profile?.program ?? '') ?? '');
          setSemester(profile?.semester ? String(profile.semester) : '');
          setStep('personal');
          setMessage('');
          setEditing(true);
        }}>Edit profile</button>}
      </header>
      {!editing && message && <Notice>{message}</Notice>}
      {!complete && <section className="profile-checklist" aria-label="Required before accessing jobs">
        <p>Complete these steps to unlock Explore, Applied Jobs, and employer applications.</p>
        <ul>
          <li>{detailsComplete ? 'Saved' : 'Required'} · Personal and academic details</li>
          <li>{files.photo ? 'Uploaded' : 'Required'} · Profile photo</li>
          <li>{files.resume ? 'Uploaded' : 'Required'} · Resume</li>
        </ul>
      </section>}
      {editing && <ol className="profile-steps profile-edit-steps" aria-label="Profile editing progress">
        <li aria-current={step === 'personal' ? 'step' : undefined}><span>1</span> Personal details</li>
        <li aria-current={step === 'academic' ? 'step' : undefined}><span>2</span> Academic details</li>
      </ol>}
      <div className="profile-layout">
      {editing ? <form className="profile-edit" onSubmit={save} noValidate>
        <fieldset disabled={busy} hidden={step !== 'personal'} id="profile-personal" className="panel profile-module profile-edit-step">
          <legend>Personal details</legend>
          <label>Full name<input name="name" defaultValue={profile?.name} maxLength={100} autoComplete="name" required /></label>
          <label>Institutional email<input type="email" value={user.email ?? ''} readOnly /></label>
          <label>Contact number<input name="contactNumber" type="tel" autoComplete="tel"
            defaultValue={profile?.contactNumber} maxLength={24} required /></label>
          <label>Eligibility number<input name="eligibilityNumber" defaultValue={profile?.eligibilityNumber}
            maxLength={40} required /></label>
        </fieldset>
        <fieldset disabled={busy} hidden={step !== 'academic'} id="profile-academics" className="panel profile-module profile-edit-step">
          <legend>Academic details</legend>
          <label>Campus
            <select name="campus" defaultValue={profile?.campus ?? ''} required>
              <option value="">Select your campus</option>
              {campuses.map((campus) => <option key={campus}>{campus}</option>)}
            </select>
          </label>
          <label>Branch<input name="branch" defaultValue={profile?.branch} maxLength={80} required /></label>
          <label>Program
            <select value={program} required onChange={(event) => {
              setProgram(getProgram(event.target.value) ?? '');
              setSemester('');
            }}>
              <option value="">Select a program</option>
              {(Object.keys(programSemesters) as Program[]).map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
          <label>Current semester
            <select value={semester} onChange={(event) => setSemester(event.target.value)} disabled={!program} required>
              <option value="">{program ? 'Select a semester' : 'Select a program first'}</option>
              {program && Array.from({ length: programSemesters[program] }, (_, index) =>
                <option key={index + 1} value={index + 1}>Semester {index + 1}</option>)}
            </select>
          </label>
          <label>Graduation year
            <select name="batch" defaultValue={profile && years.includes(profile.batch) ? profile.batch : ''} required>
              <option value="">Select a graduation year</option>
              {years.map((option) => <option key={option}>{option}</option>)}
            </select>
          </label>
        </fieldset>
        <div className="profile-save" id="profile-review">
          {step === 'academic' && <button className="secondary" type="button" disabled={busy} onClick={() => {
            setMessage(''); setStep('personal');
          }}>Previous</button>}
          <button className="primary" type="submit" disabled={busy}>
            {step === 'personal' ? 'Next' : busy ? 'Saving…' : 'Save profile'}
          </button>
          {detailsComplete && <button className="text-button" type="button" disabled={busy} onClick={() => {
            setMessage(''); setEditing(false);
          }}>Cancel</button>}
          {message && <Notice error={saveError}>{message}</Notice>}
        </div>
      </form> : <div className="profile-edit">
        <ProfileDetailsSection id="profile-personal" title="Personal details" values={[
          ['Full name', profile?.name], ['Institutional email', user.email],
          ['Contact number', profile?.contactNumber], ['Eligibility number', profile?.eligibilityNumber],
        ]} />
        <ProfileDetailsSection id="profile-academics" title="Academic details" values={[
          ['Campus', profile?.campus], ['Program', profile?.program], ['Branch', profile?.branch],
          ['Current semester', profile?.semester], ['Graduation year', profile?.batch],
        ]} />
      </div>}
      <aside className="panel profile-files" id="profile-documents" aria-label="Profile documents">
        <h2>Profile documents</h2>
        <ProfileAttachments identity={identity} uid={user.uid}
          canEdit={editing || !complete} onChange={onAttachmentChange} />
      </aside>
      </div>
    </section>
  );
}

function ProfileDetailsSection({ id, title, values }: {
  id: string; title: string; values: [string, string | number | null | undefined][];
}) {
  return <section id={id} className="panel profile-read-section" aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{title}</h2>
    <dl>{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}</dl>
  </section>;
}

export function AccountGate({ identity, path, renderStudent }: {
  identity: Identity; path: string; renderStudent: (collegeId: string, profile: Pick<Profile, 'name' | 'campus' | 'batch'>) => ReactNode;
}) {
  const [session, setSession] = useState<{ user: User; verified: boolean } | null | undefined>(undefined);
  const [access, setAccess] = useState<Access>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [signOutError, setSignOutError] = useState(false);
  const authState = useRef<string | null | undefined>(undefined);

  useEffect(() => onIdTokenChanged(identity.auth, (user) => {
    const next = user ? JSON.stringify([user.uid, user.email, user.emailVerified]) : null;
    if (next === authState.current) return;
    authState.current = next;
    setAccess({ kind: 'loading' });
    setSession(user ? { user, verified: user.emailVerified } : null);
    setSignOutError(false);
  }), [identity]);

  const user = session?.user;
  const verified = session?.verified;
  useEffect(() => {
    if (!user) return;
    if (!verified) {
      // Existing staff may have a membership before completing verification.
      // For accounts without one, the verified access check retries the write.
      void syncStudentRequest(identity, user).catch(() => {});
      return;
    }
    let current = true;
    setAccess({ kind: 'loading' });
    void readAccess(identity, user).then((result) => {
      if (current) setAccess(result);
    }).catch((error: unknown) => {
      if (current) setAccess({ kind: 'error', message: accessErrorMessage(error) });
    });
    return () => { current = false; };
  }, [identity, session, user, verified, attempt]);

  if (session === undefined) return <PortalFrame loading>{null}</PortalFrame>;
  if (!session) return <PortalFrame standalone><Credentials identity={identity} sharedJob={path.startsWith('/j/')} /></PortalFrame>;

  let content: ReactNode;
  let navigation: NavigationItem[] = [];
  let section: string | undefined;
  if (!session.verified) {
    content = <VerifyEmail user={session.user} />;
  } else if (access.kind === 'loading') {
    content = null;
  } else if (access.kind === 'error' || access.kind === 'denied') {
    content = (
      <section className="panel detail account">
        <PageHeader title={access.kind === 'denied' ? 'Roster approval required' : 'Access check unavailable'}
          description={access.kind === 'denied'
            ? access.reason ? `Registration was rejected. ${access.reason}` : 'Your Training and Placement cell can review your account in the student roster.'
            : access.message} />
        <button className="secondary" onClick={() => {
          setAccess({ kind: 'loading' });
          setAttempt((value) => value + 1);
        }}>Check access again</button>
      </section>
    );
  } else if (access.kind === 'staff') {
    const admin = access.role === 'admin';
    const canJobs = access.permissions.includes('jobs');
    const canReport = access.permissions.includes('reports');
    const canStudents = access.permissions.includes('students');
    const canResumes = import.meta.env.VITE_RESUME_BANK_ENABLED === 'true' && (admin || access.permissions.includes('resumes'));
    const resumeBank = path === '/tnp/resume-bank' && canResumes;
    const overview = path === '/tnp/overview';
    const creating = path === '/tnp/jobs/new';
    const users = path === '/tnp/users' || path.startsWith('/tnp/users/');
    const reports = path === '/tnp/reports';
    const accessWorkspace = access.managedAccess && (path === '/tnp/users/access' || path === '/tnp/users' || (!admin && !canJobs && !canReport && !canStudents));
    const showJobs = canJobs && (path === '/tnp/jobs' || creating || (!users && !overview && !reports && !resumeBank && !admin));
    const management: NavigationItem[] = [
      ...(access.managedAccess ? [{ href: '/tnp/users/access', label: 'Access workspace', active: accessWorkspace }] : []),
      ...(canStudents ? [{ href: '/tnp/users/students', label: 'Student management', active: path === '/tnp/users/students' }] : []),
      ...(admin ? [
        { href: '/tnp/users/staff', label: 'Staff management', active: path === '/tnp/users/staff' },
        { href: '/tnp/users/roles', label: 'Roles and permissions', active: path === '/tnp/users/roles' },
      ] : []),
    ];
    section = 'TNP workspace';
    navigation = [
      ...(canJobs || canReport ? [{ href: '/tnp/overview', label: 'Overview', active: overview, icon: '⌂' }] : []),
      ...(canJobs ? [{ href: '/tnp/jobs', label: 'Job drafts', active: showJobs, icon: '▤' }] : []),
      ...(canReport ? [{ href: '/tnp/reports', label: 'Interest reports', active: reports, icon: '▥' }] : []),
      ...(canResumes ? [{ href: '/tnp/resume-bank', label: 'Resume Bank', active: resumeBank, icon: '?' }] : []),
      ...(management.length ? [{ href: '/tnp/users', label: 'User & Access Management', active: users || path === '/tnp' || !showJobs && !overview && !reports && !resumeBank,
        icon: '▣', children: [{ href: '/tnp/users', label: 'Overview', active: path === '/tnp/users' || path === '/tnp' }, ...management] }] : []),
    ];
    content = (
      <section className="account workspace-content">
        {accessWorkspace ? <AccessWorkspace identity={identity} />
          : resumeBank || (canResumes && !canJobs && !canReport && !management.length) ?
          <ResumeBank identity={identity} collegeId={access.collegeId} uid={session.user.uid} />
          : overview && (canJobs || canReport) ? <LiveOverview key={access.collegeId} identity={identity} collegeId={access.collegeId}
          canReport={canReport} canCreate={canJobs} /> : showJobs
          ? <JobDrafts key={creating ? 'create' : 'jobs'} identity={identity} collegeId={access.collegeId} uid={session.user.uid}
              canViewInterest={canReport} startWithDraft={creating} />
          : reports && canReport ? <PublishedInterestDirectory identity={identity} collegeId={access.collegeId} />
          : path === '/tnp/users/students' && canStudents ? <StudentRoster identity={identity} collegeId={access.collegeId} />
          : admin && (path === '/tnp/users/staff' || path === '/tnp/users/roles')
            ? <UserManagement key={path} identity={identity} collegeId={access.collegeId} rolesOnly={path.endsWith('/roles')} />
          : management.length ? <section><PageHeader title="User & Access Management" description="Manage access to your college workspace." />
              <div className="management-links">{management.map(item => <a className="panel" key={item.href} href={item.href}>{item.label} →</a>)}</div>
            </section>
          : canReport ? <PublishedInterestDirectory identity={identity} collegeId={access.collegeId} />
          : <Notice>No workspace permissions have been assigned. Contact your college administrator.</Notice>}
      </section>
    );
  } else if (access.kind === 'student') {
    const ready = profileDetailsComplete(access.profile) && access.files.photo && access.files.resume;
    const careerEnabled = import.meta.env.VITE_RESUME_BANK_ENABLED === 'true';
    if (ready) {
      section = 'Student portal';
      navigation = [
        { href: '/overview', label: 'Home', icon: '⌂', active: path === '/overview' },
        { href: '/', label: 'Explore', icon: '⌕', active: path === '/' || path.startsWith('/j/') },
        { href: '/opportunities', label: 'Applied Jobs', icon: '▤', active: /^\/opportunities\/?$/.test(path) },
        { href: '/saved', label: 'Saved Jobs', icon: '☆', active: /^\/saved\/?$/.test(path) },
        ...(careerEnabled ? [{ href: '/career-profile', label: 'Career profile', icon: '?', active: path === '/career-profile' }] : []),
        { href: '/account', label: 'Profile', icon: '♙', active: path === '/account' },
      ];
    }
    content = path === '/career-profile' && careerEnabled
      ? <CareerProfile key={session.user.uid} identity={identity} onResumeChange={(resume) => setAccess((current) => current.kind === 'student'
        ? { ...current, files: { ...current.files, resume } } : current)} />
      : path === '/account' || !ready
      ? <>{careerEnabled && !ready && <p><a href="/career-profile">Open Career Profile to upload a resume</a></p>}<ProfileForm key={session.user.uid} identity={identity} user={session.user}
          profile={access.profile} files={access.files} photo={access.photo}
          onSave={(profile) => setAccess((current) => current.kind === 'student' ? { ...current, profile } : current)}
          onAttachmentChange={(kind, uploaded, file) => setAccess((current) => current.kind === 'student'
            ? { ...current, files: { ...current.files, [kind]: uploaded },
                photo: kind === 'photo' ? file : current.photo } : current)} /></>
      : path === '/tnp' || path.startsWith('/tnp/')
        ? <section className="panel detail"><h1>Staff access required</h1><p><a href="/">Return to Explore</a></p></section>
        : renderStudent(access.collegeId, access.profile!);
  }

  return (
    <PortalFrame navigation={navigation} section={section} loading={session.verified && access.kind === 'loading'}
      email={session.user.email} onSignOut={() => {
      setSignOutError(false);
      void signOut(identity.auth).catch(() => setSignOutError(true));
    }}>
      {signOutError && <Notice error>Sign-out failed. Try again.</Notice>}
      <Suspense fallback={<p role="status">Loading workspace?</p>}>{content}</Suspense>
    </PortalFrame>
  );
}

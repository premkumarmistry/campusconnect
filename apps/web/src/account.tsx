import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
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
import { campuses } from './campuses';
import { ProfileAttachments, type AttachmentKind } from './profile-attachments';
import { CareersPhoto, Notice, PageHeader, PortalBrand, PortalFrame, type NavigationItem } from './ui';

const profileFields = [
  { key: 'name', label: 'Full name', limit: 100 },
  { key: 'branch', label: 'Branch', limit: 80 },
] as const;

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
  | { kind: 'denied' }
  | { kind: 'error'; message: string }
  | { kind: 'staff'; role: 'coordinator' | 'admin'; collegeId: string }
  | { kind: 'student'; profile: Profile | null; collegeId: string; files: Record<AttachmentKind, boolean> };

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
  if (!member || member.active !== true || member.email !== user.email
    || typeof member.collegeId !== 'string' || !member.collegeId) {
    return { kind: 'denied' };
  }
  if (member.role === 'coordinator' || member.role === 'admin') {
    return { kind: 'staff', role: member.role, collegeId: member.collegeId };
  }
  if (member.role !== 'student') return { kind: 'denied' };
  const [record, photo, resume] = await Promise.all([
    getDoc(doc(db, 'students', user.uid)),
    getDoc(doc(db, 'students', user.uid, 'attachments', 'photo')),
    getDoc(doc(db, 'students', user.uid, 'attachments', 'resume')),
  ]);
  const data = record.data();
  const profile = data ? { ...data, program: typeof data.program === 'string' ? data.program : '' } as Profile : null;
  return { kind: 'student', profile, collegeId: member.collegeId, files: { photo: photo.exists(), resume: resume.exists() } };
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

function ProfileForm({ identity, user, profile, files, onSave, onAttachmentChange }: {
  identity: Identity; user: User; profile: Profile | null; onSave: (profile: Profile) => void;
  files: Record<AttachmentKind, boolean>; onAttachmentChange: (kind: AttachmentKind, uploaded: boolean) => void;
}) {
  const detailsComplete = profileDetailsComplete(profile);
  const complete = detailsComplete && files.photo && files.resume;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [saveError, setSaveError] = useState(false);
  const [program, setProgram] = useState<Program | ''>(() => getProgram(profile?.program ?? '') ?? '');
  const [semester, setSemester] = useState(() =>
    program && profile?.semester && profile.semester >= 1 && profile.semester <= programSemesters[program]
      ? String(profile.semester) : '');
  const year = Number(yearFormat.format());
  const years = Array.from({ length: 5 }, (_, index) => year + index);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
    } catch {
      setSaveError(true);
      setMessage('The profile could not be saved. Check your connection and access, then try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="student-profile">
      <header className="profile-banner">
        <span className="profile-monogram" aria-hidden="true">{(profile?.name || user.email || 'S').charAt(0).toUpperCase()}</span>
        <div><h1>{complete ? 'Student profile' : 'Complete your student profile'}</h1>
          <p>{user.email}{profile?.campus ? ` · ${profile.campus} campus` : ''}</p></div>
      </header>
      {!complete && <section className="profile-checklist" aria-label="Required before accessing jobs">
        <p>Complete these steps to unlock Explore, Applied Jobs, and employer applications.</p>
        <ul>
          <li>{detailsComplete ? 'Saved' : 'Required'} · Personal and academic details</li>
          <li>{files.photo ? 'Uploaded' : 'Required'} · Profile photo</li>
          <li>{files.resume ? 'Uploaded' : 'Required'} · Resume</li>
        </ul>
      </section>}
      <nav className="profile-steps" aria-label="Profile sections">
        <a href="#profile-personal"><span>1</span> Personal</a>
        <a href="#profile-academics"><span>2</span> Academics</a>
        <a href="#profile-documents"><span>3</span> Documents</a>
        <a href="#profile-review"><span>4</span> Review and save</a>
      </nav>
      <div className="profile-layout">
      <form className="profile-edit" onSubmit={save}>
        <fieldset disabled={busy} id="profile-personal" className="panel profile-module">
          <legend>Personal details</legend>
          <label>Full name<input name="name" defaultValue={profile?.name} maxLength={100} autoComplete="name" required /></label>
          <label>Institutional email<input type="email" value={user.email ?? ''} readOnly /></label>
          <label>Contact number<input name="contactNumber" type="tel" autoComplete="tel"
            defaultValue={profile?.contactNumber} maxLength={24} required /></label>
          <label>Eligibility number<input name="eligibilityNumber" defaultValue={profile?.eligibilityNumber}
            maxLength={40} required /></label>
        </fieldset>
        <fieldset disabled={busy} id="profile-academics" className="panel profile-module">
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
          <button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
          {message && <Notice error={saveError}>{message}</Notice>}
        </div>
      </form>
      <aside className="panel profile-files" id="profile-documents" aria-label="Profile documents">
        <h2>Profile documents</h2>
        <ProfileAttachments identity={identity} uid={user.uid} canEdit onChange={onAttachmentChange} />
      </aside>
      </div>
    </section>
  );
}

function CareerWelcome() {
  return <section className="profile-banner career-welcome" aria-busy="true" aria-labelledby="career-welcome">
    <div>
      <h1 id="career-welcome">Make your projects count.</h1>
      <p>Pick one project you’re proud of. In your resume, describe what you built and what changed because of your work.</p>
    </div>
    <CareersPhoto className="career-welcome-photo" />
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

  if (session === undefined) return <PortalFrame><CareerWelcome /></PortalFrame>;
  if (!session) return <PortalFrame standalone><Credentials identity={identity} sharedJob={path.startsWith('/j/')} /></PortalFrame>;

  let content: ReactNode;
  let navigation: NavigationItem[] = [];
  let section: string | undefined;
  if (!session.verified) {
    content = <VerifyEmail user={session.user} />;
  } else if (access.kind === 'loading') {
    content = <CareerWelcome />;
  } else if (access.kind === 'error' || access.kind === 'denied') {
    content = (
      <section className="panel detail account">
        <PageHeader title={access.kind === 'denied' ? 'Roster approval required' : 'Access check unavailable'}
          description={access.kind === 'denied'
            ? 'Your Training and Placement cell can review your account in the student roster.'
            : access.message} />
        <button className="secondary" onClick={() => {
          setAccess({ kind: 'loading' });
          setAttempt((value) => value + 1);
        }}>Check access again</button>
      </section>
    );
  } else if (access.kind === 'staff') {
    const overview = path === '/tnp/overview';
    const creating = path === '/tnp/jobs/new';
    const showJobs = !overview && (access.role === 'coordinator' || path === '/tnp/jobs' || creating);
    section = 'TNP workspace';
    navigation = [
      { href: '/tnp/overview', label: 'Overview', active: overview, icon: '⌂' },
      { href: '/tnp/jobs', label: 'Job drafts', active: showJobs, icon: '▤' },
      ...(access.role === 'admin' ? [{ href: '/tnp', label: 'Student roster', active: !showJobs && !overview, icon: '♙' }] : []),
    ];
    content = (
      <section className="account workspace-content">
        {overview ? <LiveOverview key={access.collegeId} identity={identity} collegeId={access.collegeId}
          canReport={access.role === 'admin'} /> : showJobs
          ? <JobDrafts key={creating ? 'create' : 'jobs'} identity={identity} collegeId={access.collegeId} uid={session.user.uid}
              canViewInterest={access.role === 'admin'} startWithDraft={creating} />
          : <StudentRoster identity={identity} collegeId={access.collegeId} />}
      </section>
    );
  } else if (access.kind === 'student') {
    const ready = profileDetailsComplete(access.profile) && access.files.photo && access.files.resume;
    if (ready) {
      section = 'Student portal';
      navigation = [
        { href: '/overview', label: 'Home', icon: '⌂', active: path === '/overview' },
        { href: '/', label: 'Explore', icon: '⌕', active: path === '/' || path.startsWith('/j/') },
        { href: '/opportunities', label: 'Applied Jobs', icon: '▤', active: /^\/opportunities\/?$/.test(path) },
        { href: '/saved', label: 'Saved Jobs', icon: '☆', active: /^\/saved\/?$/.test(path) },
        { href: '/account', label: 'Profile', icon: '♙', active: path === '/account' },
      ];
    }
    content = path === '/account' || !ready
      ? <ProfileForm key={session.user.uid} identity={identity} user={session.user}
          profile={access.profile} files={access.files}
          onSave={(profile) => setAccess((current) => current.kind === 'student' ? { ...current, profile } : current)}
          onAttachmentChange={(kind, uploaded) => setAccess((current) => current.kind === 'student'
            ? { ...current, files: { ...current.files, [kind]: uploaded } } : current)} />
      : path === '/tnp' || path.startsWith('/tnp/')
        ? <section className="panel detail"><h1>Staff access required</h1><p><a href="/">Return to Explore</a></p></section>
        : renderStudent(access.collegeId, access.profile!);
  }

  return (
    <PortalFrame navigation={navigation} section={section}
      email={session.user.email} onSignOut={() => {
      setSignOutError(false);
      void signOut(identity.auth).catch(() => setSignOutError(true));
    }}>
      {signOutError && <Notice error>Sign-out failed. Try again.</Notice>}
      {content}
    </PortalFrame>
  );
}

import { lazy, Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { FirebaseError } from 'firebase/app';
import {
  createUserWithEmailAndPassword, onIdTokenChanged, reload, sendEmailVerification, sendPasswordResetEmail,
  signInWithEmailAndPassword, signOut, type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore/lite';
import { getFunctions, httpsCallable } from 'firebase/functions';
import type { CareerStudent } from './career-bank';
import type { Identity } from './firebase';
import { StudentRoster } from './roster';
import { JobDrafts } from './job-drafts';
import { LiveOverview } from './live-overview';
import { PublishedInterestDirectory } from './job-interest';
import { readPermissions, UserManagement, type Permission } from './user-management';
import { AcademicPathPicker, campusId, campusLabel, findAcademic, useAcademicMaster, type AcademicMaster } from './academic-master';
import { attachmentBlob, ProfileAttachments, type AttachmentKind } from './profile-attachments';
import { BrandLoading, CareersPhoto, Notice, PageHeader, PortalBrand, PortalFrame, type NavigationItem } from './ui';

import './profile-hub.css';

const profileFields = [
  { key: 'name', label: 'Full name', limit: 100 },
  { key: 'branch', label: 'Branch', limit: 80 },
] as const;

const StudentOjtSummary = lazy(async () => ({ default: (await import('./ojt')).StudentOjtSummary }));
const StudentOjt = lazy(async () => ({ default: (await import('./ojt')).StudentOjt }));
const AdminOjt = lazy(async () => ({ default: (await import('./ojt')).AdminOjt }));
const ojtEnabled = import.meta.env.VITE_OJT_ENABLED === 'true';

const CampusAssistant = lazy(async () => ({ default: (await import('./campus-assistant')).CampusAssistant }));
const AccessWorkspace = lazy(async () => ({ default: (await import('./access-workspace')).AccessWorkspace }));
const CareerProfile = lazy(async () => ({ default: (await import('./career-bank')).CareerProfile }));
const ResumeBank = lazy(async () => ({ default: (await import('./career-bank')).ResumeBank }));
const MyResume = lazy(async () => ({ default: (await import('./my-resume')).MyResume }));
const AcademicAdmin = lazy(async () => ({ default: (await import('./academic-admin')).AcademicAdmin }));

const yearFormat = new Intl.DateTimeFormat('en-IN', { year: 'numeric', timeZone: 'Asia/Kolkata' });

type ProfileFields = Record<(typeof profileFields)[number]['key'], string>;
type Profile = ProfileFields & { program: string; batch: number; semester?: number;
  eligibilityNumber?: string; campus?: string; contactNumber?: string; campusId?: string; schoolId?: string; programmeId?: string; branchId?: string; academicYear?: number };
type Access =
  | { kind: 'loading' }
  | { kind: 'denied'; reason?: string }
  | { kind: 'error'; message: string }
  | { kind: 'staff'; role: 'coordinator' | 'admin' | 'staff'; collegeId: string; permissions: Permission[]; managedAccess?: boolean; managedResume?: boolean; name?: string }
  | { kind: 'student'; profile: Profile | null; collegeId: string; files: Record<AttachmentKind, boolean>; photo?: Blob };

const emptyFields: ProfileFields = { name: '', branch: '' };

function profileDetailsComplete(profile: Profile | null, master: AcademicMaster) {
  if (!profile) return false;
  const program = findAcademic(master.programmes, profile.programmeId || profile.program);
  return Boolean(profileFields.every(({ key, limit }) =>
    typeof profile[key] === 'string' && profile[key].trim() && profile[key].length <= limit)
    && typeof profile.eligibilityNumber === 'string' && profile.eligibilityNumber.trim() && profile.eligibilityNumber.length <= 40
    && campusId(profile.campus, master)
    && typeof profile.contactNumber === 'string' && /^\+?\d{7,15}$/.test(profile.contactNumber)
    && program && profile.semester && Number.isInteger(profile.semester)
    && profile.semester >= 1 && profile.semester <= (program.semesters || 0)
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
    return { kind: 'staff', role: 'admin', collegeId: member.collegeId, permissions: ['jobs', 'reports', 'students'], managedAccess: true,
      name: typeof member.name === 'string' ? member.name : undefined };
  }
  if (member.role === 'coordinator' || (member.role === 'staff' && typeof member.roleId === 'string')) {
    const [legacy, managed] = await Promise.all([
      member.role === 'staff' ? getDoc(doc(identity.db, 'colleges', member.collegeId, 'staffRoles', member.roleId)) : Promise.resolve(undefined),
      getDoc(doc(identity.db, 'colleges', member.collegeId, 'accessAssignments', user.uid)).catch(() => undefined),
    ]);
    if (member.role === 'staff' && !legacy?.exists() && !managed?.exists()) return { kind: 'denied' };
    const managedResume = managed?.exists() && import.meta.env.VITE_RESUME_BANK_ENABLED === 'true' &&
      !readPermissions(legacy?.get('permissions')).includes('resumes')
      ? await httpsCallable<{ action: string }, { grants: string[] }>(getFunctions(identity.auth.app), 'userAccess')({ action: 'bootstrap' })
        .then(({ data }) => data.grants.includes('resume.view'), () => false) : false;
    return { kind: 'staff', role: member.role, collegeId: member.collegeId,
      permissions: member.role === 'coordinator' ? ['jobs'] : readPermissions(legacy?.get('permissions')),
      managedAccess: managed?.exists(), managedResume, name: typeof member.name === 'string' ? member.name : undefined };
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

function Credentials({ identity, sharedJob, assistant }: { identity: Identity; sharedJob: boolean; assistant: boolean }) {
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
          <p className="auth-feature-title">University placement portal</p>
          <p>Browse openings, manage applications and connect with the Training &amp; Placement cell.</p>
        </div>
      </aside>
      <section className="panel auth-panel account">
      {assistant && <Notice>Sign in to open CampusConnect AI with your campus account.</Notice>}
      {sharedJob && <Notice>Sign in to view the shared opportunity. CampusConnect will return you to the job.</Notice>}
      <PageHeader title={title}
        description={reset ? "Enter your institutional email to receive a password link." : "Use your institutional email to access CampusConnect."} />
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

type ProfileSection = 'overview' | 'personal' | 'academic' | 'career' | 'documents';
type EditSection = 'personal' | 'academic' | 'all';
type ProfileFacts = [string, string | number | null | undefined][];

function ProfileForm({ identity, user, profile, files, photo, careerEnabled, openCareer, onResumeChange, onSave, onAttachmentChange }: {
  identity: Identity; user: User; profile: Profile | null; onSave: (profile: Profile) => void;
  files: Record<AttachmentKind, boolean>; photo?: Blob;
  careerEnabled: boolean; openCareer: boolean;
  onResumeChange: (available: boolean) => void;
  onAttachmentChange: (kind: AttachmentKind, uploaded: boolean, file?: Blob) => void;
}) {
  const { master } = useAcademicMaster();
  const detailsComplete = profileDetailsComplete(profile, master);
  const [section, setSection] = useState<ProfileSection>(openCareer ? 'career' : 'overview');
  const [editing, setEditing] = useState<EditSection>();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [photoUrl, setPhotoUrl] = useState('');
  const [career, setCareer] = useState<CareerStudent>();
  const [careerRequest, setCareerRequest] = useState<{ tab: string }>();
  const [photoRequested, setPhotoRequested] = useState(false);

  useEffect(() => {
    if (openCareer) setSection('career');
  }, [openCareer]);
  useEffect(() => {
    if (!photo) { setPhotoUrl(''); return; }
    const url = URL.createObjectURL(photo);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    const follow = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement) || link.target || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const url = new URL(link.href);
      if (url.origin !== location.origin || url.pathname === location.pathname) return;
      if (busy || !window.confirm('Discard your unsaved profile changes?')) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', follow, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', follow, true);
    };
  }, [dirty, busy]);

  const personal: ProfileFacts = [
    ['Full name', profile?.name], ['Institutional email', user.email],
    ['Contact number', profile?.contactNumber], ['Eligibility number', profile?.eligibilityNumber],
  ];
  const academic: ProfileFacts = [
    ['Campus', profile?.campus ? campusLabel(profile.campus, master) : undefined],
    ['School', findAcademic(master.schools, profile?.schoolId)?.label],
    ['Programme', findAcademic(master.programmes, profile?.programmeId || profile?.program)?.label || profile?.program],
    ['Branch or specialization', findAcademic(master.branches, profile?.branchId || profile?.branch)?.label || profile?.branch],
    ['Current semester', profile?.semester], ['Graduation year', profile?.batch],
    ...(career?.career.department ? ([['Department', String(career.career.department)]] as ProfileFacts) : []),
    ...(typeof career?.career.cgpa === 'number' ? ([['CGPA', career.career.cgpa]] as ProfileFacts) : []),
    ...(typeof career?.career.backlogs === 'number' ? [['Active backlogs', career.career.backlogs] ] as ProfileFacts : []),
  ];
  const skills = (Array.isArray(career?.career.skills) ? career.career.skills : []) as { name: string }[];
  const links = ((Array.isArray(career?.career.links) ? career.career.links : []) as { platform: string; url: string }[])
    .filter(item => {
      try { return ['http:', 'https:'].includes(new URL(item.url).protocol); } catch { return false; }
    });
  const name = profile?.name || 'Student profile';
  const initials = profile?.name?.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || user.email?.charAt(0).toUpperCase() || 'S';
  const summary = typeof career?.career.summary === 'string' ? career.career.summary : '';
  const personalReady = Boolean(profile?.name && profile.contactNumber && profile.eligibilityNumber && user.email);
  const academicReady = Boolean(profile?.program && profile.branch && profile.campus && profile.semester && profile.batch);

  function navigate(next: ProfileSection) {
    if (busy || (dirty && !window.confirm('Discard your unsaved profile changes?'))) return false;
    setEditing(undefined);
    setDirty(false);
    setSection(next);
    return true;
  }
  function edit(target: 'personal' | 'academic') {
    if (navigate(target)) {
      setSaved(false);
      setEditing(detailsComplete ? target : 'all');
    }
  }
  function openCareerSection(tab: string) {
    if (navigate('career')) setCareerRequest({ tab });
  }
  const completion = [
    { title: 'Personal information', done: personalReady, weight: 20, action: () => edit('personal') },
    { title: 'Academic information', done: academicReady, weight: 20, action: () => edit('academic') },
    { title: 'Profile photo', done: files.photo, weight: 5, action: () => { if (navigate('documents')) setPhotoRequested(true); } },
    { title: 'Resume', done: files.resume, weight: 20, action: () => navigate('documents') },
    ...(careerEnabled ? [
      { title: 'Technical skills', done: skills.length > 0, weight: 15, action: () => openCareerSection('Skills & links') },
      { title: 'Professional summary', done: Boolean(summary.trim()), weight: 10, action: () => openCareerSection('Academics') },
      { title: 'Professional links', done: links.length > 0, weight: 5, action: () => openCareerSection('Skills & links') },
      { title: 'Projects or certifications', done: ['projects', 'certificates'].some(key => Array.isArray(career?.career[key]) && (career.career[key] as unknown[]).length > 0),
        weight: 5, action: () => openCareerSection('Projects & experience') },
    ] : []),
  ];
  const progress = Math.round(100 * completion.reduce((total, item) => total + (item.done ? item.weight : 0), 0) /
    completion.reduce((total, item) => total + item.weight, 0));
  const pending = completion.filter(item => !item.done);
  const tabs: { id: ProfileSection; label: string }[] = [
    { id: 'overview', label: 'Overview' }, { id: 'personal', label: 'Personal details' }, { id: 'academic', label: 'Academic details' },
    ...(careerEnabled ? [{ id: 'career' as const, label: 'Career profile' }] : []), { id: 'documents', label: 'Documents' },
  ];

  return <section className="student-profile profile-studio" aria-label="Student profile">
    <header className="panel profile-identity">
      <div className="profile-portrait">
        {photoUrl ? <img src={photoUrl} alt="" /> : <span aria-hidden="true">{initials}</span>}
        <button type="button" className="profile-camera" aria-label="Change profile photo" title="Change profile photo"
          onClick={() => { if (navigate('documents')) setPhotoRequested(true); }} />
      </div>
      <div className="profile-identity-copy">
        <h1>{name}</h1>
        {[profile?.program, profile?.branch, career?.career.department && String(career.career.department)].some(Boolean) &&
          <p className="profile-course">{[profile?.program, profile?.branch, career?.career.department && String(career.career.department)].filter(Boolean).join(' \u00b7 ')}</p>}
        <p>{[profile?.campus && campusLabel(profile.campus, master), profile?.batch && 'Class of ' + profile.batch, user.email].filter(Boolean).join(' \u00b7 ')}</p>
      </div>
      <button type="button" className="primary" onClick={() => edit('personal')}>{detailsComplete ? 'Edit profile' : 'Complete profile'}</button>
    </header>
    <nav className="profile-section-tabs" aria-label="Profile sections">{tabs.map(tab =>
      <button type="button" key={tab.id} aria-current={section === tab.id ? 'page' : undefined} aria-controls={'profile-panel-' + tab.id}
        onClick={() => { if (navigate(tab.id)) setPhotoRequested(false); }}>{tab.label}</button>)}</nav>
    {saved && <Notice>Profile changes saved.</Notice>}
    <div className="profile-studio-layout">
      <div className="profile-studio-main">
        {section === 'overview' && <div className="profile-section-stack" id="profile-panel-overview">
          <ProfileFactCard title="Personal details" values={personal} onEdit={() => edit('personal')} />
          <ProfileFactCard title="Academic details" values={academic} onEdit={() => edit('academic')} />
          {careerEnabled && <section className="panel profile-info-card">
            <header><h2>Professional summary</h2><button type="button" className="text-button" onClick={() => openCareerSection('Academics')}>{summary ? 'Edit' : 'Add summary'}</button></header>
            <p>{summary || 'Add a short introduction about your skills and career interests.'}</p>
            {skills.length > 0 && <div className="profile-skill-list" aria-label="Technical skills">{skills.map((skill, index) =>
              <span key={skill.name + index}>{skill.name}</span>)}</div>}
            <button type="button" className="text-button" onClick={() => openCareerSection('Skills & links')}>{skills.length ? 'Manage skills' : 'Add skills'}</button>
          </section>}
        </div>}
        {(section === 'personal' || section === 'academic') && <div id={'profile-panel-' + section}>
          {editing ? <InlineProfileEditor key={editing} identity={identity} user={user} profile={profile} editing={editing}
            busy={busy} setBusy={setBusy} onChange={() => setDirty(true)}
            onCancel={() => navigate(section)} onSaved={next => { onSave(next); setEditing(undefined); setDirty(false); setSaved(true); }} />
            : <ProfileFactCard title={section === 'personal' ? 'Personal details' : 'Academic details'}
              values={section === 'personal' ? personal : academic} onEdit={() => edit(section)} />}
        </div>}
        {careerEnabled && <div id="profile-panel-career" hidden={section !== 'career'}>
          <Suspense fallback={section === 'career' ? <BrandLoading busy label="Loading career profile" /> : null}>
            <CareerProfile identity={identity} onResumeChange={onResumeChange} embedded onEditProfile={() => edit('personal')}
              onRecord={setCareer} requestedSection={careerRequest} />
          </Suspense>
        </div>}
        {section === 'documents' && <div className="panel profile-info-card" id="profile-panel-documents">
          <h2>Documents</h2>
          <ProfileAttachments identity={identity} uid={user.uid} canEdit onChange={onAttachmentChange} focusPhoto={photoRequested} />
          {careerEnabled && <a className="secondary" href="/my-resume">Open My Resume</a>}
        </div>}
      </div>
      <aside className="profile-section-stack" aria-label="Profile progress and resources">
        <section className="panel profile-info-card">
          <header><h2>Profile completion</h2>{(!careerEnabled || career) && <strong>{progress}%</strong>}</header>
          {careerEnabled && !career ? <p className="metadata">Career information is unavailable until it loads.</p> : <>
            <progress aria-label="Profile completion" max={100} value={progress} />
            {pending.length > 0 ? <ul className="profile-missing">{pending.map(item =>
              <li key={item.title}><button className="text-button" type="button" onClick={item.action}>{item.title} <span aria-hidden="true">{'\u2197'}</span></button></li>)}</ul>
              : <p>All supported profile sections are complete.</p>}
          </>}
        </section>
        <section className="panel profile-info-card">
          <h2>Resume</h2><p>{career?.primary?.title || (files.resume ? 'Resume uploaded' : 'Upload your resume')}</p>
          {career?.primary && <p className="metadata">Primary version {'\u00b7'} {Math.ceil(career.primary.size / 1024)} KB</p>}
          <button type="button" className="secondary" onClick={() => career?.primary ? openCareerSection('Resumes') : navigate('documents')}>Manage resume</button>
        </section>
        {careerEnabled && <section className="panel profile-info-card">
          <header><h2>Professional links</h2><button className="text-button" type="button" onClick={() => openCareerSection('Skills & links')}>{links.length ? 'Edit' : 'Add links'}</button></header>
          {links.length ? <ul className="profile-link-list">{links.map((link, index) =>
            <li key={link.url + index}><a href={link.url} target="_blank" rel="noopener noreferrer">{link.platform || new URL(link.url).hostname} <span aria-hidden="true">{'\u2197'}</span></a></li>)}</ul>
            : <p className="metadata">Add a LinkedIn, GitHub or portfolio link.</p>}
        </section>}
        {ojtEnabled && <Suspense fallback={null}><StudentOjtSummary identity={identity} /></Suspense>}
        <section className="panel profile-info-card"><h2>Placement readiness</h2>
          <ul className="profile-readiness">{[
            ['Personal details', personalReady], ['Academic details', academicReady],
            ['Profile photo', files.photo], ['Resume', files.resume],
          ].map(([label, done]) => <li key={String(label)}><span>{label}</span><strong data-done={Boolean(done)}>{done ? 'Complete' : 'Required'}</strong></li>)}</ul>
          <p className="metadata">Each opportunity has its own eligibility criteria.</p>
        </section>
      </aside>
    </div>
  </section>;
}

function ProfileFactCard({ title, values, onEdit }: { title: string; values: ProfileFacts; onEdit: () => void }) {
  return <section className="panel profile-info-card">
    <header><h2>{title}</h2><button type="button" className="text-button" onClick={onEdit}>Edit<span className="profile-visually-hidden"> {title.toLowerCase()}</span></button></header>
    <dl className="profile-fact-grid">{values.map(([label, value]) => <div key={label}>
      <dt>{label}</dt><dd>{value ?? '\u2014'}</dd>
    </div>)}</dl>
  </section>;
}

function InlineProfileEditor({ identity, user, profile, editing, busy, setBusy, onChange, onCancel, onSaved }: {
  identity: Identity; user: User; profile: Profile | null; editing: EditSection; busy: boolean;
  setBusy: (busy: boolean) => void; onChange: () => void; onCancel: () => void; onSaved: (profile: Profile) => void;
}) {
  const { master } = useAcademicMaster();
  const [error, setError] = useState('');
  const [phoneError, setPhoneError] = useState(false);
  const [rosterBranch, setRosterBranch] = useState('');
  const personal = editing !== 'academic';
  const academic = editing !== 'personal';
  const year = Number(yearFormat.format());
  const years = Array.from({ length: 5 }, (_, index) => year + index);
  const catalogueConfigured = master.mappings.some(item => item.active);
  useEffect(() => {
    if (!academic || catalogueConfigured || profile?.branch || !user.email) return;
    let active = true;
    void getDoc(doc(identity.db, 'memberships', user.uid)).then(member => {
      const college = member.get('collegeId');
      return typeof college === 'string' ? getDoc(doc(identity.db, 'colleges', college, 'studentRoster', user.email!.toLowerCase())) : undefined;
    }).then(row => { if (active && typeof row?.get('branch') === 'string') setRosterBranch(row.get('branch')); }).catch(() => {});
    return () => { active = false; };
  }, [identity, user, catalogueConfigured, academic, profile?.branch]);
  const verifiedBranch = !profile?.schoolId && !profile?.branchId ? profile?.branch || rosterBranch : undefined;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !user.email) return;
    const form = new FormData(event.currentTarget);
    const value = (key: keyof Profile) => String(form.get(key) ?? profile?.[key] ?? '').trim();
    const contactNumber = value('contactNumber').replace(/[\s()-]/g, '');
    if (personal && !/^\+?\d{7,15}$/.test(contactNumber)) {
      setPhoneError(true);
      event.currentTarget.querySelector<HTMLInputElement>('[name="contactNumber"]')?.focus();
      return;
    }
    const personalValues = { name: value('name'), eligibilityNumber: value('eligibilityNumber'), contactNumber };
    const campus = value('campus'), schoolId = value('schoolId'), programmeId = value('programmeId'), branchId = value('branchId');
    const legacyBranch = !catalogueConfigured && verifiedBranch && form.get('legacyBranch') === verifiedBranch ? verifiedBranch : undefined;
    const academicValues = { campus, campusId: campus, programmeId, ...(legacyBranch ? { branch: legacyBranch } : { schoolId, branchId, branch: branchId }),
      program: programmeId, semester: Number(value('semester')), academicYear: Number(value('academicYear')), batch: Number(value('batch')) };
    const path = master.mappings.some(item => item.active && item.campus === campus && item.school === schoolId &&
      item.programme === programmeId && item.branch === branchId);
    const duration = findAcademic(master.programmes, programmeId)?.semesters || 0;
    if (!personalValues.name || !personalValues.eligibilityNumber || (academic && ((!path && !legacyBranch) ||
        !Number.isInteger(academicValues.semester) || academicValues.semester < 1 || academicValues.semester > duration ||
        academicValues.academicYear !== Math.ceil(academicValues.semester / 2) || !years.includes(academicValues.batch)))) {
      setError('Check the academic mapping, semester and graduation year before saving.');
      return;
    }
    setBusy(true); setError('');
    try {
      const reference = doc(identity.db, 'students', user.uid);
      const next = { ...profile, ...personalValues, ...(academic ? academicValues : {}) } as Profile;
      if (editing === 'all') await setDoc(reference, { ...next, email: user.email, updatedAt: serverTimestamp() });
      else await updateDoc(reference, { ...(personal ? personalValues : academicValues), updatedAt: serverTimestamp() });
      if (identity.auth.currentUser?.uid === user.uid) onSaved(next);
    } catch {
      setError('The profile could not be saved. Check your connection and try again.');
    } finally { setBusy(false); }
  }

  return <form className="panel profile-info-card profile-inline-editor" onSubmit={save} onChange={onChange}>
    {personal && <fieldset disabled={busy}><legend>Personal details</legend><div className="profile-edit-grid">
      <label>Full name<input name="name" defaultValue={profile?.name} maxLength={100} autoComplete="name" required /></label>
      <label>Institutional email<input type="email" value={user.email || ''} readOnly /></label>
      <label>Contact number<input name="contactNumber" type="tel" autoComplete="tel" defaultValue={profile?.contactNumber} maxLength={24}
        aria-invalid={phoneError} aria-describedby={phoneError ? 'profile-phone-error' : undefined} required onChange={() => setPhoneError(false)} />
        {phoneError && <span className="profile-field-error" id="profile-phone-error">Enter 7 to 15 digits, with an optional country code.</span>}</label>
      <label>Eligibility number<input name="eligibilityNumber" defaultValue={profile?.eligibilityNumber} maxLength={40} required /></label>
    </div></fieldset>}
    {academic && <fieldset disabled={busy}><legend>Academic details</legend><div className="profile-edit-grid">
      <AcademicPathPicker existing={profile} verifiedBranch={verifiedBranch} />
      <label>Graduation year<select name="batch" defaultValue={profile && years.includes(profile.batch) ? profile.batch : ''} required>
        <option value="">Select graduation year</option>{years.map(batch => <option key={batch}>{batch}</option>)}</select></label>
    </div></fieldset>}
    {error && <Notice error>{error}</Notice>}
    <div className="profile-edit-actions"><button type="submit" className="primary" disabled={busy}>{busy ? 'Saving changes' : 'Save changes'}</button>
      <button type="button" className="secondary" disabled={busy} onClick={onCancel}>Cancel</button></div>
  </form>;
}

export function AccountGate({ identity, path, renderStudent }: {
  identity: Identity; path: string; renderStudent: (collegeId: string, profile: Pick<Profile, 'name' | 'campus' | 'batch'>) => ReactNode;
}) {
  const { master } = useAcademicMaster();
  const [session, setSession] = useState<{ user: User; verified: boolean } | null | undefined>(undefined);
  const [access, setAccess] = useState<Access>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [signOutError, setSignOutError] = useState(false);
  const authState = useRef<string | null | undefined>(undefined);
  const signedOut = useRef(false);
  const justSignedIn = useRef(false);
  const reconciled = useRef('');

  useEffect(() => onIdTokenChanged(identity.auth, (user) => {
    const next = user ? JSON.stringify([user.uid, user.email, user.emailVerified]) : null;
    if (next === authState.current) return;
    if (!user) { signedOut.current = true; justSignedIn.current = false; reconciled.current = ''; }
    else if (signedOut.current) { justSignedIn.current = true; signedOut.current = false; }
    authState.current = next;
    setAccess({ kind: 'loading' });
    setSession(user ? { user, verified: user.emailVerified } : null);
    setSignOutError(false);
  }), [identity]);

  const user = session?.user;
  const [ojtRevision, setOjtRevision] = useState(0);
  const [ojtGate, setOjtGate] = useState<{ key: string; blockedAt?: number | null; mode?: string; reminder?: boolean; error?: boolean }>();
  const studentCollege = access.kind === 'student' ? access.collegeId : undefined;
  const ojtKey = user && studentCollege ? user.uid + '/' + studentCollege : '';
  useEffect(() => {
    if (!ojtEnabled || !ojtKey || !user || !studentCollege) return;
    let current = true;
    const reference = doc(identity.db, 'colleges', studentCollege, 'ojtGates', user.uid);
    const refresh = () => { void getDoc(reference).then(async snapshot => {
      const blocked = snapshot.get('blockedAt');
      const token = ojtKey + '/' + String(blocked);
      if (current && typeof blocked === 'number' && blocked <= Date.now() &&
          !['granted', 'restricted'].includes(snapshot.get('jobMode')) && reconciled.current !== token) {
        reconciled.current = token;
        try {
          const result = await httpsCallable<object, { changed: boolean }>(getFunctions(identity.auth.app), 'ojtManagement')({ action: 'reconcileApproved' });
          if (current && result.data.changed) { refresh(); return; }
        } catch { /* Keep the recorded restriction if a repair cannot be confirmed. */ }
      }
      const reminders = snapshot.get('reminders') as Record<string, { opens: number }> | undefined;
      if (current) setOjtGate({ key: ojtKey, blockedAt: snapshot.get('blockedAt'), mode: snapshot.get('jobMode'),
        reminder: Object.values(reminders || {}).some(item => item.opens <= Date.now()) });
    }, () => { if (current) setOjtGate({ key: ojtKey, error: true }); }); };
    refresh();
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => { current = false; window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [identity, ojtKey, studentCollege, user, ojtRevision]);
  useEffect(() => {
    if (!justSignedIn.current || !user || !studentCollege || !ojtGate || ojtGate.key !== ojtKey || ojtGate.error) return;
    justSignedIn.current = false;
    const cleared = ojtGate.mode === 'granted' || (ojtGate.mode !== 'restricted' && (ojtGate.blockedAt == null || ojtGate.blockedAt > Date.now()));
    if (cleared && path === '/ojt') {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }, [user, studentCollege, ojtGate, ojtKey, path]);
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
  if (!session) return <PortalFrame standalone><Credentials identity={identity} sharedJob={path.startsWith('/j/')} assistant={path === '/assistant' || path === '/tnp/assistant'} /></PortalFrame>;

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
    const canResumes = import.meta.env.VITE_RESUME_BANK_ENABLED === 'true' && (admin || access.permissions.includes('resumes') || access.managedResume);
    const resumeBank = path === '/tnp/resume-bank' && canResumes;
    const canOjt = ojtEnabled && (admin || access.permissions.includes('ojt'));
    const adminOjt = path === '/tnp/ojt' && ojtEnabled && (canOjt || access.managedAccess);
    const overview = path === '/tnp/overview';
    const creating = path === '/tnp/jobs/new';
    const users = path === '/tnp/users' || path.startsWith('/tnp/users/');
    const reports = path === '/tnp/reports';
    const canAssistant = admin || canJobs || canReport || canResumes;
    const assistantRoute = path === '/assistant' || path === '/tnp/assistant';
    const staffAssistant = canAssistant && assistantRoute;
    const academicAdmin = admin && path === '/tnp/academic-master';
    const accessWorkspace = access.managedAccess && (path === '/tnp/users/access' || path === '/tnp/users' || (!admin && !canJobs && !canReport && !canStudents));
    const showJobs = canJobs && (path === '/tnp/jobs' || creating || (!users && !overview && !reports && !resumeBank && !adminOjt && !staffAssistant && !admin));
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
      ...(canAssistant ? [{ href: '/tnp/assistant', label: 'AI Assistant', active: staffAssistant, icon: '✦' }] : []),
      ...(canOjt ? [{ href: '/tnp/ojt', label: 'OJT Management', active: adminOjt, icon: '\u25a6' }] : []),
      ...(canResumes ? [{ href: '/tnp/resume-bank', label: 'Resume Bank', active: resumeBank, icon: '▤' }] : []),
      ...(admin ? [{ href: '/tnp/academic-master', label: 'Academic Master Data', active: academicAdmin, icon: '▦' }] : []),
      ...(management.length ? [{ href: '/tnp/users', label: 'User & Access Management', active: users || path === '/tnp' || !showJobs && !overview && !reports && !resumeBank && !adminOjt && !staffAssistant,
        icon: '▣', children: [{ href: '/tnp/users', label: 'Overview', active: path === '/tnp/users' || path === '/tnp' }, ...management] }] : []),
    ];
    content = (
      <section className="account workspace-content">
        {academicAdmin ? <AcademicAdmin identity={identity} /> : adminOjt ? <AdminOjt identity={identity} />
          : assistantRoute && !canAssistant ? <Notice>Your staff role needs Jobs, Reports, or Resume Bank access to open CampusConnect AI.</Notice>
          : staffAssistant ? <CampusAssistant key={session.user.uid} identity={identity} student={false} admin={admin} />
          : resumeBank || (canResumes && !canJobs && !canReport && !management.length) ?
          <ResumeBank identity={identity} collegeId={access.collegeId} uid={session.user.uid} />
          : accessWorkspace ? <AccessWorkspace identity={identity} />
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
    const ready = profileDetailsComplete(access.profile, master) && access.files.photo && access.files.resume;
    const careerEnabled = import.meta.env.VITE_RESUME_BANK_ENABLED === 'true';
    if (ready) {
      section = 'Student portal';
      navigation = [
        { href: '/overview', label: 'Home', icon: '⌂', active: path === '/overview' },
        { href: '/', label: 'Explore', icon: '⌕', active: path === '/' || path.startsWith('/j/') },
        { href: '/opportunities', label: 'Applied Jobs', icon: '▤', active: /^\/opportunities\/?$/.test(path) },
        { href: '/saved', label: 'Saved Jobs', icon: '☆', active: /^\/saved\/?$/.test(path) },
        { href: '/assistant', label: 'AI Assistant', icon: '✦', active: path === '/assistant' || path === '/tnp/assistant' },
        { href: '/account', label: 'Profile', icon: '♙', active: path === '/account' || (careerEnabled && path === '/career-profile') },
      ];
    }
    const openCareer = path === '/career-profile' && careerEnabled;
    const resumeRoute = path === '/my-resume' && careerEnabled;
    const currentGate = ojtGate?.key === ojtKey ? ojtGate : undefined;
    const manuallyRestricted = currentGate?.mode === 'restricted';
    const locked = ojtEnabled && (manuallyRestricted || (currentGate?.mode !== 'granted' &&
      typeof currentGate?.blockedAt === 'number' && currentGate.blockedAt <= Date.now()));
    const essential = path === '/account' || openCareer || resumeRoute;
    const ojtRoute = ojtEnabled && path === '/ojt';
    const gatePending = ojtEnabled && !currentGate;
    if (ojtEnabled) {
      const item = { href: '/ojt', label: 'My OJT', active: ojtRoute || locked && !essential, icon: '\u25a6' };
      if (locked || currentGate?.error || gatePending || !ready) {
        navigation = [item, { href: '/account', label: 'Profile', active: essential }];
        section = 'Student portal';
      } else navigation.push(item);
    }
    if (careerEnabled) navigation.push({ href: '/my-resume', label: 'My Resume', icon: '▤', active: resumeRoute });
    const refreshOjt = () => setOjtRevision(value => value + 1);
    const checkingOjtLogin = justSignedIn.current && ojtRoute && (gatePending ||
      (!locked && !currentGate?.error && currentGate));
    content = checkingOjtLogin ? <BrandLoading busy label="Opening Explore" />
      : resumeRoute ? <MyResume identity={identity} onUpload={() => setAccess(current => current.kind === 'student'
      ? { ...current, files: { ...current.files, resume: true } } : current)} />
      : manuallyRestricted && !essential && !ojtRoute
      ? <section className="panel detail"><h1>Job Portal access restricted</h1>
          <p>Review your OJT requirements or contact the Training and Placement Cell for help.</p>
          <a className="secondary" href="/ojt">Open My OJT</a></section>
      : ojtRoute || (locked && !essential)
      ? <StudentOjt identity={identity} locked={locked} onRefresh={refreshOjt} />
      : !essential && gatePending ? <BrandLoading busy label="Loading portal requirements" />
      : !essential && ojtEnabled && currentGate?.error
      ? <section className="panel detail"><h1>OJT access check unavailable</h1><p>Retry the check or contact the Training and Placement cell. You can still open your profile or My OJT.</p>
          <div className="account-actions"><button className="secondary" onClick={refreshOjt}>Retry</button><a href="/ojt">Open My OJT</a></div></section>
      : essential || !ready
      ? <>{!ready && (path === '/assistant' || path === '/tnp/assistant') && <Notice>Complete your profile, photo and resume to open CampusConnect AI.</Notice>}
          <ProfileForm key={session.user.uid} identity={identity} user={session.user}
          profile={access.profile} files={access.files} photo={access.photo} careerEnabled={careerEnabled} openCareer={openCareer}
          onResumeChange={(resume) => setAccess((current) => current.kind === 'student'
            ? { ...current, files: { ...current.files, resume } } : current)}
          onSave={(profile) => setAccess((current) => current.kind === 'student' ? { ...current, profile } : current)}
          onAttachmentChange={(kind, uploaded, file) => {
            const update = (available: boolean) => setAccess((current) => current.kind === 'student' && identity.auth.currentUser?.uid === session.user.uid
              ? { ...current, files: { ...current.files, [kind]: available }, photo: kind === 'photo' ? file : current.photo } : current);
            if (kind === 'resume' && !uploaded && careerEnabled) {
              void getDoc(doc(identity.db, 'students', session.user.uid, 'careerStatus', 'resume'))
                .then(status => update(status.exists()), () => update(false));
            } else update(uploaded);
          }} /></>
      : path === '/assistant' || path === '/tnp/assistant' ? <CampusAssistant key={session.user.uid} identity={identity} student admin={false} />
      : path === '/tnp' || path.startsWith('/tnp/')
        ? <section className="panel detail"><h1>Staff access required</h1><p><a href="/">Return to Explore</a></p></section>
        : renderStudent(access.collegeId, access.profile!);
    if (ojtEnabled && currentGate?.reminder && !ojtRoute && !locked) {
      content = <><Notice action={<a className="secondary" href="/ojt">Open My OJT</a>}>You have an OJT submission reminder.</Notice>{content}</>;
    }
    if (currentGate?.mode === 'granted' && !ojtRoute) {
      content = <><Notice>Your Job Portal access has been granted by the Training &amp; Placement Cell. You can now explore and apply for eligible job opportunities.</Notice>{content}</>;
    }
    if (manuallyRestricted && (ojtRoute || essential)) {
      content = <><Notice action={!ojtRoute && <a className="secondary" href="/ojt">Open My OJT</a>}>
        Your Job Portal access has been restricted. Please review your OJT requirements or contact the Training &amp; Placement Cell.
      </Notice>{content}</>;
    }
  }

  return (
    <PortalFrame navigation={navigation} section={section} loading={session.verified && access.kind === 'loading'}
      email={session.user.email}
      name={(access.kind === 'student' ? access.profile?.name : access.kind === 'staff' ? access.name : undefined) || session.user.displayName}
      role={access.kind === 'student' ? 'Student' : access.kind === 'staff'
        ? { admin: 'TNP administrator', coordinator: 'Department coordinator', staff: 'TNP staff' }[access.role] : 'CampusConnect account'}
      photo={access.kind === 'student' ? access.photo : undefined}
      profileHref={access.kind === 'student' ? '/account' : undefined} onSignOut={() => {
      setSignOutError(false);
      void signOut(identity.auth).catch(() => setSignOutError(true));
    }}>
      {signOutError && <Notice error>Sign-out failed. Try again.</Notice>}
      <Suspense fallback={<BrandLoading busy label="Loading workspace" />}>{content}</Suspense>
    </PortalFrame>
  );
}

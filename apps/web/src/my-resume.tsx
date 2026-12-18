import { useEffect, useState, type FormEvent } from 'react';
import type { Identity } from './firebase';
import { careerCall, encodePdf } from './resume-client';
import { ResumeReview, type Publication } from './resume-review';
import { ResumeTemplates } from './resume-templates';
import { BrandLoading, EmptyState, Notice } from './ui';
import type { CareerStudent } from './career-bank';
import './ojt.css';

export function MyResume({ identity, onUpload }: { identity: Identity; onUpload: () => void }) {
  const [row, setRow] = useState<CareerStudent>();
  const [marks, setMarks] = useState<{ status: string; history: Publication[] }>();
  const [tab, setTab] = useState('My Resume');
  const [version, setVersion] = useState(() => new URLSearchParams(location.search).get('version') || '');
  const [reviewId, setReviewId] = useState(() => new URLSearchParams(location.search).get('review') || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  async function load() {
    const profile = await careerCall<CareerStudent>(identity, 'self');
    setRow(profile);
    setMarks(profile.primary ? await careerCall(identity, 'reviewRead', { version: profile.primary.id }) : undefined);
  }
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Resume request failed.'); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    void run(load);
    const sync = () => { const params = new URLSearchParams(location.search); setVersion(params.get('version') || ''); setReviewId(params.get('review') || ''); };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [identity]);
  function open(next: string, review = '') {
    const url = new URL(location.href);
    if (next) url.searchParams.set('version', next); else url.searchParams.delete('version');
    if (review) url.searchParams.set('review', review); else url.searchParams.delete('review');
    if (url.href !== location.href) history.pushState({}, '', url);
    setVersion(next); setReviewId(review);
  }
  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    void run(async () => {
      const file = await encodePdf(values.get('resume'));
      await careerCall(identity, 'upload', { title: 'Resume', ...file, makePrimary: true, shareForReview: true, revisionRemarks: values.get('remarks') });
      onUpload(); form.reset(); setNotice('Resume uploaded and shared with authorized TNP reviewers.'); await load();
    });
  }
  const current = row?.primary?.id || (row?.legacy ? 'legacy' : '');
  const latest = marks?.history[0];
  const prior = row?.career.latestReview;
  const status = marks?.status === 'Pending Review' && prior && prior.version !== current ? 'Resubmitted' : marks?.status;
  if (version && row) return <ResumeReview key={version} identity={identity} student={row.id} version={version}
    title={String(row.base.name || 'My Resume')} requested={reviewId} own close={() => open('')} />;
  return <section className="resume-workspace">
    <header className="resume-workspace-header"><div><h1>My Resume</h1><p>Manage resume versions and feedback from the Training &amp; Placement Cell.</p></div></header>
    <nav className="ojt-tabs" aria-label="My Resume sections">{['My Resume', 'Feedback & Corrections', 'Resume Versions', 'Official Resume Templates'].map(item =>
      <button key={item} aria-current={tab === item ? 'page' : undefined} onClick={() => setTab(item)}>{item}</button>)}</nav>
    {busy && <BrandLoading busy compact label="Working with your resume" />}
    {error && <Notice error>{error}</Notice>}{notice && <Notice>{notice}</Notice>}
    {tab === 'My Resume' && row && <section className="panel resume-feedback"><h2>Current resume</h2>
      <p>{status || (current ? 'Pending Review' : 'Not Uploaded')}</p>
      {!row.career.consent && current && <Notice action={<a className="secondary" href="/career-profile">Open Career Profile</a>}>
        This earlier upload is private. Share it in Career Profile or upload a new version for TNP review.
      </Notice>}
      {current && <button className="secondary" onClick={() => open(current)}>Open current resume</button>}
      {latest && <Notice action={<button className="secondary" onClick={() => open(current, latest.id)}>View feedback</button>}>
        {latest.outcome === 'Revision Required' ? 'Your resume requires corrections. Review the marked sections before uploading a revised version.'
          : latest.outcome === 'Approved' ? 'Your resume has been approved by the Training & Placement Cell.'
            : 'Your resume has been reviewed by the Training & Placement Cell.'}</Notice>}
      <form className="resume-feedback" onSubmit={upload}>
        <label>{current ? 'Upload revised resume' : 'Upload resume'}<input name="resume" type="file" accept=".pdf,application/pdf" required /></label>
        <label>Revision remarks (optional)<textarea rows={2} name="remarks" maxLength={900} /></label>
        <p className="metadata">Uploading shares your resume and Career Profile with authorized TNP reviewers. You can change sharing in Career Profile.</p>
        <button className="primary" disabled={busy}>Upload and share with TNP</button>
      </form>
    </section>}
    {tab === 'Feedback & Corrections' && (marks?.history.length ? <section className="panel resume-feedback"><h2>Published feedback for your current version</h2>
      {marks.history.map(item => <article key={item.id}>
        <h3>{item.outcome} · {new Date(item.date).toLocaleDateString('en-IN')}</h3>
        <p>{item.reviewerName} · {item.annotations.length} annotations{item.deadline && ` · Due ${item.deadline}`}</p>
        <p>{item.feedback.summary}</p><button className="secondary" onClick={() => open(current, item.id)}>Open feedback</button>
      </article>)}</section> : <EmptyState title="No published feedback for the current version. Open Resume Versions for earlier reviews." />)}
    {tab === 'Resume Versions' && <section className="panel resume-feedback"><h2>Resume versions</h2>
      {!row?.versions.length && !row?.legacy && <EmptyState title="No resume versions uploaded." />}
      {row?.versions.map(item => <div className="resume-controls" key={item.id}>
        <strong>Version {item.version} · {item.title}</strong>{item.id === current && <span>Current</span>}
        <button className="secondary" onClick={() => open(item.id)}>View version and feedback</button>
      </div>)}
      {row?.legacy && <button className="secondary" onClick={() => open('legacy')}>Open original attachment</button>}
    </section>}
    {tab === 'Official Resume Templates' && <ResumeTemplates identity={identity} student />}
  </section>;
}

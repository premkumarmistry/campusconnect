import { useEffect, useState, type FormEvent } from 'react';
import { FirebaseError } from 'firebase/app';
import {
  collection, doc, getDoc, getDocs, limit, orderBy, query, serverTimestamp, startAfter, Timestamp, updateDoc, where, writeBatch,
  type QueryDocumentSnapshot, type WriteBatch,
} from 'firebase/firestore/lite';
import type { Identity } from './firebase';
import { JobInterest } from './job-interest';
import { createJobShareCode } from './job-share';
import { readLocalPdf } from './pdf-text';
import { applicationUrl, extractJobFields, jobTypes, limits, reviewAdvertisement } from './job-import';
import { activeAcademic, campusId, campusLabel, useAcademicMaster, type AcademicMaster } from './academic-master';
import { formatDeadline } from './jobs';
import { JobDetail } from './opportunities';
import { BrandLoading, EmptyState, Notice, PageHeader } from './ui';

const pageSize = 30;

type DraftFields = {
  company: string;
  title: string;
  jobType: string;
  location: string;
  deadline: string;
  destinationUrl: string;
  sourceText: string;
  summary: string;
  eligibleCampus: string;
  eligibleCampuses: string[];
  eligibleYear: string;
};
type Draft = DraftFields & { id: string; version: number };
type PublishedJob = Pick<Draft, 'company' | 'title' | 'jobType' | 'location' | 'deadline' | 'summary' | 'version'>
  & Partial<Pick<Draft, 'eligibleCampus' | 'eligibleCampuses' | 'eligibleYear'>>
  & { applicationEnabled?: boolean; closedAt?: Timestamp };
const emptyDraft: DraftFields = {
  company: '', title: '', jobType: '', location: '', deadline: '', destinationUrl: '', sourceText: '', summary: '',
  eligibleCampus: '', eligibleCampuses: [], eligibleYear: '',
};
const cities = ['Ahmedabad', 'Bengaluru', 'Bhopal', 'Bhubaneswar', 'Chandigarh', 'Chennai', 'Coimbatore',
  'Delhi', 'Faridabad', 'Ghaziabad', 'Goa', 'Gurugram', 'Hyderabad', 'Indore', 'Jaipur', 'Kalyan',
  'Kanpur', 'Kharghar', 'Kochi', 'Kolkata', 'Lucknow', 'Ludhiana', 'Mumbai', 'Mysuru', 'Nagpur',
  'Nashik', 'Navi Mumbai', 'Noida', 'Patna', 'Pune', 'Raipur', 'Rajkot', 'Ranchi', 'Remote',
  'Surat', 'Thane', 'Thiruvananthapuram', 'Vadodara', 'Varanasi', 'Vijayawada', 'Visakhapatnam'];

function publicationIssue(fields: DraftFields) {
  if (!fields.company.trim() || !fields.title.trim()) return 'Enter a company and job title before publishing.';
  if ([fields.company, fields.title, fields.location, fields.summary ?? ''].some((value) => /:\/\/|www\./i.test(value))) {
    return 'Remove links from student-facing fields. Keep the employer link in the private URL field.';
  }
  if (fields.deadline) {
    const date = new Date(`${fields.deadline}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== fields.deadline) {
      return 'Enter a valid application deadline.';
    }
  }
}

function writePublication(batch: WriteBatch, identity: Identity, collegeId: string, draft: Draft) {
  const { company, title, jobType, location, deadline, version } = draft;
  const published = { company, title, jobType, location, deadline, version, summary: draft.summary ?? '', applicationEnabled: true,
    eligibleCampus: draft.eligibleCampus ?? '', eligibleCampuses: draft.eligibleCampuses ?? [], eligibleYear: draft.eligibleYear ?? '' };
  // Midnight after the deadline in India is 18:30 UTC on the deadline date.
  const closesAt = deadline ? Timestamp.fromDate(new Date(`${deadline}T18:30:00Z`)) : null;
  batch.set(doc(identity.db, 'colleges', collegeId, 'publishedJobs', draft.id), {
    ...published, publishedAt: serverTimestamp(),
  });
  batch.set(doc(identity.db, 'colleges', collegeId, 'jobDestinations', draft.id), {
    url: draft.destinationUrl, version, closesAt, updatedAt: serverTimestamp(),
  });
  return published;
}

function publicationNotice(deadline: string) {
  return deadline && Date.parse(`${deadline}T18:30:00Z`) <= Date.now()
    ? 'Job published. Its application deadline has already passed.'
    : 'Job published and accepting student interest. Its link is ready to share.';
}

function whatsAppMessage(job: PublishedJob, shareUrl: string, master: AcademicMaster) {
  const deadline = job.deadline ? `${formatDeadline(`${job.deadline}T18:29:59Z`)} (India time)` : 'Not specified';
  return [
    '*CampusConnect job opportunity*',
    '',
    `*Job title:* ${job.title}`,
    `*Company:* ${job.company}`,
    `*Job type:* ${job.jobType || 'Not specified'}`,
    `*Location:* ${job.location || 'Not specified'}`,
    `*Application deadline:* ${deadline}`,
    ...(job.eligibleCampuses?.length ? [`*Eligible campuses:* ${job.eligibleCampuses.map(campus => campusLabel(campus, master)).join(', ')}`]
      : job.eligibleCampus ? [`*Eligible campus:* ${campusLabel(job.eligibleCampus, master)}`] : []),
    ...(job.eligibleYear ? [`*Eligible graduation year:* ${job.eligibleYear}`] : []),
    ...(job.summary ? ['', '*About the role*', job.summary] : []),
    '',
    '*View job and record interest*',
    shareUrl,
  ].join('\n');
}

type DraftMatch = { id: string; title: string; company: string };

function DraftEditor({ draft, findMatches, onSave, onCancel }: {
  draft: Draft | null;
  findMatches: (fields: DraftFields, draftId?: string) => Promise<DraftMatch[]>;
  onSave: (fields: DraftFields, draft: Draft | null, publish: boolean) => Promise<void>;
  onCancel: () => void;
}) {
  const { master } = useAcademicMaster();
  const [fields, setFields] = useState<DraftFields>(() => ({
    ...emptyDraft, ...draft, eligibleCampus: '',
    eligibleCampuses: draft?.eligibleCampuses?.length ? draft.eligibleCampuses : draft?.eligibleCampus ? [draft.eligibleCampus] : [],
  }));
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const [readingPdf, setReadingPdf] = useState(false);
  const [sourceReview, setSourceReview] = useState<ReturnType<typeof reviewAdvertisement>>();
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [duplicate, setDuplicate] = useState<{ matches: DraftMatch[]; fields: DraftFields; publish: boolean }>();
  const selectedCampuses = fields.eligibleCampuses.map(value => campusId(value, master) || value);
  const activeCampuses = activeAcademic(master.campuses);

  const year = Number(new Intl.DateTimeFormat('en-IN', { year: 'numeric', timeZone: 'Asia/Kolkata' }).format());
  const years = [...new Set([...Array.from({ length: 9 }, (_, index) => String(year - 4 + index)),
    ...(fields.eligibleYear ? [fields.eligibleYear] : [])])].sort();

  function change<K extends keyof DraftFields>(field: K, value: DraftFields[K]) {
    setDuplicate(undefined);
    if (field === 'sourceText') setSourceReview(undefined);
    setFields((current) => ({ ...current, [field]: value }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const publish = submitter instanceof HTMLButtonElement && submitter.value === 'publish';
    const destinationUrl = applicationUrl(fields.destinationUrl.trim());
    if (!destinationUrl || !fields.sourceText.trim()) {
      setFeedback({ text: 'Enter a valid HTTPS employer URL and paste the job advertisement.', error: true });
      return;
    }
    const next = {
        company: fields.company.trim(), title: fields.title.trim(), jobType: fields.jobType,
        location: fields.location.trim(), deadline: fields.deadline, destinationUrl,
        sourceText: fields.sourceText.trim(), summary: fields.summary.trim(),
        eligibleCampus: '', eligibleCampuses: [...new Set(selectedCampuses)], eligibleYear: fields.eligibleYear,
    };
    const issue = publish ? publicationIssue(next) : undefined;
    if (issue) {
      setFeedback({ text: issue, error: true });
      return;
    }
    await persist(next, publish, true);
  }

  async function persist(next: DraftFields, publish: boolean, checkDuplicate: boolean) {
    setSaving(true);
    setFeedback(undefined);
    try {
      if (checkDuplicate && (!draft || next.destinationUrl !== draft.destinationUrl || next.company !== draft.company || next.title !== draft.title || next.deadline !== draft.deadline)) {
        const matches = await findMatches(next, draft?.id);
        if (matches.length > 0) {
          setDuplicate({ matches, fields: next, publish });
          return;
        }
      }
      await onSave(next, draft, publish);
    } catch (error) {
      const denied = error instanceof FirebaseError && error.code === 'permission-denied';
      setFeedback({ text: denied
        ? 'This change was rejected. Refresh the drafts to check for newer edits and confirm you have publishing access.'
        : publish ? 'Could not save and publish. Check your connection and try again.'
          : 'Could not save the draft. Check your connection and try again.', error: true });
    } finally {
      setSaving(false);
    }
  }

  async function loadAdvertisement(file: File) {
    if (fields.sourceText.trim() && !window.confirm('Replace the advertisement text with text from this PDF?')) return;
    setReadingPdf(true);
    try {
      const { text } = await readLocalPdf(file);
      if (text.length > limits.sourceText) {
        setFeedback({ text: 'The PDF exceeds the draft source text limit. Paste the relevant excerpt.', error: true });
        return;
      }
      change('sourceText', text);
      setSourceReview(reviewAdvertisement(text));
      setFeedback({ text: 'PDF text is ready to review.' });
    } catch (error) {
      setFeedback({ text: error instanceof Error ? error.message : 'The PDF could not be read.', error: true });
    } finally { setReadingPdf(false); }
  }

  function fillFields() {
    setDuplicate(undefined);
    setSourceReview(reviewAdvertisement(fields.sourceText));
    const extracted = extractJobFields(fields.sourceText);
    const additions = Object.entries(extracted).filter(([key, value]) => value && !fields[key as keyof typeof extracted].trim());
    setFields((current) => ({ ...current, ...Object.fromEntries(additions) }));
    setFeedback({ text: additions.length
      ? `Filled ${additions.length} ${additions.length === 1 ? 'field' : 'fields'}. Review them before saving.`
      : 'No empty fields matched labels in the advertisement.' });
  }

  return (
    <form className="job-editor" onSubmit={save}>
      <fieldset disabled={saving}>
        <section className="job-editor-section">
        <h2>Job source</h2>
        <label>Employer application URL
          <input type="url" value={fields.destinationUrl} maxLength={limits.destinationUrl} required
            onChange={(event) => change('destinationUrl', event.target.value)} />
        </label>
        <label>Read a text-based PDF advertisement
          <input type="file" accept=".pdf,application/pdf" disabled={readingPdf} onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void loadAdvertisement(file);
          }} />
        </label>
        <div className={sourceReview ? 'job-extraction-grid' : undefined}>
        <label>Job advertisement
          <textarea value={fields.sourceText} maxLength={limits.sourceText} rows={7} required
            onChange={(event) => change('sourceText', event.target.value)} />
        </label>
        {sourceReview && <details open>
          <summary>Advertisement extraction review</summary>
          <p>Check conflicting or missing values against the original. Paste verified extra requirements into the editable student-facing summary.</p>
          <div className="job-extraction-table"><table>
            <thead><tr><th>Field</th><th>Source text</th><th>Review</th></tr></thead>
            <tbody>{sourceReview.map(entry => <tr key={entry.field}>
              <td>{({ company: 'Company', title: 'Job title', location: 'Location', jobType: 'Employment type',
                deadline: 'Application deadline', destinationUrl: 'Application URL' } as Record<string, string>)[entry.field] || entry.field}</td>
              <td>{entry.values.join(' / ') || '?'}</td><td>{entry.status}</td>
            </tr>)}</tbody>
          </table></div>
        </details>}
        </div>
        <p className="metadata">Paste a WhatsApp post with labels such as Company, Role, Apply link, or Last date. Numeric dates use day-month-year.</p>
        <button type="button" className="text-button" disabled={!fields.sourceText.trim()} onClick={fillFields}>
          Review and fill from advertisement
        </button>
        </section>
        <section className="job-editor-section">
        <h2>Student-facing details</h2>
        <div className="draft-fields">
          <label>Company<input value={fields.company} maxLength={limits.company}
            onChange={(event) => change('company', event.target.value)} /></label>
          <label>Job title<input value={fields.title} maxLength={limits.title}
            onChange={(event) => change('title', event.target.value)} /></label>
          <label>Job type<select value={fields.jobType} onChange={(event) => change('jobType', event.target.value)}>
            <option value="">Unspecified</option>
            {jobTypes.map((type) => <option key={type}>{type}</option>)}
          </select></label>
          <label>Location<input list="job-city-options" placeholder="Search or enter a city" value={fields.location}
            maxLength={limits.location} onChange={(event) => change('location', event.target.value)} />
            <datalist id="job-city-options">{cities.map(city => <option key={city} value={city} />)}</datalist>
          </label>
          <label>Application deadline<input type="date" value={fields.deadline}
            onChange={(event) => change('deadline', event.target.value)} /></label>
        </div>
        <label>Student-facing summary
          <textarea value={fields.summary} maxLength={4000} rows={4}
            onChange={(event) => change('summary', event.target.value)} />
        </label>
        </section>
        <section className="job-editor-section" aria-labelledby="job-eligibility-form">
          <h2 id="job-eligibility-form">Eligibility</h2>
          <div className="job-campus-options" role="group" aria-label="Eligible campuses">
            <button className="secondary" type="button" aria-pressed={!fields.eligibleCampuses.length}
              onClick={() => change('eligibleCampuses', [])}>All campuses</button>
            {activeCampuses.map(campus => <label key={campus.id}><input type="checkbox" checked={selectedCampuses.includes(campus.id)}
              onChange={event => change('eligibleCampuses', event.target.checked
                ? [...selectedCampuses, campus.id] : selectedCampuses.filter(value => value !== campus.id))} /> {campus.label}</label>)}
            {selectedCampuses.filter(id => !activeCampuses.some(campus => campus.id === id)).map(id =>
              <button className="secondary" key={id} type="button" onClick={() => change('eligibleCampuses', selectedCampuses.filter(value => value !== id))}>
                Remove historical selection · {campusLabel(id, master)}
              </button>)}
          </div>
          <label>Eligible graduation year<select value={fields.eligibleYear}
            onChange={event => change('eligibleYear', event.target.value)}>
            <option value="">All graduation years</option>
            {years.map(value => <option key={value}>{value}</option>)}
          </select></label>
        </section>
        <div className="account-actions">
          <button className="secondary" type="button" aria-expanded={preview} aria-controls="job-student-preview"
            onClick={() => setPreview(!preview)}>{preview ? 'Hide preview' : 'Preview job'}</button>
          <button className="primary" type="submit" value="publish">Save &amp; publish</button>
          <button className="secondary" type="submit" value="draft">Save draft</button>
          <button className="text-button" type="button" onClick={onCancel}>Cancel</button>
        </div>
        {preview && <section id="job-student-preview" className="job-editor-preview" aria-label="Student job preview">
          <h2>Student preview</h2>
          <JobDetail job={{ token: '', company: fields.company || 'Company name', title: fields.title || 'Job title',
            type: fields.jobType, location: fields.location, branches: [], description: fields.summary,
            eligibleCampuses: fields.eligibleCampuses, batch: Number(fields.eligibleYear) || undefined,
            deadlineAt: fields.deadline ? `${fields.deadline}T23:59:59.999+05:30` : undefined, publishedAt: '' }} />
        </section>}
        {duplicate && <section className="duplicate-warning" aria-labelledby="duplicate-heading">
          <h3 id="duplicate-heading" role="status">Possible duplicate opportunity</h3>
          <p>Review the matching jobs before continuing. Employers sometimes share one form across multiple roles.</p>
          <ul>{duplicate.matches.map(({ id, title, company }) =>
            <li key={id}>{title || 'Untitled job'}{company && ` · ${company}`}</li>)}</ul>
          <div className="account-actions">
            <button className="secondary" type="button" onClick={() => {
              void persist(duplicate.fields, duplicate.publish, false);
            }}>{duplicate.publish ? 'Publish anyway' : 'Save draft anyway'}</button>
            <button className="text-button" type="button" onClick={() => setDuplicate(undefined)}>Keep editing</button>
          </div>
        </section>}
      </fieldset>
      {feedback && <Notice error={feedback.error}>{feedback.text}</Notice>}
    </form>
  );
}

function PublicationPanel({ identity, collegeId, draft, onBack }: {
  identity: Identity; collegeId: string; draft: Draft; onBack: () => void;
}) {
  const { master } = useAcademicMaster();
  const [published, setPublished] = useState<PublishedJob>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
  const [manualCopy, setManualCopy] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const [shareCode, setShareCode] = useState('');
  const [shareFailed, setShareFailed] = useState(false);
  const [shareAttempt, setShareAttempt] = useState(0);
  const origin = import.meta.env.VITE_PUBLIC_ORIGIN?.trim() || window.location.origin;
  const shareUrl = shareCode ? new URL(`/j/${shareCode}`, origin).href : '';
  const isPublished = Boolean(published);
  const summary = draft.summary ?? '';
  const issue = publicationIssue(draft);
  const upToDate = Boolean(published && published.version >= draft.version && published.applicationEnabled);

  useEffect(() => {
    let current = true;
    const reference = doc(identity.db, 'colleges', collegeId, 'publishedJobs', draft.id);
    void getDoc(reference).then((snapshot) => {
      if (current && snapshot.exists()) setPublished(snapshot.data() as typeof published);
    }).catch(() => {
      if (current) setFeedback({ text: 'Could not check whether this job is published.', error: true });
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [identity, collegeId, draft.id]);

  useEffect(() => {
    if (!isPublished) return;
    let current = true;
    setShareFailed(false);
    setShareCode('');
    void createJobShareCode(identity, collegeId, draft.id).then(code => {
      if (current) setShareCode(code);
    }).catch(() => {
      if (current) setShareFailed(true);
    });
    return () => { current = false; };
  }, [identity, collegeId, draft.id, isPublished, shareAttempt]);

  async function publish() {
    setBusy(true);
    setFeedback(undefined);
    try {
      const batch = writeBatch(identity.db);
      const next = writePublication(batch, identity, collegeId, draft);
      await batch.commit();
      setPublished(next);
      setFeedback({ text: publicationNotice(draft.deadline) });
    } catch {
      setFeedback({ text: 'The job could not be published. Reopen the draft to check for newer edits and try again.', error: true });
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string) {
    setManualCopy('');
    try {
      await navigator.clipboard.writeText(value);
      setFeedback({ text: 'Copied to clipboard.' });
    } catch {
      setManualCopy(value);
      setFeedback({ text: 'Clipboard access is unavailable. Select and copy the text below.', error: true });
    }
  }

  async function closeApplications() {
    if (!published || published.closedAt) return;
    setBusy(true);
    setFeedback(undefined);
    const reference = doc(identity.db, 'colleges', collegeId, 'publishedJobs', draft.id);
    try {
      await updateDoc(reference, { closedAt: serverTimestamp() });
      setPublished({ ...published, closedAt: Timestamp.now() });
      setConfirmClose(false);
      setFeedback({ text: 'Applications are closed. Student interest is still available in the report.' });
    } catch {
      setFeedback({ text: 'Could not close applications. Reopen the job and try again.', error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="publication" aria-label="Publish and share job">
      <h3>{draft.title || 'Untitled job'}</h3>
      {draft.company && <p>{draft.company}</p>}
      {summary && <p className="job-summary">{summary}</p>}
      {issue && <p>{issue}</p>}
      {published && published.version !== draft.version && <p>The current link still shows the previously published version.</p>}
      <div className="account-actions">
        {!published?.closedAt && <button className="primary" type="button" disabled={loading || busy || Boolean(issue) || upToDate}
          onClick={() => void publish()}>{published ? 'Publish new changes' : 'Publish job'}</button>}
        {published && shareUrl && (
          <details className="copy-options">
            <summary className="primary">Copy link</summary>
            <div className="copy-options-list">
              <button className="text-button" type="button" onClick={() => void copy(shareUrl)}>Link only</button>
              <button className="text-button" type="button" onClick={() => void copy(whatsAppMessage(published, shareUrl, master))}>
                With WhatsApp message
              </button>
            </div>
          </details>
        )}
        <button className="text-button" type="button" disabled={busy} onClick={onBack}>Back to drafts</button>
        {published && !published.closedAt && !confirmClose &&
          <button className="secondary" type="button" disabled={busy} onClick={() => setConfirmClose(true)}>
            Close applications
          </button>}
      </div>
      {confirmClose && <div className="publication">
        <p>Close applications for this job? Students can still view the posting. This action is permanent.</p>
        <div className="account-actions">
          <button className="primary" type="button" disabled={busy} onClick={() => void closeApplications()}>Confirm closure</button>
          <button className="text-button" type="button" disabled={busy} onClick={() => setConfirmClose(false)}>Cancel</button>
        </div>
      </div>}
      {published?.closedAt && <p>Applications closed</p>}
      {published && (
        <>
          {shareUrl ? <label>Student job link<input readOnly value={shareUrl} onFocus={(event) => event.target.select()} /></label>
            : shareFailed ? <p role="alert">Could not prepare the short link. <button type="button" className="text-button"
              onClick={() => setShareAttempt(value => value + 1)}>Try again</button></p>
              : <p role="status">Preparing short link…</p>}
          {!published.closedAt && upToDate && published.version === draft.version && <p>Edit and save the draft to publish new changes.</p>}
          {shareUrl && new URL(shareUrl).hostname.match(/^(localhost|127\.0\.0\.1)$/) && (
            <p>Use the hosted CampusConnect site to share links with students on other devices.</p>
          )}
        </>
      )}
      {manualCopy && <label>Text to copy<textarea rows={7} value={manualCopy} readOnly onFocus={(event) => event.target.select()} /></label>}
      {feedback && <Notice error={feedback.error}>{feedback.text}</Notice>}
    </section>
  );
}

export function JobDrafts({ identity, collegeId, uid, canViewInterest, startWithDraft = false }: {
  identity: Identity; collegeId: string; uid: string; canViewInterest: boolean; startWithDraft?: boolean;
}) {
  const [rows, setRows] = useState<QueryDocumentSnapshot[]>([]);
  const [selection, setSelection] = useState<Draft | null | undefined>(startWithDraft ? null : undefined);
  const [sharing, setSharing] = useState<Draft>();
  const [interestJob, setInterestJob] = useState<Draft>();
  const [editorKey, setEditorKey] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [filter, setFilter] = useState('');
  const listMode = !interestJob && !sharing && selection === undefined;
  const term = filter.toLowerCase().trim();
  const visibleRows = rows.filter((item) => [item.get('title'), item.get('company')]
    .some((value) => typeof value === 'string' && value.toLowerCase().includes(term)));

  useEffect(() => {
    let current = true;
    setBusy(true);
    setError('');
    const drafts = collection(identity.db, 'colleges', collegeId, 'jobDrafts');
    void getDocs(query(drafts, orderBy('updatedAt', 'desc'), limit(pageSize))).then(({ docs }) => {
      if (!current) return;
      setRows(docs);
      setHasMore(docs.length === pageSize);
    }).catch(() => {
      if (current) setError('Job drafts could not be loaded.');
    }).finally(() => {
      if (current) setBusy(false);
    });
    return () => { current = false; };
  }, [identity, collegeId, refresh]);

  async function loadMore() {
    const cursor = rows.at(-1);
    if (!cursor) return;
    setBusy(true);
    setError('');
    try {
      const drafts = collection(identity.db, 'colleges', collegeId, 'jobDrafts');
      const { docs } = await getDocs(query(drafts, orderBy('updatedAt', 'desc'), startAfter(cursor), limit(pageSize)));
      setRows((previous) => [...previous, ...docs.filter((item) => !previous.some((row) => row.id === item.id))]);
      setHasMore(docs.length === pageSize);
    } catch {
      setError('More job drafts could not be loaded.');
    } finally {
      setBusy(false);
    }
  }

  async function save(fields: DraftFields, draft: Draft | null, publish: boolean) {
    const drafts = collection(identity.db, 'colleges', collegeId, 'jobDrafts');
    const reference = draft ? doc(drafts, draft.id) : doc(drafts);
    const version = draft ? draft.version + 1 : 1;
    const next = { ...fields, id: reference.id, version };
    const batch = writeBatch(identity.db);
    if (draft) {
      batch.update(reference, { ...fields, version, updatedAt: serverTimestamp() });
    } else {
      batch.set(reference, { ...fields, createdBy: uid, version, updatedAt: serverTimestamp() });
    }
    if (publish) writePublication(batch, identity, collegeId, next);
    await batch.commit();
    setNotice(publish ? publicationNotice(fields.deadline) : 'Job draft saved.');
    setFilter('');
    setSelection(undefined);
    setSharing(next);
    setRefresh((value) => value + 1);
  }

  async function findMatches(fields: DraftFields, draftId?: string): Promise<DraftMatch[]> {
    const drafts = collection(identity.db, 'colleges', collegeId, 'jobDrafts');
    const norm = (value: unknown) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    const company = norm(fields.company);
    const title = norm(fields.title);
    const [exact, recent] = await Promise.all([
      getDocs(query(drafts, where('destinationUrl', '==', fields.destinationUrl), limit(5))),
      company && title ? getDocs(query(drafts, orderBy('updatedAt', 'desc'), limit(pageSize))) : Promise.resolve(undefined),
    ]);
    const related = recent?.docs.filter(item => norm(item.get('company')) === company && norm(item.get('title')) === title &&
      (!fields.deadline || !item.get('deadline') || fields.deadline === item.get('deadline'))) || [];
    const combined = new Map([...exact.docs, ...related].map(item => [item.id, item]));
    if (draftId) combined.delete(draftId);
    return [...combined.values()].slice(0, 4).map(item => ({ id: item.id, title: item.get('title'), company: item.get('company') }));
  }

  function open(draft: Draft | null) {
    setNotice('');
    setSelection(draft);
    setEditorKey((value) => value + 1);
  }

  return (
    <section>
      <PageHeader
        title={interestJob ? 'Student interest' : sharing ? 'Publish and share'
          : selection === null ? 'New job draft' : selection ? 'Edit job draft' : 'Job drafts'}
        description={listMode ? 'Create, publish, and share opportunities with students.' : undefined}
        action={listMode ? <button className="primary" type="button" onClick={() => open(null)}>New draft</button> : undefined}
      />
      {notice && <Notice>{notice}</Notice>}
      <div className="panel section-body">
      {interestJob && canViewInterest
        ? <JobInterest key={interestJob.id} identity={identity} collegeId={collegeId} jobId={interestJob.id}
            title={interestJob.title || 'Untitled job'} onBack={() => setInterestJob(undefined)} />
        : sharing
        ? <PublicationPanel key={sharing.id} identity={identity} collegeId={collegeId} draft={sharing}
            onBack={() => setSharing(undefined)} />
        : selection !== undefined
        ? <DraftEditor key={editorKey} draft={selection} findMatches={findMatches} onSave={save}
            onCancel={() => setSelection(undefined)} />
        : (
          <>
            <div className="list-toolbar">
              <label>Find a draft<input type="search" placeholder="Job title or company" value={filter}
                onChange={(event) => setFilter(event.target.value)} /></label>
              <button className="secondary" type="button" disabled={busy}
                onClick={() => setRefresh((value) => value + 1)}>Refresh drafts</button>
            </div>
            {error && <Notice error>{error}</Notice>}
            <BrandLoading busy={busy} label="Loading drafts" />
            {!error && !busy && visibleRows.length === 0 &&
              <EmptyState title={rows.length ? 'No loaded drafts match your search.' : 'No job drafts yet.'} />}
            {visibleRows.length > 0 && <div className="records-scroll"><table className="records-table">
              <thead><tr><th scope="col">Opportunity</th><th scope="col">Job type</th><th scope="col">Deadline</th><th scope="col">Actions</th></tr></thead>
              <tbody>
              {visibleRows.map((item) => {
                const draft = { ...item.data(), id: item.id } as Draft;
                return <tr key={draft.id}>
                  <td className="draft-identity">
                    <strong>{draft.title || 'Untitled job'}</strong>
                    {draft.company && <p>{draft.company}</p>}
                  </td>
                  <td>{draft.jobType || '—'}</td>
                  <td>{draft.deadline ? formatDeadline(`${draft.deadline}T18:29:59Z`) : '—'}</td>
                  <td><div className="account-actions">
                    <button className="secondary" type="button" onClick={() => open(draft)}
                      aria-label={`Edit ${draft.title || 'untitled job'}`}>Edit draft</button>
                    <button className="primary" type="button" onClick={() => {
                      setNotice('');
                      setSharing(draft);
                    }}
                      aria-label={`Publish and share ${draft.title || 'untitled job'}`}>Publish &amp; share</button>
                    {canViewInterest && <button className="text-button" type="button" onClick={() => {
                      setNotice('');
                      setInterestJob(draft);
                    }} aria-label={`View student interest for ${draft.title || 'untitled job'}`}>Student interest</button>}
                  </div></td>
                </tr>;
              })}
              </tbody>
            </table></div>}
            {hasMore && <button className="text-button" type="button" disabled={busy} onClick={() => void loadMore()}>Load more drafts</button>}
          </>
        )}
      </div>
    </section>
  );
}

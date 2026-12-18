import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Identity } from './firebase';
import { careerCall } from './resume-client';
import { ResumePdf, palette, tools, type ResumeFile, type Mark, type Tool } from './resume-pdf';
import { ProfileDialog } from './profile-dialog';
import { BrandLoading, Notice } from './ui';
import './resume-review.css';

type Content = { annotations: Mark[]; feedback: Record<string, string>; checklist: Record<string, string> };
export type Publication = Content & { id: string; reviewerName: string; outcome: string; date: number; deadline?: string; instructions?: string };
type ReviewState = { status: string; editable?: boolean; canPublish?: boolean; revision?: number; reviewer?: string; draft?: Content; history: Publication[] };
const empty: Content = { annotations: [], feedback: {}, checklist: {} };
const feedbackFields = { summary: 'Overall summary', strengths: 'Strengths', improvements: 'Areas for improvement',
  required: 'Required corrections', recommended: 'Recommended improvements', remarks: 'Final remarks' };
const checklist = ['Contact information', 'Professional summary', 'Education', 'Technical skills', 'Projects', 'Experience',
  'Certifications', 'Formatting', 'Grammar and spelling', 'Readability', 'Resume length', 'ATS compatibility'];
const categories = ['General suggestion', 'Grammar and spelling', 'Formatting', 'Technical skills', 'Project description',
  'Academic information', 'Experience', 'Career objective', 'Contact information', 'ATS compatibility'];
const priorities = ['Required correction', 'Recommended improvement', 'Positive feedback'];
const snippets = ['Add measurable project outcomes.', 'Use consistent date formatting.', 'Include relevant GitHub and LinkedIn links.',
  'Clarify your professional summary.', 'Group technical skills by category.'];
const labels = { select: 'Select / move', pen: 'Pen', highlight: 'Highlight', underline: 'Underline', strike: 'Strike through',
  circle: 'Circle', rectangle: 'Rectangle', arrow: 'Arrow', text: 'Text', pin: 'Comment', tick: 'Tick', cross: 'Cross', eraser: 'Eraser' };

const messageOf = (error: unknown) => error instanceof Error ? error.message : 'The resume request could not be completed.';
const wire = (content: Content) => ({ ...content, annotations: content.annotations.map(mark => ({ ...mark,
  points: mark.points.map(point => [point.x, point.y]) })) });

export function ResumeReview({ identity, student, version, title, own, edit, requested, close }: {
  identity: Identity; student: string; version: string; title: string; own: boolean; edit?: boolean; requested?: string; close: () => void;
}) {
  const [file, setFile] = useState<ResumeFile>();
  const [review, setReview] = useState<ReviewState>();
  const [content, setContent] = useState<Content>(empty);
  const [undo, setUndo] = useState<Content[]>([]);
  const [redo, setRedo] = useState<Content[]>([]);
  const [publication, setPublication] = useState(requested || '');
  const [tool, setTool] = useState<Tool>('select');
  const [color, setColor] = useState(palette[0]);
  const [width, setWidth] = useState(2);
  const [selected, setSelected] = useState<string>();
  const [showMarks, setShowMarks] = useState(true);
  const [side, setSide] = useState(true);
  const [publish, setPublish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [previous, setPrevious] = useState<ResumeFile>();
  const revision = useRef(0);
  const inFlight = useRef(false);
  const requestId = useRef('');
  const current = JSON.stringify(content);
  const dirty = current !== saved && Boolean(review);
  const isEditing = Boolean(edit && !own && review?.editable && !publication && version !== 'legacy');
  const selectedPublication = review?.history.find(item => item.id === publication);
  const displayed = isEditing ? content : selectedPublication || review?.history[0] || empty;
  const activeMark = displayed.annotations.find(mark => mark.id === selected);
  useEffect(() => {
    let running = true;
    setError(''); setFile(undefined); setReview(undefined); setUndo([]); setRedo([]); setSelected(undefined);
    const params = { student, id: version };
    void careerCall<ResumeFile>(identity, 'file', params).then(result => { if (running) setFile(result); })
      .catch(error => { if (running) setError(messageOf(error)); });
    if (version !== 'legacy') void careerCall<ReviewState>(identity, 'reviewRead', { student, version }).then(state => {
      if (!running) return;
      setReview(state); setContent(state.draft || empty); setSaved(JSON.stringify(state.draft || empty));
      revision.current = state.revision || 0;
      setPublication(requested || (!edit ? state.history[0]?.id || '' : ''));
    }).catch(error => { if (running) setError(messageOf(error)); });
    return () => { running = false; };
  }, [identity, student, version, edit, requested]);
  useEffect(() => {
    if (!isEditing || !dirty || busy || error) return;
    const timer = window.setTimeout(() => { void save(); }, 1600);
    return () => window.clearTimeout(timer);
  }, [isEditing, current, dirty, busy, error]);
  useEffect(() => {
    if (!isEditing || !dirty) return;
    const protect = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [isEditing, dirty]);
  function change(next: Content, tracked = true) {
    if (tracked) { setUndo(items => [...items.slice(-24), content]); setRedo([]); }
    setError(''); setContent(next);
  }
  function markChange(mark: Mark, tracked = true) {
    const exists = content.annotations.some(item => item.id === mark.id);
    if (!exists && content.annotations.length >= 200) { setError('This review already contains 200 annotations.'); return; }
    change({ ...content, annotations: exists ? content.annotations.map(item => item.id === mark.id ? mark : item) : [...content.annotations, mark] }, tracked);
  }
  function remove(id: string) { change({ ...content, annotations: content.annotations.filter(mark => mark.id !== id) }); setSelected(undefined); }
  async function save(values?: FormData) {
    if (!isEditing || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    if (values && !requestId.current) requestId.current = crypto.randomUUID();
    try {
      const result = await careerCall<{ revision: number; publishedId?: string }>(identity, values ? 'reviewPublish' : 'reviewDraft',
        { student, version, content: wire(content), revision: revision.current, ...(values ? {
          outcome: values.get('outcome'), instructions: values.get('instructions'), deadline: values.get('deadline'),
          requestId: requestId.current,
        } : {}) });
      revision.current = result.revision; setSaved(current);
      if (values) {
        setPublish(false); requestId.current = '';
        const state = await careerCall<ReviewState>(identity, 'reviewRead', { student, version });
        setReview(state); setPublication(result.publishedId || state.history[0]?.id || '');
      } else setReview(old => old && old.status === 'Pending Review' ? { ...old, status: 'Under Review' } : old);
    } catch (failure) { setError(messageOf(failure)); }
    finally { inFlight.current = false; setBusy(false); }
  }
  const comments = displayed.annotations.filter(mark => mark.type === 'pin' || mark.text);
  return <section className="resume-workspace">
    <header className="resume-workspace-header"><div><button type="button" className="text-button" onClick={() => {
      if (dirty && isEditing && !window.confirm('Leave with unsaved feedback?')) return;
      close();
    }}>Back to {own ? 'My Resume' : 'Resume Bank'}</button><h1>{title}</h1><p>{review?.status || (version === 'legacy' ? 'Original attachment' : 'Resume review')}</p></div>
      <div className="resume-controls">
        <button type="button" className="secondary" onClick={() => setSide(value => !value)} aria-expanded={side}>Feedback</button>
        {isEditing && <><span role="status">{busy ? 'Saving…' : error ? 'Save failed' : dirty ? 'Unsaved changes' : 'Saved'}</span>
          <button type="button" className="secondary" disabled={busy} onClick={() => void save()}>Save draft</button>
          {review?.canPublish && <button type="button" className="primary" disabled={busy} onClick={() => setPublish(true)}>Publish feedback</button>}</>}
      </div>
    </header>
    {error && <Notice error>{error}</Notice>}
    {edit && review && !review.editable && <Notice>
      {review.reviewer ? 'The active draft is assigned to another reviewer.' : 'You have viewing access for this resume.'}
    </Notice>}
    {version === 'legacy' && <Notice>Upload a versioned resume in My Resume to enable digital review.</Notice>}
    {isEditing && <div className="resume-controls resume-annotation-toolbar" aria-label="Annotation tools">
      {tools.map(item => <button type="button" key={item} className="secondary" aria-pressed={tool === item} onClick={() => {
        if (item === 'highlight' && tool !== 'highlight') setColor(palette[1]);
        else if (tool === 'highlight' && item !== 'highlight' && color === palette[1]) setColor(palette[0]);
        setTool(item);
      }}>{labels[item]}</button>)}
      <label>Ink<select value={color} onChange={event => setColor(event.target.value)}>{palette.map((item, i) =>
        <option key={item} value={item}>{['Red', 'Yellow', 'Green', 'Blue', 'Black'][i]}</option>)}</select></label>
      <label>Width<select value={width} onChange={event => setWidth(Number(event.target.value))}>{[1, 2, 4, 6, 9].map(value =>
        <option key={value}>{value}</option>)}</select></label>
      <button type="button" className="secondary" disabled={!undo.length} onClick={() => {
        setRedo(items => [...items, content]); setContent(undo.at(-1)!); setUndo(items => items.slice(0, -1)); setError('');
      }}>Undo</button><button type="button" className="secondary" disabled={!redo.length} onClick={() => {
        setUndo(items => [...items, content]); setContent(redo.at(-1)!); setRedo(items => items.slice(0, -1)); setError('');
      }}>Redo</button>
    </div>}
    <div className={`resume-review-grid${side ? '' : ' resume-review-grid--expanded'}`}>
      <div className="resume-document">
        {file ? <ResumePdf file={file} marks={showMarks || isEditing ? displayed.annotations : []} editable={isEditing} tool={tool} color={color}
          stroke={width} selected={selected} select={setSelected} commit={markChange} remove={remove} />
          : !error && <BrandLoading busy label="Opening resume" />}
        {previous && <section><h3>Previous version</h3><ResumePdf file={previous} /></section>}
      </div>
      {side && <aside className="resume-feedback">
        <h2>Feedback and corrections</h2>
        {Boolean(review?.history.length) && <label>Review history<select value={publication} onChange={event => { setPublication(event.target.value); setSelected(undefined); }}>
          {edit && review?.editable && <option value="">Current draft</option>}
          {review?.history.map(item => <option key={item.id} value={item.id}>{item.outcome} · {new Date(item.date).toLocaleDateString('en-IN')}</option>)}
        </select></label>}
        {!isEditing && <button type="button" className="secondary" onClick={() => setShowMarks(value => !value)}>{showMarks ? 'Show original' : 'Show annotations'}</button>}
        {selectedPublication && <p>{selectedPublication.reviewerName} · {new Date(selectedPublication.date).toLocaleDateString('en-IN')}
          {selectedPublication.deadline && <><br />Revision due {selectedPublication.deadline}</>}{selectedPublication.instructions && <><br />{selectedPublication.instructions}</>}</p>}
        {activeMark && isEditing && <fieldset><legend>Selected annotation</legend>
          <label>Comment or annotation text<textarea rows={2} value={activeMark.text} onChange={event =>
            markChange({ ...activeMark, text: event.target.value }, false)} maxLength={1000} /></label>
          <label>Category<select value={activeMark.category} onChange={event => markChange({ ...activeMark, category: event.target.value })}>
            {categories.map(item => <option key={item}>{item}</option>)}</select></label>
          <label>Priority<select value={activeMark.priority} onChange={event => markChange({ ...activeMark, priority: event.target.value })}>
            {priorities.map(item => <option key={item}>{item}</option>)}</select></label>
          <button type="button" className="secondary" onClick={() => remove(activeMark.id)}>Delete annotation</button>
        </fieldset>}
        {comments.length > 0 && <ol className="resume-comments">{comments.map(mark => <li key={mark.id}>
          <button type="button" className="text-button" aria-pressed={selected === mark.id} onClick={() => { setShowMarks(true); setSelected(mark.id); }}>
            Page {mark.page} · {mark.priority}</button><p>{mark.text || mark.category}</p></li>)}</ol>}
        {isEditing && <label>Feedback snippets<select value="" onChange={event => change({ ...content,
          feedback: { ...content.feedback, summary: [content.feedback.summary, event.target.value].filter(Boolean).join('\n') } })}>
          <option value="">Insert a suggestion</option>{snippets.map(item => <option key={item}>{item}</option>)}</select></label>}
        {Object.entries(feedbackFields).map(([key, label]) => isEditing ? <label key={key}>{label}
          <textarea rows={2} maxLength={2400} value={content.feedback[key] || ''} onChange={event =>
            change({ ...content, feedback: { ...content.feedback, [key]: event.target.value } }, false)} /></label>
          : displayed.feedback[key] && <section key={key}><h3>{label}</h3><p>{displayed.feedback[key]}</p></section>)}
        {(isEditing || Object.keys(displayed.checklist).length > 0) && <details><summary>Review checklist</summary>
          {checklist.map(item => isEditing ? <label key={item}>{item}<select value={content.checklist[item] || ''} onChange={event =>
            change({ ...content, checklist: { ...content.checklist, [item]: event.target.value } })}>
            {['Not reviewed', 'Meets expectations', 'Needs improvement', 'Not applicable'].map((value, index) => <option key={value} value={index ? value : ''}>{value}</option>)}
          </select></label> : displayed.checklist[item] && <p key={item}>{item} · {displayed.checklist[item]}</p>)}
        </details>}
        <VersionCompare identity={identity} student={student} current={version} own={own} onFile={setPrevious} />
      </aside>}
    </div>
    {publish && <ProfileDialog title="Publish resume feedback" onClose={() => { if (!busy) setPublish(false); }}>
      <form className="resume-feedback" onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void save(new FormData(event.currentTarget)); }}>
        <p>{content.annotations.length} annotations and {comments.length} location comments will be visible to the student.</p>
        {error && <Notice error>{error}</Notice>}
        <label>Review outcome<select name="outcome"><option value="Revision Required">Request revision</option>
          <option value="Approved">Approve resume</option><option value="Feedback">Publish feedback without a decision</option></select></label>
        <label>Revision deadline<input type="date" name="deadline" /></label>
        <label>Student instructions<textarea name="instructions" maxLength={2400} /></label>
        <button className="primary" disabled={busy}>Confirm publication</button>
      </form>
    </ProfileDialog>}
  </section>;
}

function VersionCompare({ identity, student, current, own, onFile }: {
  identity: Identity; student: string; current: string; own: boolean; onFile: (file?: ResumeFile) => void;
}) {
  const [versions, setVersions] = useState<{ id: string; title: string; version: number }[]>([]);
  const [error, setError] = useState('');
  return <details onToggle={event => {
    if (!event.currentTarget.open || versions.length) return;
    void careerCall<{ versions: typeof versions }>(identity, own ? 'self' : 'resumeVersions', { student })
      .then(row => setVersions(row.versions.filter(item => item.id !== current))).catch(failure => setError(messageOf(failure)));
  }}>
    <summary>Compare another version</summary>
    <select aria-label="Version to compare" defaultValue="" onChange={event => {
      const id = event.target.value;
      if (!id) { onFile(); return; }
      void careerCall<ResumeFile>(identity, 'file', { student, id }).then(onFile).catch(failure => setError(messageOf(failure)));
    }}><option value="">Choose a version</option>{versions.map(item => <option value={item.id} key={item.id}>Version {item.version} · {item.title}</option>)}</select>
    {error && <p role="alert">{error}</p>}
  </details>;
}

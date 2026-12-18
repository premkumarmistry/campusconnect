import { useEffect, useRef, useState, type FormEvent } from 'react';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { InterviewPractice } from './interview-practice';
import type { Identity } from './firebase';
import { assessResume, readLocalPdf, readPdfText } from './pdf-text';
import { BrandLoading, Notice } from './ui';
import './campus-assistant.css';

type Conversation = { id: string; title: string; pinned: boolean; prompts: string[] };
type Job = { id: string; company: string; title: string; type: string; location: string; deadline: string; status: string;
  reasons: string[]; coverage?: { percent: number; matched: string[]; missing: string[] } };
type Candidate = { name: string; department: string; batch?: number; cgpa?: number; skills: string[]; placement: string; resume: boolean };
type Answer = { conversation: string; message: string; bullets?: string[]; jobs?: Job[]; students?: Candidate[]; count?: number;
  partial?: boolean; filters?: Record<string, unknown>; draft?: string; link?: { href: string; label: string } };
type Message = { prompt: string; answer: Answer };
type Settings = { enabled: boolean; students: boolean; staff: boolean; daily: number; monthly: number };
type SettingsResult = { config: Settings; usage: Record<string, number> };

async function call<T>(identity: Identity, action: string, data = {}) {
  return (await httpsCallable<object, T>(getFunctions(identity.auth.app), 'campusAssistant', { timeout: 38000 })({ action, ...data })).data;
}
const errorText = (error: unknown) => error instanceof Error && error.message !== 'internal'
  ? error.message : 'The assistant could not complete the request. Try again.';
const prompts = {
  student: ['Which jobs am I eligible for?', 'Show internships closing within seven days', 'Show my recorded applications',
    'How can I improve my resume?', 'Prepare me for a Java interview'],
  staff: ['Show upcoming application deadlines', 'Find CSE students with CGPA above 8.0',
    'Find students with Python and SQL skills', 'Find students who have not uploaded resumes'],
};

function Response({ answer, student }: { answer: Answer; student: boolean }) {
  return <div className="assistant-response">
    <p>{answer.message}</p>
    {Boolean(answer.bullets?.length) && <ul>{answer.bullets?.map(line => <li key={line}>{line}</li>)}</ul>}
    {answer.filters && <details><summary>Applied filters</summary><pre>{Object.entries(answer.filters)
      .filter(([, value]) => value && (Array.isArray(value) ? value.length : true))
      .map(([name, value]) => name + ' ' + (typeof value === 'object' ? JSON.stringify(value) : String(value))).join('\n') || 'No additional filters'}</pre></details>}
    {answer.partial && <p>Results cover the latest records retrieved for this question.</p>}
    {answer.count !== undefined && <p>{answer.count} matches{answer.count > (answer.jobs?.length ?? answer.students?.length ?? 0) &&
      ` · showing ${answer.jobs?.length ?? answer.students?.length ?? 0}`}</p>}
    {answer.jobs?.map(job => <article className="assistant-job" key={job.id}>
      <strong>{job.title}</strong><p>{[job.company, job.type, job.location].filter(Boolean).join(' · ')}</p>
      {job.deadline && <p>Apply by <time dateTime={job.deadline}>{job.deadline}</time></p>}
      {student && <p>{job.status}{job.reasons.length > 0 && ' · ' + job.reasons.join(' ')}</p>}
      {student && job.coverage && <p>Required skill coverage {job.coverage.percent}%{job.coverage.matched.length > 0 &&
        ' · Matched ' + job.coverage.matched.join(', ')}{job.coverage.missing.length > 0 && ' · Missing ' + job.coverage.missing.join(', ')}</p>}
      <a href={student ? '/j/' + encodeURIComponent(job.id) : '/tnp/jobs'}>{student ? 'View opportunity' : 'Open job workspace'}</a>
    </article>)}
    {Boolean(answer.students?.length) && <div className="assistant-table" tabIndex={0} aria-label="Student results"><table>
      <thead><tr>{['Student', 'Department', 'Batch', 'CGPA', 'Skills', 'Placement', 'Resume'].map(label => <th key={label}>{label}</th>)}</tr></thead>
      <tbody>{answer.students?.map((row, index) => <tr key={index}>
        <td>{row.name}</td><td>{row.department || '—'}</td><td>{row.batch ?? '—'}</td><td>{row.cgpa ?? '—'}</td>
        <td>{row.skills.join(', ') || '—'}</td><td>{row.placement}</td><td>{row.resume ? 'Available' : 'Missing'}</td>
      </tr>)}</tbody></table></div>}
    {answer.draft && <section className="assistant-job"><h3>Announcement draft</h3>
      <pre>{answer.draft.replace(/CampusConnect: (\/j\/\w+)/g, 'CampusConnect: ' + window.location.origin + '$1')}</pre></section>}
    {answer.link && <a href={answer.link.href}>{answer.link.label}</a>}
  </div>;
}

function ResumeReview({ identity, jobs }: { identity: Identity; jobs: Job[] }) {
  const [resume, setResume] = useState<{ text: string; pages: number }>();
  const [job, setJob] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const target = jobs.find(item => item.id === job)?.coverage;
  const result = resume && assessResume(resume.text, target ? [...target.matched, ...target.missing] : []);
  async function check(load: () => Promise<{ text: string; pages: number }>) {
    setBusy(true); setError(''); setResume(undefined);
    try { setResume(await load()); }
    catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  return <section className="assistant-tool">
    <p>Check common text sections and compare keywords with a published job when its required skills are available.</p>
    <div className="assistant-actions">
      <label>Choose PDF<input type="file" accept=".pdf,application/pdf" disabled={busy} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void check(() => readLocalPdf(file));
      }} /></label>
      <button type="button" className="secondary" disabled={busy} onClick={() => void check(async () => {
        const career = httpsCallable<object, { content: string }>(getFunctions(identity.auth.app), 'careerBank');
        const response = await career({ action: 'file' });
        return readPdfText(Uint8Array.from(atob(response.data.content), value => value.charCodeAt(0)));
      })}>Use my primary resume</button>
    </div>
    {jobs.length > 0 && <label>Compare with a job from this conversation<select value={job} onChange={event => setJob(event.target.value)}>
      <option value="">No job selected</option>{jobs.map(item => <option key={item.id} value={item.id}>{item.company} ? {item.title}</option>)}
    </select></label>}
    {busy && <BrandLoading busy compact label="Reading PDF text" />}{error && <Notice error>{error}</Notice>}
    {result && resume && <>
      <p>{resume.pages} PDF pages checked. This review covers text headings and keyword mentions.</p>
      <ul>{result.headings.map(section => <li key={section.title}>{section.title} ? {section.present ? 'Heading found' : 'Heading not detected'}</li>)}</ul>
      {result.longLines > 0 && <p>Consider breaking up long lines and keeping each project bullet focused on one contribution.</p>}
      {result.weak.length > 0 && <><p>Where accurate, replace vague phrases with an action, method and result. Try verbs such as built, tested, or analyzed.</p>
        <ul>{result.weak.map((line, index) => <li key={index}>{line}</li>)}</ul></>}
      {job && !target && <p>Published skill criteria are unavailable for this comparison.</p>}
      {result.tokens.length > 0 && <ul>{result.tokens.map(item => <li key={item.skill}>{item.skill} ? {item.mentioned ? 'Mention found' : 'Mention not found'}</li>)}</ul>}
      <details><summary>Extracted text</summary><pre className="assistant-pdf-text">{resume.text}</pre></details>
    </>}
  </section>;
}

export function CampusAssistant({ identity, student, admin }: { identity: Identity; student: boolean; admin: boolean }) {
  const [history, setHistory] = useState<Conversation[]>([]);
  const [active, setActive] = useState<string>();
  const [messages, setMessages] = useState<Record<string, Message[]>>({});
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [settings, setSettings] = useState<SettingsResult>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [view, setView] = useState<'chat' | 'resume' | 'interview'>('chat');
  const [retry, setRetry] = useState('');
  const [pendingPrompt, setPendingPrompt] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const conversation = history.find(item => item.id === active);
  const current = active ? messages[active] || [] : [];
  const listed = history.filter(item => item.title.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));

  async function refresh() {
    setHistory((await call<{ conversations: Conversation[] }>(identity, 'history')).conversations);
  }
  useEffect(() => {
    void refresh().catch(error => setNotice({ text: errorText(error), error: true }));
  }, [identity]);

  async function run(work: () => Promise<void>) {
    setBusy(true); setNotice(undefined);
    try { await work(); } catch (error) { setNotice({ text: errorText(error), error: true }); }
    finally { setBusy(false); }
  }
  function ask(question = input) {
    const prompt = question.trim();
    if (!prompt || busy) return;
    setInput(''); setRetry(prompt); setPendingPrompt(prompt); setSettingsOpen(false); setView('chat');
    void run(async () => {
      try {
        const answer = await call<Answer>(identity, 'ask', { id: active, prompt });
        setActive(answer.conversation);
        setMessages(previous => ({ ...previous, [answer.conversation]: [...(previous[answer.conversation] || []), { prompt, answer }] }));
        setRetry('');
        await refresh();
        requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'nearest' }));
      } finally { setPendingPrompt(''); }
    });
  }
  function manage(action: 'rename' | 'pin' | 'delete') {
    if (!conversation) return;
    let title: string | undefined;
    if (action === 'rename') {
      title = window.prompt('Conversation name', conversation.title)?.trim();
      if (!title) return;
    }
    if (action === 'delete' && !window.confirm('Delete this conversation and its saved questions?')) return;
    void run(async () => {
      await call(identity, action, { id: conversation.id, title, pinned: !conversation.pinned });
      if (action === 'delete') {
        setActive(undefined);
        setMessages(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => id !== conversation.id)));
      }
      await refresh();
    });
  }
  function submitSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void run(async () => {
      await call(identity, 'settings', { update: { enabled: data.has('enabled'), students: data.has('students'),
        staff: data.has('staff'), daily: data.get('daily'), monthly: data.get('monthly') } });
      setSettings(await call<SettingsResult>(identity, 'settings'));
      setNotice({ text: 'Assistant settings saved.' });
    });
  }
  async function copy(answer: Answer) {
    const text = [answer.message, ...(answer.bullets || []), answer.draft?.replace(/CampusConnect: (\/j\/\w+)/g,
      'CampusConnect: ' + window.location.origin + '$1')].filter(Boolean).join('\n');
    try { await navigator.clipboard.writeText(text); setNotice({ text: 'Copied response.' }); }
    catch { setNotice({ text: 'Copy failed. Select the text to copy it.', error: true }); }
  }
  return <div className="assistant">
    <header className="assistant-heading">
      <div className="assistant-emblem" aria-hidden="true">?</div>
      <div><h1>CampusConnect AI</h1><p>{student ? 'Find opportunities and prepare for your next interview.' : 'Search placement records and prepare announcements.'}</p></div>
    </header>
    <div className="assistant-layout">
      <aside className="panel assistant-history" data-open={historyOpen}>
        <div className="assistant-history-title"><h2>Conversations</h2><button type="button" className="assistant-new"
          onClick={() => { setActive(undefined); setRetry(''); setSettingsOpen(false); setView('chat'); setHistoryOpen(false); }}
          disabled={busy} aria-label="New conversation" title="New conversation">+</button></div>
        <label className="assistant-search"><span className="skip-link">Find conversations</span><input type="search" placeholder="Search conversations" aria-label="Find conversations" value={search} onChange={event => setSearch(event.target.value)} /></label>
        {listed.map(item => <button type="button" className="secondary" aria-current={item.id === active ? 'true' : undefined} key={item.id}
          disabled={busy} onClick={() => { setActive(item.id); setSettingsOpen(false); setView('chat'); setHistoryOpen(false); setRetry(''); }}>
          {item.pinned ? 'Pinned · ' : ''}{item.title}</button>)}
        {!listed.length && <p>No conversations found.</p>}
        {admin && <button className="secondary" disabled={busy} onClick={() => void run(async () => {
          setSettings(await call<SettingsResult>(identity, 'settings')); setSettingsOpen(true); setHistoryOpen(false);
        })}>AI settings</button>}
      </aside>
      <section className="panel assistant-main">
        <div className="assistant-toolbar">
          <div className="assistant-actions">
          <button type="button" className="secondary assistant-history-toggle" aria-expanded={historyOpen}
            onClick={() => setHistoryOpen(!historyOpen)}>Conversation history</button>
          {settingsOpen && <button className="secondary" onClick={() => setSettingsOpen(false)}>Back to assistant</button>}
          {!settingsOpen && student && (['chat', 'resume', 'interview'] as const).map(item =>
            <button key={item} className="assistant-view-tab" aria-pressed={view === item} onClick={() => setView(item)}>
              {{ chat: 'Chat', resume: 'Resume review', interview: 'Mock interview' }[item]}
            </button>)}
          </div>
          {!settingsOpen && view === 'chat' && conversation && <details className="assistant-conversation-menu">
            <summary aria-label="Conversation actions">???</summary><div className="assistant-conversation-actions"><button className="secondary" disabled={busy} onClick={() => manage('rename')}>Rename</button>
            <button className="secondary" disabled={busy} onClick={() => manage('pin')}>{conversation.pinned ? 'Unpin' : 'Pin'}</button>
            <button className="secondary" disabled={busy} onClick={() => manage('delete')}>Delete</button></div></details>}
        </div>
        {notice && <Notice error={notice.error}>{notice.text}</Notice>}
        {settingsOpen && settings ? <form className="assistant-settings" onSubmit={submitSettings}>
          <h2>AI settings</h2>
          {([['enabled', 'Enable assistant'], ['students', 'Enable student access'], ['staff', 'Enable staff access']] as const)
            .map(([name, label]) => <label key={name}><input type="checkbox" name={name} defaultChecked={settings.config[name]} />{label}</label>)}
          <label>Daily requests per user<input name="daily" required type="number" min={1} max={100} defaultValue={settings.config.daily} /></label>
          <label>Monthly requests per user<input name="monthly" required type="number" min={1} max={1500} defaultValue={settings.config.monthly} /></label>
          <button disabled={busy}>Save settings</button>
          <h3>Recorded usage this month</h3><dl>{Object.entries(settings.usage).map(([label, value]) =>
            typeof value === 'number' && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </form> : view === 'resume' ? <div className="assistant-tool-view"><h2>Resume review</h2>
          <ResumeReview identity={identity} jobs={[...new Map(current.flatMap(message =>
            (message.answer.jobs || []).map(job => [job.id, job] as const))).values()]} />
        </div> : view === 'interview' ? <div className="assistant-tool-view"><h2>Mock interview</h2><InterviewPractice /></div> : <>
          {!active && !pendingPrompt && <div className="assistant-welcome">
            <h2>{student ? 'Where do you want to start?' : 'What would you like to look up?'}</h2>
            <div className="assistant-suggestions">{prompts[student ? 'student' : 'staff'].map(prompt =>
              <button className="assistant-suggestion" key={prompt} disabled={busy} onClick={() => ask(prompt)}>
                <span>{prompt}</span><span aria-hidden="true">?</span></button>)}</div>
          </div>}
          {conversation && !current.length && !pendingPrompt && <section><h2>Saved questions</h2>
            <p>Re-run a question to retrieve current data with your current permissions.</p>
            {conversation.prompts.map((prompt, i) => <button className="secondary assistant-question" key={i} disabled={busy} onClick={() => ask(prompt)}>{prompt}</button>)}</section>}
          <div aria-live="polite">{current.map(({ prompt, answer }, index) => <div className="assistant-turn" key={index}>
            <p className="assistant-own">{prompt}</p>
            <Response answer={answer} student={student} />
            <div className="assistant-actions"><button className="secondary" onClick={() => void copy(answer)}>Copy text</button>
              <button className="secondary" disabled={busy} onClick={() => ask(prompt)}>Refresh answer</button></div>
          </div>)}
            {pendingPrompt && <><p className="assistant-own">{pendingPrompt}</p><BrandLoading busy compact label="Checking CampusConnect records" /></>}
          </div>
          <div ref={end} />
          {retry && !busy && <button className="secondary" type="button" onClick={() => ask(retry)}>Retry question</button>}
          <form className="assistant-input" onSubmit={event => { event.preventDefault(); ask(); }}>
            <label>Ask CampusConnect<textarea value={input} maxLength={600} rows={2} onChange={event => setInput(event.target.value)}
              placeholder={student ? 'Ask about a job, deadline or your career profile' : 'Ask about deadlines, students or announcements'}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault(); ask();
                }
              }} /></label>
            <button type="submit" disabled={busy || !input.trim()}>Send <span aria-hidden="true">?</span></button>
          </form>
        </>}
      </section>
    </div>
  </div>;
}


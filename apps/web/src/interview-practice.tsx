import { useState, type FormEvent } from 'react';

const questions = {
  Technical: [
    ['How would you diagnose a feature that gets slower as more people use it?', 'Describe a baseline, a way to reproduce the issue, a measurement, and how you would confirm a fix.'],
    ['Describe a technical trade-off you made. What other options did you consider?', 'Name the constraints, compare two concrete approaches, and explain how you evaluated the outcome.'],
    ['What tests would you write before releasing a change to a data entry form?', 'Cover valid data, invalid data, permission boundaries, and what happens if saving fails.'],
  ],
  'Project discussion': [
    ['Describe one project and what you personally contributed.', 'Set the context, state your own contribution, and describe the result you can verify.'],
    ['How did you validate that your project worked for its intended use?', 'Explain the acceptance criteria, what you tested, and a limitation or unresolved issue.'],
    ['With one more week, what would you improve and how would you measure progress?', 'Choose a concrete improvement, explain why it matters, and define a measurable check.'],
  ],
  'HR and situational': [
    ['Tell me about a time you handled competing deadlines.', 'Describe the situation, your priorities, what you did, and what happened.'],
    ['How did you handle disagreement during a team project?', 'Choose a specific disagreement, explain how you listened and negotiated, and describe the result.'],
    ['Describe a mistake and what you changed afterward.', 'Take ownership, explain the recovery, and identify a concrete process change.'],
  ],
};

function structure(answer: string) {
  const words = answer.match(/\S+/g)?.length || 0;
  return [
    words >= 35 ? 'Enough detail for a follow-up discussion.' : 'Add context and describe the specific steps you took.',
    /\b(?:i|my)\b/i.test(answer) ? 'Your answer uses first-person language.' : 'Clarify what you personally did.',
    /\b(?:result|led to|reduced|improved|measured|verified|tested)\b|\d+%/i.test(answer)
      ? 'Your answer mentions an outcome or validation.' : 'Describe the outcome or how you would verify it.',
  ];
}

export function InterviewPractice() {
  const [track, setTrack] = useState<keyof typeof questions>('Technical');
  const [index, setIndex] = useState(-1);
  const [draft, setDraft] = useState('');
  const [answers, setAnswers] = useState<string[]>([]);
  const completed = index === questions[track].length;
  const current = questions[track][index];
  function submit(event: FormEvent) {
    event.preventDefault();
    if (draft.trim()) setAnswers([...answers, draft.trim()]);
  }
  return <section className="assistant-tool">
    <p>Practice with a prepared question set. Feedback checks answer structure and gives a rubric to help you practice.</p>
    {index < 0 && <div className="assistant-actions">
      <label>Interview type<select value={track} onChange={event => setTrack(event.target.value as keyof typeof questions)}>
        {Object.keys(questions).map(name => <option key={name}>{name}</option>)}
      </select></label>
      <button type="button" onClick={() => setIndex(0)}>Start practice</button>
    </div>}
    {current && <section>
      <h3>Question {index + 1} of {questions[track].length}</h3><p>{current[0]}</p>
      {answers[index] ? <>
        <ul>{structure(answers[index]).map(item => <li key={item}>{item}</li>)}</ul>
        <p><strong>Rubric</strong> {current[1]}</p>
        <button type="button" className="secondary" onClick={() => { setIndex(index + 1); setDraft(''); }}>
          {index + 1 === questions[track].length ? 'See summary' : 'Next question'}
        </button>
      </> : <form onSubmit={submit}><label>Your answer<textarea rows={4} value={draft} maxLength={1800} onChange={event => setDraft(event.target.value)} /></label>
        <button disabled={!draft.trim()}>Review answer</button></form>}
    </section>}
    {completed && <section><h3>Practice summary</h3><p>{answers.length} answers reviewed. Try a second round using the rubric to add concrete outcomes and evidence.</p>
      {answers.map((answer, i) => <details key={i}><summary>{questions[track][i][0]}</summary><p>{answer}</p>
        <ul>{structure(answer).map(item => <li key={item}>{item}</li>)}</ul></details>)}
      <button type="button" className="secondary" onClick={() => { setIndex(-1); setDraft(''); setAnswers([]); }}>Start over</button>
    </section>}
  </section>;
}

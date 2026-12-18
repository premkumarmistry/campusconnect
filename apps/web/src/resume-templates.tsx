import { useEffect, useState, type FormEvent } from 'react';
import type { Identity } from './firebase';
import { careerCall, encodeDocument } from './resume-client';
import { bytesFrom, ResumePdf, type ResumeFile } from './resume-pdf';
import { ProfileDialog } from './profile-dialog';
import { BrandLoading, EmptyState, Notice } from './ui';
import { activeAcademic, academicYears, academicOptions, campusLabel, findAcademic, filterAcademicPaths, useAcademicMaster } from './academic-master';
import { retainAcademicTarget, validAcademicTarget } from '../../../functions/academic-paths.mjs';
import './resume-template-target.css';

type Template = { id: string; title: string; description: string; category: string; campus: string; program: string;
  branch: string; academic: string; label: string; instructions: string; state: string; recommended: boolean;
  format: string; hasPreview: boolean; updated: number; actor: string };
const fields = { title: 'Template title', category: 'Category', label: 'Revision label',
  description: 'Short description', instructions: 'Student instructions' } as const;
const empty = { id: '', state: 'Draft', recommended: false } as Template;

export function ResumeTemplates({ identity, student = false }: { identity: Identity; student?: boolean }) {
  const { master } = useAcademicMaster();
  const [data, setData] = useState<{ manages: boolean; rows: Template[] }>();
  const [editing, setEditing] = useState<Template>();
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<ResumeFile>();
  const [versions, setVersions] = useState<{ id: string; name: string; date: number }[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError('');
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Template request failed.'); }
    finally { setBusy(false); }
  }
  async function load() { setData(await careerCall(identity, 'templateList')); }
  useEffect(() => { void run(load); }, [identity]);
  function edit(row?: Template) { setSelection({}); setVersions([]); setEditing(row); setError(''); }
  const programme = findAcademic(master.programmes, editing?.program)?.id || editing?.program || '';
  const target = {
    campus: findAcademic(master.campuses, editing?.campus)?.id || editing?.campus || '',
    programme,
    branch: findAcademic(master.branches.filter(row => !programme || !row.programmeIds?.length || row.programmeIds.includes(programme)),
      editing?.branch)?.id || editing?.branch || '',
    year: editing?.academic || '', ...selection,
  };
  const compatible = filterAcademicPaths(master, { campus: target.campus, programme: target.programme, branch: target.branch });
  const choices = {
    campus: activeAcademic(master.campuses),
    programme: academicOptions(master, 'programme', { campus: target.campus }),
    branch: academicOptions(master, 'branch', { campus: target.campus, programme: target.programme }),
    year: academicYears(Math.max(0, ...compatible.map(path => master.programmes.find(row => row.id === path.programme)?.semesters || 0)))
      .map(id => ({ id, label: `Year ${id}` })),
  };
  const valid = validAcademicTarget(master, target);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    if (!editing || (values.get('state') === 'Archived' && !window.confirm('Archive this university template?'))) return;
    if (values.get('state') !== 'Archived' && !valid) { setError('Choose a configured academic combination before saving.'); return; }
    void run(async () => {
      const template: Record<string, unknown> = { ...Object.fromEntries(values), campus: target.campus, program: target.programme,
        branch: target.branch, academic: target.year, recommended: values.has('recommended') };
      for (const key of ['editable', 'preview']) {
        const file = values.get(key);
        if (file instanceof File && file.size) {
          if (file.size > 5 * 1024 * 1024) throw new Error('Each template file must be 5 MB or smaller.');
          const encoded = await encodeDocument(file);
          template[key] = { content: encoded.content, name: encoded.filename };
        } else delete template[key];
      }
      await careerCall(identity, 'templateSave', { id: editing.id || undefined, template });
      edit(); await load();
    });
  }
  function open(row: Template, show: boolean, version?: string) {
    void run(async () => {
      const result = await careerCall<ResumeFile>(identity, 'templateFile', { id: row.id, preview: show && row.hasPreview, version });
      if (show) { setPreview(result); return; }
      const url = URL.createObjectURL(new Blob([bytesFrom(result.content)], { type: result.mime }));
      const link = document.createElement('a');
      link.href = url; link.download = result.filename; link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 15000);
    });
  }
  return <section className="resume-template-library">
    <header className="resume-workspace-header"><div><h2>{student ? 'Official Resume Templates' : 'Resume Templates'}</h2>
      {student && <p>Download an editable template, complete it in your document editor, then export it as a PDF and upload it for review.</p>}</div>
      {data?.manages && <button className="primary" type="button" onClick={() => edit(empty)}>Upload template</button>}</header>
    {busy && <BrandLoading busy compact label="Working with resume templates" />}
    {error && !editing && <Notice error action={<button className="secondary" onClick={() => void run(load)}>Retry</button>}>{error}</Notice>}
    {data && !data.rows.length && <EmptyState title="No resume templates available." />}
    <div className="resume-template-grid">{data?.rows.map(row => <article className="panel resume-template-card" key={row.id}>
      <span className="metadata">University template · {row.format.toUpperCase()}{row.recommended && ' · Recommended'}</span>
      <h3>{row.title}</h3><p>{row.description}</p>
      <p className="metadata">{[row.category, row.campus && campusLabel(row.campus, master),
        findAcademic(master.programmes, row.program)?.label || row.program, findAcademic(master.branches, row.branch)?.label || row.branch,
        row.academic && `Year ${row.academic}`, row.label,
        row.updated ? new Date(row.updated).toLocaleDateString('en-IN') : '', !student && row.state].filter(Boolean).join(' · ')}</p>
      {row.instructions && <p>{row.instructions}</p>}
      <div className="resume-controls">{(row.hasPreview || row.format === 'pdf') &&
        <button type="button" className="secondary" disabled={busy} onClick={() => open(row, true)}>Preview PDF</button>}
        <button type="button" className="secondary" disabled={busy} onClick={() => open(row, false)}>{row.format === 'pdf' ? 'Download PDF' : 'Download editable'}</button>
        {data.manages && <button type="button" className="secondary" disabled={busy} onClick={() => edit(row)}>Manage</button>}</div>
    </article>)}</div>
    {editing && <ProfileDialog wide title={editing.id ? 'Manage template' : 'Upload template'} onClose={() => { if (!busy) edit(); }}>
      <form className="resume-feedback resume-target-form" onSubmit={save}>
        <fieldset><legend>Template details</legend><div className="career-grid">{Object.entries(fields).map(([key, label]) =>
          <label key={key}>{label}<input name={key} defaultValue={editing[key as keyof typeof fields]} required={key === 'title'} /></label>)}</div></fieldset>
        <fieldset><legend>Academic targeting</legend><div className="career-grid">
          {(['campus', 'programme', 'branch', 'year'] as const).map((key, index) => <label key={key}>
            {['Campus', 'Programme', 'Branch', 'Academic year'][index]}<select value={target[key]} onChange={event =>
              setSelection(retainAcademicTarget(master, target, key, event.target.value))}>
              <option value="">{['All campuses', 'All programmes', 'All branches', 'All years'][index]}</option>
              {target[key] && !choices[key].some(row => row.id === target[key]) && <option value={target[key]} disabled>{target[key]} (unavailable)</option>}
              {choices[key].map(row => <option key={row.id} value={row.id}>{row.label}</option>)}
            </select>
          </label>)}
        </div>
          {!choices.branch.length && <p role="status">No branches are configured for this campus and programme. <a href="/tnp/academic-master">Open Academic Master Data</a></p>}
          <p><strong>Audience</strong> {valid ? (Object.values(target).some(Boolean) ? [
            target.campus ? campusLabel(target.campus, master) : 'All campuses',
            choices.programme.find(row => row.id === target.programme)?.label || 'All programmes',
            choices.branch.find(row => row.id === target.branch)?.label || 'All branches',
            target.year ? `Year ${target.year}` : 'All years',
          ].join(' · ') : 'All students at the institution') : 'Choose a valid academic combination.'}</p>
        </fieldset>
        <fieldset><legend>Documents</legend>
        <label>Template document<input name="editable" type="file" accept=".docx,.odt,.pdf" required={!editing.id} /></label>
        <label>Optional PDF preview<input name="preview" type="file" accept=".pdf" /></label>
        </fieldset>
        <fieldset><legend>Publication</legend>
        <label>Publication status<select name="state" defaultValue={editing.state}>
          <option>Draft</option><option>Published</option><option>Archived</option></select></label>
        <label className="resume-checkbox"><input type="checkbox" name="recommended" defaultChecked={editing.recommended} />Recommended template</label>
        </fieldset>
        {error && <Notice error>{error}</Notice>}
        {editing.id && <details onToggle={event => {
          if (event.currentTarget.open) void run(async () => {
            const result = await careerCall<{ rows: typeof versions }>(identity, 'templateVersions', { id: editing.id });
            setVersions(result.rows);
          });
        }}><summary>Template version history</summary>{versions.map(version => <div className="resume-controls" key={version.id}>
          <span>{version.name} · {new Date(version.date).toLocaleDateString('en-IN')}</span>
          <button type="button" className="secondary" onClick={() => open(editing, false, version.id)}>Download this version</button>
        </div>)}</details>}
        <footer className="resume-target-footer">
          <button type="button" className="secondary" disabled={busy} onClick={() => edit()}>Cancel</button>
          <button className="primary" disabled={busy}>{busy ? 'Saving…' : editing.id ? 'Save template' : 'Upload template'}</button>
        </footer>
      </form>
    </ProfileDialog>}
    {preview && <ProfileDialog wide title={preview.filename} onClose={() => setPreview(undefined)}><ResumePdf file={preview} /></ProfileDialog>}
  </section>;
}

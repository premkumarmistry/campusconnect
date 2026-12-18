import { useState, type FormEvent } from 'react';
import { AcademicSelect, activeAcademic, type AcademicMaster, type AcademicPath } from './academic-master';
import { Notice } from './ui';
import { ProfileDialog } from './profile-dialog';

const keys = ['campus', 'school', 'programme', 'branch'] as const;
const groups = ['campuses', 'schools', 'programmes', 'branches'] as const;
const labels = ['Campus', 'School', 'Programme', 'Branch'];
const blank = { campus: '', school: '', programme: '', branch: '' };
const describe = (master: AcademicMaster, path: Pick<AcademicPath, typeof keys[number]>) =>
  keys.map((key, index) => master[groups[index]].find(row => row.id === path[key])?.label || path[key]);

export function AcademicMappings({ master, update }: { master: AcademicMaster; update: (mappings: AcademicPath[]) => void }) {
  const [editor, setEditor] = useState<AcademicPath | 'new'>();
  const [filters, setFilters] = useState({ ...blank, search: '', status: '' });
  const [selection, setSelection] = useState<string[]>([]);
  const [candidate, setCandidate] = useState<AcademicPath[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const visible = master.mappings.filter(path => keys.every(key => !filters[key] || path[key] === filters[key]) &&
    (!filters.status || String(path.active) === filters.status) && describe(master, path).join(' ').toLowerCase().includes(filters.search.trim().toLowerCase()));
  const pageSelected = visible.length > 0 && visible.every(path => selection.includes(path.id));
  function bulk(active: boolean) {
    const allowed = master.mappings.filter(path => selection.includes(path.id) && (!active || path.verificationStatus !== 'pending'));
    const ids = new Set(allowed.map(path => path.id));
    update(master.mappings.map(path => ids.has(path.id) ? { ...path, active } : path));
    setMessage(`${allowed.length} staged. ${selection.length - allowed.length} awaiting verification.`);
    setSelection([]);
  }
  function makePath(values: Pick<AcademicPath, typeof keys[number]>, verified: boolean, active = false, existingId = ''): AcademicPath {
    for (const [index, key] of keys.entries()) {
      if (!master[groups[index]].some(record => record.active && record.id === values[key])) throw new Error(`Choose an active ${labels[index].toLowerCase()}.`);
    }
    const branch = master.branches.find(record => record.id === values.branch);
    const id = keys.map(key => values[key]).join('~');
    if (!branch?.programmeIds?.length && id !== existingId) throw new Error('Assign this branch to its programme in the Branches catalogue first.');
    if (branch?.programmeIds?.length && !branch.programmeIds.includes(values.programme)) throw new Error('Branch does not belong to the programme.');
    return { ...values, id, active: verified && active, verificationStatus: verified ? 'verified' : 'pending' };
  }
  function validate(rows: AcademicPath[], editId?: string) {
    if (!rows.length) throw new Error('Choose at least one branch.');
    const seen = new Set(master.mappings.filter(row => row.id !== editId).map(row => row.id));
    for (const row of rows) {
      if (seen.has(row.id)) throw new Error(`Duplicate mapping: ${describe(master, row).join(' · ')}.`);
      seen.add(row.id);
    }
    return rows;
  }
  async function readCsv(file?: File) {
    if (!file) return;
    setError(''); setMessage('');
    try {
      if (!/\.csv$/i.test(file.name) || file.size > 250000) throw new Error('Choose a CSV file under 250 KB.');
      const { parse } = await import('csv-parse/browser/esm/sync');
      const records = parse(await file.text(), { columns: true, bom: true, trim: true, skip_empty_lines: true }) as Record<string, string>[];
      if (records.length > 350) throw new Error('Import up to 350 mappings at a time.');
      setCandidate(validate(records.map((row, index) => {
        try {
          return makePath({ campus: row.campus, school: row.school, programme: row.programme, branch: row.branch }, false);
        } catch (failure) { throw new Error(`Row ${index + 2}: ${(failure as Error).message}`); }
      })));
    } catch (failure) { setError((failure as Error).message); setCandidate([]); }
  }
  function exportCatalogue() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(master, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'RT-MSSU-academic-catalogue.json'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  return <section className="panel ojt-panel">
    <div className="ojt-actions"><h2>Campus-specific academic mappings</h2>
      <button type="button" className="primary" onClick={() => { setCandidate([]); setError(''); setEditor('new'); }}>Add mapping</button>
      <button type="button" className="secondary" onClick={exportCatalogue}>Export catalogue</button>
      <label>Bulk import CSV<input type="file" accept=".csv,text/csv" onChange={event => {
        const file = event.target.files?.[0]; event.target.value = ''; void readCsv(file);
      }} /></label>
      <a download="academic-mappings.csv" href="data:text/csv;charset=utf-8,campus%2Cschool%2Cprogramme%2Cbranch%0A">CSV headers</a>
    </div>
    <div className="ojt-grid"><label>Search mappings<input type="search" value={filters.search}
      onChange={event => setFilters({ ...filters, search: event.target.value })} /></label>
      {keys.map((key, index) => <label key={key}>{labels[index]}<select value={filters[key]} onChange={event => setFilters({ ...filters, [key]: event.target.value })}>
        <option value="">All</option>{master[groups[index]].map(record => <option key={record.id} value={record.id}>{record.label}</option>)}</select></label>)}
      <label>Active status<select value={filters.status} onChange={event => setFilters({ ...filters, status: event.target.value })}>
        <option value="">All</option><option value="true">Active</option><option value="false">Inactive</option>
      </select></label>
    </div>
    {message && <Notice>{message}</Notice>}{error && !editor && <Notice error>{error}</Notice>}
    <div className="ojt-actions">{selection.length > 0 && <>
      <span>{selection.length} selected</span>
      <button className="secondary" type="button" onClick={() => bulk(true)}>Bulk activate</button>
      <button className="secondary" type="button" onClick={() => bulk(false)}>Bulk deactivate</button>
    </>}</div>
    {!visible.length && <p>No mappings match the selected filters.</p>}
    <div className="ojt-table" aria-label="Academic mappings" tabIndex={0}><table><thead><tr>
      <th><input type="checkbox" aria-label="Select filtered mappings" checked={pageSelected} onChange={event => setSelection(event.target.checked
        ? [...new Set([...selection, ...visible.map(path => path.id)])] : selection.filter(id => !visible.some(path => path.id === id)))} /></th>
      {[...labels, 'Duration', 'Semesters', 'Verification', 'Status', 'Actions'].map(label => <th scope="col" key={label}>{label}</th>)}
    </tr></thead><tbody>{visible.map(path => {
      const description = describe(master, path);
      const duration = master.programmes.find(row => row.id === path.programme)?.semesters || 0;
      return <tr key={path.id}><td><input type="checkbox" aria-label={`Select ${description.join(' · ')}`} checked={selection.includes(path.id)}
        onChange={event => setSelection(event.target.checked ? [...selection, path.id] : selection.filter(id => id !== path.id))} /></td>
        {description.map((value, index) => <td key={keys[index]}>{value}</td>)}
        <td>{duration ? `${duration / 2} years` : '—'}</td><td>{duration || '—'}</td>
        <td>{path.verificationStatus === 'pending' ? 'Pending verification' : 'Verified'}</td>
        <td>{path.active ? 'Active' : 'Inactive'}</td>
        <td><button type="button" className="secondary" onClick={() => { setCandidate([]); setError(''); setEditor(path); }}>Edit mapping</button></td>
      </tr>;
    })}</tbody></table></div>
    {editor && <ProfileDialog title={editor === 'new' ? 'Add academic mappings' : 'Edit academic mapping'} wide
      onClose={() => { setEditor(undefined); setCandidate([]); setError(''); }}>
      <MappingEditor master={master} previous={editor === 'new' ? undefined : editor} preview={(values, branches, verified, active) => {
        const existingId = editor === 'new' ? undefined : editor.id;
        try { setCandidate(validate(branches.map(branch => makePath({ ...values, branch }, verified, active, existingId)), existingId)); setError(''); }
        catch (failure) { setCandidate([]); setError((failure as Error).message); }
      }} changed={() => setCandidate([])} />
      {error && <Notice error>{error}</Notice>}
      {candidate.length > 0 && <PreviewMappings master={master} rows={candidate} commit={() => {
        const oldId = editor === 'new' ? '' : editor.id;
        const sameId = candidate.some(row => row.id === oldId);
        update([...master.mappings.flatMap(row => row.id !== oldId ? [row] : sameId ? [] : [{ ...row, active: false }]), ...candidate]);
        setEditor(undefined); setCandidate([]); setMessage('Changes staged. Save the catalogue to publish them.');
      }} />}
    </ProfileDialog>}
    {!editor && candidate.length > 0 && <PreviewMappings master={master} rows={candidate} commit={() => {
      update([...master.mappings, ...candidate]); setCandidate([]); setMessage('CSV rows staged as pending verification. Save the catalogue to keep them.');
    }} />}
  </section>;
}

function PreviewMappings({ master, rows, commit }: { master: AcademicMaster; rows: AcademicPath[]; commit: () => void }) {
  return <section className="ojt-panel"><h3>Preview {rows.length} mappings</h3>
    <ul>{rows.map(row => <li key={row.id}>{describe(master, row).join(' · ')} · {row.active ? 'Active' :
      row.verificationStatus === 'verified' ? 'Verified, inactive' : 'Pending verification'}</li>)}</ul>
    <button type="button" className="primary" onClick={commit}>Stage mappings</button></section>;
}

function MappingEditor({ master, previous, preview, changed }: {
  master: AcademicMaster; previous?: AcademicPath; changed: () => void;
  preview: (values: typeof blank, branches: string[], verified: boolean, active: boolean) => void;
}) {
  const [value, setValue] = useState(previous || blank);
  const [branches, setBranches] = useState(previous ? [previous.branch] : []);
  const [verified, setVerified] = useState(Boolean(previous && previous.verificationStatus !== 'pending'));
  const [active, setActive] = useState(Boolean(previous?.active));
  const available = activeAcademic(master.branches).filter(row => value.programme &&
    (row.programmeIds?.includes(value.programme) || (row.id === previous?.branch && value.programme === previous.programme)));
  function submit(event: FormEvent) { event.preventDefault(); preview(value, branches, verified, active); }
  return <form className="ojt-stack" onSubmit={submit}>
    <div className="ojt-grid">{(['campus', 'school', 'programme'] as const).map((key, index) =>
      <AcademicSelect key={key} label={labels[index]} records={master[groups[index]]} value={value[key]} required change={next => {
        setValue({ ...value, [key]: next }); if (key === 'programme') setBranches([]); changed();
      }} />)}</div>
    <fieldset><legend>Branches</legend>{!available.length && <p>No branches are configured for this programme.</p>}
      {available.map(row => <label className="ojt-check" key={row.id}><input type="checkbox" checked={branches.includes(row.id)}
        onChange={event => { setBranches(event.target.checked ? [...branches, row.id] : branches.filter(id => id !== row.id)); changed(); }} />
        {row.label}</label>)}
    </fieldset>
    <label className="ojt-check"><input type="checkbox" checked={verified} onChange={event => { setVerified(event.target.checked); changed(); }} />
      Verify the selected combinations</label>
    <label className="ojt-check"><input type="checkbox" checked={active && verified} disabled={!verified} onChange={event => {
      setActive(event.target.checked); changed();
    }} />Active</label>
    {previous && <p>Changing the combination keeps the previous mapping as inactive history.</p>}
    <button type="submit" className="secondary">Preview mappings</button>
  </form>;
}

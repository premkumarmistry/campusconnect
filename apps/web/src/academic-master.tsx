import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { doc, getDoc } from 'firebase/firestore/lite';
import seed from '../../../functions/academic-seed.json';
import { academicOptions, academicYearChoices, configuredPaths, filterAcademicPaths } from '../../../functions/academic-paths.mjs';
import type { Identity } from './firebase';

export type AcademicRecord = { id: string; label: string; active: boolean; aliases: string[]; name?: string; centre?: string; semesters?: number; programmeIds?: string[] };
export type AcademicPath = { id: string; campus: string; school: string; programme: string; branch: string; active: boolean;
  verificationStatus?: 'verified' | 'pending'; durationYears?: number; totalSemesters?: number };
export type AcademicMaster = { campuses: AcademicRecord[]; schools: AcademicRecord[]; programmes: AcademicRecord[];
  branches: AcademicRecord[]; mappings: AcademicPath[]; revision?: number };
export type AcademicGroup = 'campuses' | 'schools' | 'programmes' | 'branches';
export const academicSeed: AcademicMaster = seed;
const context = createContext({ master: academicSeed, reload: () => {} });
export const useAcademicMaster = () => useContext(context);
export const normalizeAcademic = (value?: string | null) => (value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
export function findAcademic(records: AcademicRecord[], value?: string | null) {
  const normalized = normalizeAcademic(value);
  if (!normalized) return undefined;
  const matches = records.filter(record => [record.id, record.label, ...record.aliases].some(alias => normalizeAcademic(alias) === normalized));
  return matches.length === 1 ? matches[0] : undefined;
}
export function campusId(value?: string | null, master = academicSeed) { return findAcademic(master.campuses, value)?.id || ''; }
export function campusLabel(value?: string | null, master = academicSeed) { return findAcademic(master.campuses, value)?.label || value || '—'; }
export const activeAcademic = (records: AcademicRecord[]) => records.filter(record => record.active);
export const academicYears = academicYearChoices;
export { academicOptions, filterAcademicPaths, configuredPaths };

export function AcademicMasterProvider({ identity, children }: { identity: Identity | null; children: ReactNode }) {
  const [master, setMaster] = useState<AcademicMaster>(academicSeed);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!identity) return;
    let active = true;
    const refresh = () => void getDoc(doc(identity.db, 'academicMaster', 'catalog')).then(doc => {
      if (active && doc.exists()) setMaster(doc.data() as AcademicMaster);
    }).catch(() => {});
    refresh();
    window.addEventListener('focus', refresh);
    const timer = window.setInterval(refresh, 60000);
    return () => { active = false; window.removeEventListener('focus', refresh); window.clearInterval(timer); };
  }, [identity, revision]);
  return <context.Provider value={{ master, reload: () => setRevision(value => value + 1) }}>{children}</context.Provider>;
}

export function AcademicSelect({ label, records, value, change, required = false, name, disabled = false, placeholder = 'Select' }: {
  label: string; records: AcademicRecord[]; value: string; change?: (value: string) => void; name?: string;
  required?: boolean; disabled?: boolean; placeholder?: string;
}) {
  return <label>{label}<select name={name} value={value} onChange={event => change?.(event.target.value)} required={required} disabled={disabled}>
    <option value="">{placeholder}</option>{activeAcademic(records).map(record => <option key={record.id} value={record.id}>{record.label}</option>)}
  </select></label>;
}

type Selection = { campus: string; school: string; programme: string; branch: string; year: string; semester: string };
type Existing = { campus?: string; campusId?: string; schoolId?: string; programmeId?: string; program?: string; branchId?: string; branch?: string;
  semester?: number; academicYear?: number };
export function AcademicPathPicker({ existing, verifiedBranch }: { existing?: Existing | null; verifiedBranch?: string }) {
  const { master } = useAcademicMaster();
  const [selection, setSelection] = useState<Partial<Selection>>({});
  const current = {
    campus: campusId(existing?.campusId || existing?.campus, master),
    school: findAcademic(master.schools, existing?.schoolId)?.id || '',
    programme: findAcademic(master.programmes, existing?.programmeId || existing?.program)?.id || '',
    branch: findAcademic(master.branches, existing?.branchId || existing?.branch)?.id || '',
    year: existing?.semester ? String(Math.ceil(existing.semester / 2)) : '',
    semester: existing?.semester ? String(existing.semester) : '', ...selection,
  };
  const paths = configuredPaths(master);
  const campusPaths = current.campus ? filterAcademicPaths(master, { campus: current.campus }) : [];
  const schools = current.campus ? academicOptions(master, 'school', { campus: current.campus }) : [];
  const programmes = current.campus && current.school ? academicOptions(master, 'programme', { campus: current.campus, school: current.school }) : [];
  const branches = current.campus && current.school && current.programme ?
    academicOptions(master, 'branch', { campus: current.campus, school: current.school, programme: current.programme }) : [];
  const duration = programmes.find(item => item.id === current.programme)?.semesters || 0;
  const change = (field: keyof Selection, value: string) => {
    const order = ['campus', 'school', 'programme', 'branch', 'year', 'semester'] as const;
    setSelection(Object.fromEntries(order.map((key, index) => [key,
      key === field ? value : index > order.indexOf(field) ? '' : current[key]])));
  };
  const semesters = [Number(current.year) * 2 - 1, Number(current.year) * 2].filter(semester => semester > 0 && semester <= duration);
  // Before the first approved curriculum mapping, an existing or TNP-imported branch can
  // be retained as recorded. This never creates a school or branch mapping.
  if (!paths.length && verifiedBranch) {
    const legacyDuration = master.programmes.find(item => item.active && item.id === current.programme)?.semesters || 0;
    return <>
      <AcademicSelect label="Campus" name="campus" records={master.campuses} value={current.campus} required change={value => change('campus', value)} />
      <AcademicSelect label="Programme" name="programmeId" records={master.programmes} value={current.programme}
        required disabled={!current.campus} change={value => change('programme', value)} />
      <label>Branch on file<select name="legacyBranch" defaultValue={verifiedBranch}><option value={verifiedBranch}>{verifiedBranch}</option></select></label>
      <label>Academic year<select name="academicYear" value={current.year} required disabled={!current.programme} onChange={event => change('year', event.target.value)}>
        <option value="">Select year of study</option>{academicYears(legacyDuration).map(year => <option key={year} value={year}>Year {year}</option>)}</select></label>
      <label>Semester<select name="semester" value={current.semester} required disabled={!current.year} onChange={event => change('semester', event.target.value)}>
        <option value="">Select semester</option>{[Number(current.year) * 2 - 1, Number(current.year) * 2]
          .filter(value => value > 0 && value <= legacyDuration).map(value => <option key={value} value={value}>Semester {value}</option>)}</select></label>
      <p role="status">Your branch on file can be kept while the university configures its school and programme mappings.</p>
    </>;
  }
  return <>
    <AcademicSelect label="Campus" name="campus" records={master.campuses} value={current.campus} required change={value => change('campus', value)} />
    <AcademicSelect label="School" name="schoolId" records={schools}
      value={current.school} required disabled={!current.campus} change={value => change('school', value)} />
    <AcademicSelect label="Programme" name="programmeId" records={programmes} value={current.programme}
      required disabled={!current.school} change={value => change('programme', value)} />
    <AcademicSelect label="Branch or specialization" name="branchId" records={branches}
      value={current.branch} required disabled={!current.programme} change={value => change('branch', value)} />
    <label>Academic year<select name="academicYear" value={current.year} required disabled={!current.branch} onChange={event => change('year', event.target.value)}>
      <option value="">Select year of study</option>{academicYears(duration).map(year => <option key={year} value={year}>Year {year}</option>)}</select></label>
    <label>Semester<select name="semester" value={current.semester} required disabled={!current.year} onChange={event => change('semester', event.target.value)}>
      <option value="">Select semester</option>{semesters.map(number => <option key={number} value={number}>Semester {number}</option>)}</select></label>
    {current.campus && !campusPaths.length && <p role="status">Academic mappings are pending for this campus. Contact the university office to complete your profile.</p>}
    {current.campus && current.programme && !branches.length && <p role="status">No branches are configured for this campus and programme.</p>}
  </>;
}

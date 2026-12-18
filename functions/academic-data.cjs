const seed = require('./academic-seed.json');
const { configuredPaths } = require('./academic-paths.mjs');
const groups = ['campuses', 'schools', 'programmes', 'branches'];
const clean = (value, max = 120) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const normalizeAcademic = value => clean(value).toLowerCase().replace(/[^a-z0-9]/g, '');
const academicDocument = db => db.collection('academicMaster').doc('catalog');

function matchingRecords(entries, value) {
  const key = normalizeAcademic(value);
  if (!key) return [];
  return entries.filter(entry => [entry.id, entry.label, ...entry.aliases].some(alias => normalizeAcademic(alias) === key));
}

function lookup(entries, value) {
  const matches = matchingRecords(entries, value);
  return matches.length === 1 ? matches[0] : undefined;
}

function canonicalCampus(value, master = seed) {
  return lookup(master.campuses, value)?.id || '';
}

async function readAcademicMaster(db) {
  return (await academicDocument(db).get()).data() || seed;
}

function resolveAcademics(profile, master = seed) {
  const campus = lookup(master.campuses, profile.campusId || profile.campus);
  const programme = lookup(master.programmes, profile.programmeId || profile.program);
  const school = lookup(master.schools, profile.schoolId || profile.school);
  const eligibleBranches = master.branches.filter(record =>
    !programme || !record.programmeIds?.length || record.programmeIds.includes(programme.id));
  const branchMatches = matchingRecords(eligibleBranches, profile.branchId || profile.branch);
  const branch = branchMatches.length === 1 ? branchMatches[0] : undefined;
  const issues = [];
  const hasConflict = (entries, id, raw) => {
    const record = lookup(entries, raw);
    return Boolean(id && raw && record?.id !== id);
  };
  const campusConflict = hasConflict(master.campuses, profile.campusId, profile.campus);
  const programmeConflict = hasConflict(master.programmes, profile.programmeId, profile.program);
  const branchConflict = Boolean(profile.branchId && profile.branch && lookup(eligibleBranches, profile.branch)?.id !== profile.branchId);
  if (campusConflict) issues.push('Campus ID conflicts with the original value');
  if (programmeConflict) issues.push('Programme ID conflicts with the original value');
  if (branchConflict) issues.push('Branch ID conflicts with the original value');
  if (!campus?.active) issues.push(campus ? 'Inactive campus' : 'Unrecognized campus');
  if (!programme?.active) issues.push(programme ? 'Inactive programme' : 'Unrecognized programme');
  if (!branch?.active) issues.push(branchMatches.length > 1 ? 'Ambiguous branch alias' : branch ? 'Inactive branch' : 'Unrecognized branch');
  if ((profile.school || profile.schoolId) && !school?.active) issues.push(school ? 'Inactive school' : 'Unrecognized school');
  const paths = configuredPaths(master).filter(path => path.campus === campus?.id && path.programme === programme?.id &&
    path.branch === branch?.id && (!school || path.school === school.id));
  if (paths.length !== 1) issues.push(paths.length ? 'Ambiguous school mapping' : campus && programme && branch ?
    'No verified mapping for this academic combination' : 'Academic mapping not configured');
  const semester = profile.semester;
  const academicYear = Number.isInteger(semester) && semester > 0 && programme && semester <= programme.semesters
    ? Math.ceil(semester / 2) : undefined;
  if (!academicYear) issues.push('Unrecognized semester');
  const update = { ...(campus?.active && !campusConflict ? { campusId: campus.id } : {}),
    ...(programme?.active && !programmeConflict ? { programmeId: programme.id } : {}),
    ...(paths.length === 1 && !campusConflict && !programmeConflict && !branchConflict ? { schoolId: paths[0].school, branchId: paths[0].branch } : {}),
    ...(academicYear && !programmeConflict ? { academicYear } : {}) };
  return { update, issues };
}

module.exports = { seed, groups, clean, normalizeAcademic, academicDocument, lookup, canonicalCampus, readAcademicMaster, configuredPaths, resolveAcademics };

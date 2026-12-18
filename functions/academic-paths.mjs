export const academicDimensions = { campus: 'campuses', school: 'schools', programme: 'programmes', branch: 'branches' };
export const academicYearChoices = (semesters = 16) =>
  Array.from({ length: Math.ceil(semesters / 2) }, (_, index) => String(index + 1));

export function configuredPaths(master) {
  const active = Object.fromEntries(Object.entries(academicDimensions).map(([key, group]) =>
    [key, new Map(master[group].filter(record => record.active).map(record => [record.id, record]))]));
  return master.mappings.filter(path => {
    if (!path.active || (path.verificationStatus && path.verificationStatus !== 'verified')) return false;
    if (!Object.keys(academicDimensions).every(key => active[key].has(path[key]))) return false;
    const branch = active.branch.get(path.branch);
    return !branch.programmeIds?.length || branch.programmeIds.includes(path.programme);
  });
}

function accepts(filter, value) {
  return Array.isArray(filter) ? !filter.length || filter.includes(value) : !filter || filter === value;
}

export function filterAcademicPaths(master, filters = {}) {
  return configuredPaths(master).filter(path =>
    Object.keys(academicDimensions).every(key => accepts(filters[key], path[key])) &&
    (!filters.year || academicYearChoices(master.programmes.find(row => row.id === path.programme)?.semesters || 0).includes(String(filters.year))));
}

export function academicOptions(master, dimension, filters = {}) {
  const ids = new Set(filterAcademicPaths(master, filters).map(path => path[dimension]));
  return master[academicDimensions[dimension]].filter(record => ids.has(record.id));
}

export function validAcademicTarget(master, target) {
  const constrained = Object.values(target).some(value => Array.isArray(value) ? value.length : Boolean(value));
  return !constrained || filterAcademicPaths(master, target).length > 0;
}

export function retainAcademicTarget(master, target, changed, value) {
  const next = { ...target, [changed]: value };
  const order = ['campus', 'school', 'programme', 'branch', 'year'];
  const start = order.indexOf(changed);
  const parents = {};
  for (const [index, field] of order.entries()) {
    if (index > start && next[field] && !validAcademicTarget(master, { ...parents, [field]: next[field] })) next[field] = '';
    if (next[field]) parents[field] = next[field];
  }
  return next;
}

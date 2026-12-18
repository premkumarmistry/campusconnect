const { test } = require('node:test');
const assert = require('node:assert/strict');
const { canonicalCampus, resolveAcademics, seed } = require('./academic-data.cjs');

test('Pune aliases resolve to PUNE, while the retired centres retain separate IDs', () => {
  for (const name of ['Pune', 'Pimple Gurav', ' PUNE – Pimple Gurav ']) assert.equal(canonicalCampus(name), 'PUNE');
  assert.equal(canonicalCampus('Pune Aundh'), 'PUNE_AUNDH');
  assert.equal(canonicalCampus('Pune NIBM'), 'PUNE_NIBM');
  assert.equal(canonicalCampus('Mumbai'), '');
  assert.deepEqual(seed.campuses.filter(row => row.active).map(row => row.id),
    ['PUNE', 'KHARGHAR', 'THANE', 'NAGPUR', 'ELPHINSTONE']);
});

test('migration preserves original values and never guesses an unknown centre or school', () => {
  const existing = { campus: 'Pimple Gurav', program: 'M.Tech', branch: 'Unknown branch', semester: 2 };
  const migration = resolveAcademics(existing);
  assert.deepEqual(migration.update, { campusId: 'PUNE', programmeId: 'MTech', academicYear: 1 });
  assert(migration.issues.includes('Unrecognized branch'));
  assert(migration.issues.includes('Academic mapping not configured'));
  assert.equal(existing.campus, 'Pimple Gurav');
  assert.equal(resolveAcademics({ ...existing, campus: 'Pune NIBM' }).update.campusId, undefined);
  assert.equal(resolveAcademics({ ...existing, campusId: 'NAGPUR' }).update.campusId, undefined);
});

test('only a single active curriculum mapping assigns a school and branch', () => {
  const existing = { campus: 'Pune', program: 'BTech', branch: 'Example', semester: 3 };
  const campus = 'PUNE', school = 'SCHOOL', programme = 'BTech', branch = 'BRANCH';
  const master = { ...seed, schools: [{ id: school, label: 'School', active: true, aliases: [] }],
    branches: [{ id: branch, label: 'Example', active: true, aliases: [] }],
    mappings: [{ id: 'example', campus, school, programme, branch, active: true }] };
  assert.deepEqual(resolveAcademics(existing, master), {
    update: { campusId: campus, programmeId: programme, schoolId: school, branchId: branch, academicYear: 2 },
    issues: [],
  });
  master.mappings[0].active = false;
  assert.equal(resolveAcademics(existing, master).update.schoolId, undefined);
});

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { academicOptions, retainAcademicTarget, validAcademicTarget } = require('./academic-paths.mjs');
const { initializeUniversityCatalogue } = require('./academic-university.cjs');
const { seed, resolveAcademics } = require('./academic-data.cjs');

const programmes = { ...seed, schools: [{ id: 'btech_mtech', label: 'Existing school', aliases: [], active: true }],
  branches: [{ id: 'mtech_dsai', label: 'Data Science and Artificial Intelligence', aliases: [], active: true }],
  mappings: [{ id: 'PUNE~btech_mtech~MTech~mtech_dsai', campus: 'PUNE', school: 'btech_mtech', programme: 'MTech', branch: 'mtech_dsai', active: true }] };
const result = initializeUniversityCatalogue(programmes);
const master = result.catalog;
const ids = rows => rows.map(row => row.id);

test('branch availability comes from the selected campus and programme, including wildcards', () => {
  assert.deepEqual(ids(academicOptions(master, 'branch', { campus: 'PUNE', programme: 'MTech' })), ['mtech_dsai']);
  assert.deepEqual(ids(academicOptions(master, 'branch', { campus: 'THANE', programme: 'BTech' })), []);
  assert.deepEqual(ids(academicOptions(master, 'branch', { campus: '', programme: 'MTech' })), ['mtech_dsai']);
  assert.deepEqual(ids(academicOptions(master, 'branch', { campus: 'PUNE', programme: '' })), ['mtech_dsai']);
  assert.deepEqual(ids(academicOptions(master, 'branch')), ['mtech_dsai']);
  assert.equal(validAcademicTarget(master, {}), true);
  assert.equal(validAcademicTarget(master, { campus: 'THANE', programme: 'BTech', branch: 'mtech_dsai' }), false);
  assert.equal(validAcademicTarget(master, { programme: 'MTech', year: '3' }), false);
});

test('changing campus or programme clears incompatible branch and academic year', () => {
  const selected = { campus: 'PUNE', programme: 'MTech', branch: 'mtech_dsai', year: '2' };
  assert.deepEqual(retainAcademicTarget(master, selected, 'campus', 'THANE'),
    { campus: 'THANE', programme: '', branch: '', year: '' });
  assert.deepEqual(retainAcademicTarget(master, selected, 'programme', 'BTech'),
    { campus: 'PUNE', programme: 'BTech', branch: '', year: '' });
  assert.deepEqual(retainAcademicTarget(master, selected, 'campus', ''), { ...selected, campus: '' });
});

test('verification excludes pending or mismatched paths but preserves their records', () => {
  const wrong = { ...master.mappings[0], programme: 'BTech', campus: 'THANE' };
  const pending = { ...master.mappings[0], verificationStatus: 'pending' };
  assert.deepEqual(academicOptions({ ...master, mappings: [wrong, pending] }, 'branch'), []);
});

test('initializer adds catalogue entries without duplicating or overwriting historical records', () => {
  assert.equal(master.schools.length, 4);
  assert.equal(master.mappings.length, 1);
  assert.equal(master.schools.find(row => row.id === 'btech_mtech').label, 'Existing school');
  const second = initializeUniversityCatalogue(master);
  assert.equal(second.missing.length, 0);
  assert.deepEqual(second.catalog, master);
  const old = { campus: 'Pimple Gurav', program: 'M Tech', branch: 'Data Science & AI', semester: 2 };
  assert.equal(resolveAcademics(old, master).update.branchId, 'mtech_dsai');
  assert.equal(resolveAcademics({ ...old, campus: 'Thane' }, master).update.branchId, undefined);
});

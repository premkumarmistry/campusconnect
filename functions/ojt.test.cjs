const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
class TestError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const context = { exports: {}, require: name => name === 'firebase-functions/v2/https'
  ? { onCall: (_, handler) => handler, HttpsError: TestError } : name === './academic-data.cjs' ? require(name) : {} };
runInNewContext(readFileSync(require.resolve('./ojt.cjs'), 'utf8'), context);
const { blockAt, matching, submission, campaignInput } = context.exports;
const cohort = { campuses: ['Thane'], departments: ['CSE'], specializations: [], batches: ['2027'],
  students: [], programs: [{ program: 'BTech', semester: 8 }, { program: 'MTech', semester: 2 }, { program: 'MTech', semester: 4 }] };
const profile = { campus: 'Thane', branch: 'CSE', batch: 2027, program: 'BTech', semester: 8 };
const now = Date.parse('2027-01-03T10:00:00Z');
const day = 86400000;
const policy = { state: 'Active', mode: 'Mandatory', restrictJobs: true, opens: now - day, deadline: now + day,
  verify: false, pendingPolicy: 'never', pendingDays: 7, status: 'Not Submitted', correctionBlocks: false };
const required = { requiredFields: ['end'], requiredDocs: ['offer'] };

test('program and semester targets stay paired, with branch, campus, batch and explicit UID constraints', () => {
  const campaign = { target: cohort };
  assert.equal(matching(campaign, profile, 'student-1'), true);
  assert.equal(matching(campaign, { ...profile, program: 'MTech', semester: 4 }, 'student-2'), true);
  assert.equal(matching(campaign, { ...profile, semester: 4 }, 'student-3'), false);
  assert.equal(matching(campaign, { ...profile, campus: 'Pune' }, 'student-4'), false);
  assert.equal(matching(campaign, { ...profile, batch: 2028 }, 'student-4'), false);
  assert.equal(matching({ target: { ...cohort, students: ['student-3'] } }, profile, 'student-1'), false);
});

test('mandatory obligations respect activation, deadline, exemption and satisfying submission', () => {
  assert.equal(blockAt(policy, now), policy.opens);
  assert.equal(blockAt({ ...policy, mode: 'Mandatory after deadline' }, now), policy.deadline);
  assert.equal(blockAt({ ...policy, mode: 'Reminder' }, now), null);
  assert.equal(blockAt({ ...policy, state: 'Paused' }, now), null);
  assert.equal(blockAt({ ...policy, state: 'Closed' }, now), null);
  assert.equal(blockAt({ ...policy, assigned: false }, now), null);
  assert.equal(blockAt({ ...policy, status: 'Submitted', pending: false }, now), null);
  assert.equal(blockAt({ ...policy, status: 'Submitted', pending: false, verify: true }, now), policy.opens);
  assert.equal(blockAt({ ...policy, status: 'Approved', pending: false, verify: true }, now), null);
  assert.equal(blockAt({ ...policy, exemptUntil: now + 3 * day }, now), now + 3 * day);
});

test('pending declarations have distinct always, temporary and never policies', () => {
  const started = { ...policy, status: 'Submitted', submitted: now, pending: true };
  assert.equal(blockAt(started, now), policy.opens);
  assert.equal(blockAt({ ...started, pendingPolicy: 'always' }, now), null);
  assert.equal(blockAt({ ...started, pendingPolicy: 'temporary' }, now), now + 7 * day);
});

test('individual forced corrections and concurrent requirements retain enforcement', () => {
  const correction = { ...policy, status: 'Correction Required' };
  assert.equal(blockAt(correction, now), null);
  assert.equal(blockAt({ ...correction, force: true }, now), policy.opens);
  assert.equal(blockAt({ ...correction, correctionBlocks: true }, now), policy.opens);
  const remaining = [
    blockAt({ ...policy, status: 'Approved' }, now),
    blockAt({ ...policy, mode: 'Mandatory after deadline' }, now),
    blockAt({ ...policy, status: 'Correction Required', force: true }, now),
  ].filter(value => value !== null);
  assert.equal(Math.min(...remaining), policy.opens);
});

test('pending and college offer declarations require neither company nor offer letter', () => {
  for (const availability of ['Searching', 'College offer pending']) {
    const result = submission(required, { availability, declaration: true }, {}, true);
    assert.equal(result.pending, true);
    assert.equal(result.values.company, undefined);
  }
  assert.throws(() => submission(required, { availability: 'Other', declaration: true }, {}, true), { code: 'invalid-argument' });
});

test('final confirmation validates dates, declaration and actual PDF metadata', () => {
  const valid = { availability: 'Confirmed', company: 'Company', position: 'Trainee', start: '2027-01-01', end: '2027-01-05', declaration: true };
  assert.throws(() => submission(required, { ...valid, end: '2026-12-31' }, {}, true), { code: 'invalid-argument' });
  assert.throws(() => submission(required, { ...valid, end: '2027-02-30' }, {}, true), { code: 'invalid-argument' });
  assert.throws(() => submission(required, valid, {}, true), { code: 'failed-precondition' });
  assert.throws(() => submission(required, { ...valid, declaration: false }, { offer: { id: 'pdf' } }, true), { code: 'invalid-argument' });
  assert.equal(submission(required, valid, { offer: { id: 'pdf' } }, true).duration, 5);
});

test('campaign deadlines are applied at midnight India time', () => {
  const result = campaignInput({ ...policy, title: 'Example', year: '2026–27', openDate: '2027-01-01', deadlineDate: '2027-01-03', target: cohort });
  assert.equal(result.deadline, Date.parse('2027-01-03T18:30:00Z'));
  assert.equal(result.opens, Date.parse('2026-12-31T18:30:00Z'));
});

function callableFixture() {
  const records = new Map();
  const files = new Map();
  const storage = { fail: false, reads: 0 };
  const member = id => ({ active: true, email: id + '@example.test', collegeId: 'campus', role: 'student' });
  for (const id of ['one', 'two']) records.set('memberships/' + id, member(id));
  records.set('memberships/admin', { ...member('admin'), role: 'admin' });
  const root = 'colleges/campus/';
  records.set(root + 'ojtCampaigns/cohort', { ...policy, maxMb: 1, allowEdit: false, requiredFields: ['end'], requiredDocs: ['offer'] });
  records.set(root + 'ojtAssignments/cohort~one', { uid: 'one', campaign: 'cohort', assigned: true, status: 'Not Submitted' });
  records.set(root + 'ojtAssignments/cohort~two', { uid: 'two', campaign: 'cohort', assigned: true, status: 'Draft',
    documents: { offer: { id: 'private-two', name: 'private.pdf' } } });
  files.set('ojt/campus/cohort/two/private-two.pdf', Buffer.from('private'));
  let sequence = 0;
  const reference = (path, predicates = [], cap = Infinity) => ({
    path,
    id: path.split('/').at(-1),
    collection: name => reference(path + '/' + name),
    doc: name => reference(path + '/' + (name || 'auto-' + ++sequence)),
    where: (field, _, value) => reference(path, [...predicates, row => row[field] === value], cap),
    limit: count => reference(path, predicates, count),
    get: async function () {
      const value = records.get(path);
      if (!path.includes('/')) {
        const paths = [...records].filter(([key, row]) => key.startsWith(path + '/') &&
          key.split('/').length === 2 && predicates.every(matches => matches(row))).slice(0, cap);
        const docs = await Promise.all(paths.map(([key]) => reference(key).get()));
        return { size: docs.length, docs };
      }
      return { id: this.id, exists: Boolean(value), data: () => value, get: field => value?.[field], ref: this };
    },
  });
  const database = {
    collection: reference,
    getAll: (...refs) => Promise.all(refs.map(ref => ref.get())),
    runTransaction: async work => {
      const writes = [];
      const result = await work({
        get: ref => ref.get(),
        update: (ref, value) => writes.push(() => records.set(ref.path, { ...records.get(ref.path), ...value })),
        set: (ref, value) => writes.push(() => records.set(ref.path, value)),
        create: (ref, value) => writes.push(() => records.set(ref.path, value)),
        delete: ref => writes.push(() => records.delete(ref.path)),
      });
      for (const write of writes) write();
      return result;
    },
  };
  const mocks = {
    'firebase-admin/app': { getApp: () => ({}) },
    'firebase-admin/firestore': { getFirestore: () => database, FieldValue: { serverTimestamp: () => ({}) } },
    'firebase-admin/storage': { getStorage: () => ({ bucket: () => ({ file: path => ({
      save: async bytes => { if (storage.fail) throw Error('Storage unavailable'); files.set(path, bytes); },
      download: async () => { storage.reads++; return [files.get(path)]; },
      delete: async () => files.delete(path),
    }) }) }) },
    'firebase-functions/v2/https': { onCall: (_, handler) => handler, HttpsError: TestError },
    './user-access.cjs': { authorization: admin => () => admin },
  };
  const scope = { exports: {}, process: { env: {} }, Buffer, Date: class extends Date { static now() { return now; } },
    require: name => mocks[name] ?? require(name) };
  runInNewContext(readFileSync(require.resolve('./ojt.cjs'), 'utf8'), scope);
  return { records, files, storage, root, call: (uid, action, data = {}) => scope.exports.ojtManagement({
    auth: uid ? { uid, token: { email_verified: true, email: uid + '@example.test' } } : undefined,
    data: { action, campaignId: 'cohort', ...data },
  }) };
}
const validPdf = Buffer.from('%PDF-1.7\n%%EOF\n').toString('base64');

test('approval clears pending OJT and reconciliation preserves other campaign restrictions', async () => {
  assert.equal(blockAt({ ...policy, status: 'Approved', pending: true }, now), null);
  const { call, records, root } = callableFixture();
  const gate = root + 'ojtGates/one';
  records.set(root + 'ojtAssignments/cohort~one', { uid: 'one', status: 'Approved' });
  records.set(root + 'ojtAssignments/other~one', { uid: 'one', status: 'Submitted' });
  records.set(gate, { jobMode: 'automatic', entries: { cohort: now - 20, other: now - 10 }, blockedAt: now - 20 });
  assert.equal((await call('one', 'reconcileApproved')).changed, true);
  assert.equal(records.get(gate).blockedAt, now - 10);
  assert.equal(records.get(gate).entries.cohort, undefined);
  assert.equal((await call('one', 'reconcileApproved')).changed, false);
  await assert.rejects(call('admin', 'reconcileApproved'), { code: 'permission-denied' });
});

test('Job Portal overrides persist independently and only administrators can set them', async () => {
  const { call, records, root } = callableFixture();
  const gate = root + 'ojtGates/one';
  const assignment = root + 'ojtAssignments/cohort~one';
  const eventPath = root + 'jobPortalAccess/one/changes/';
  const row = records.get(assignment);
  records.set(gate, { blockedAt: policy.opens, entries: { cohort: policy.opens } });
  await assert.rejects(call('one', 'jobAccess', { uid: 'one', mode: 'granted', confirm: true }), { code: 'permission-denied' });
  await assert.rejects(call('admin', 'jobAccess', { uid: 'one', mode: 'restricted', confirm: true }), { code: 'invalid-argument' });
  const input = { uid: 'one', mode: 'granted', confirm: true, remark: 'Private review rationale' };
  await call('admin', 'jobAccess', input);
  await call('admin', 'jobAccess', input);
  assert.equal(records.get(gate).jobMode, 'granted');
  assert.equal(records.get(gate).blockedAt, policy.opens);
  assert.equal(records.get(gate).reason, undefined);
  assert.equal(records.get(assignment), row);
  const events = [...records].filter(([path]) => path.startsWith(eventPath));
  assert.equal(events.length, 1);
  assert.equal(events[0][1].reason, input.remark);
  assert.equal(events[0][1].previous, 'automatic');
  assert.equal(events[0][1].source, 'individual');
  await call('admin', 'bulk', { confirm: true, students: ['one'], operation: 'reminder', remark: 'OJT details still required' });
  assert.equal(records.get(gate).jobMode, 'granted');
  assert.equal(records.get(assignment).status, row.status);
  assert.equal(records.get(assignment).training, row.training);
  const beforeRevoke = records.get(assignment);

  const result = await call('admin', 'bulk', { confirm: true, students: ['one', 'two', 'missing'], operation: 'revoke', remark: 'Review required' });
  assert.equal(result.succeeded, 2);
  assert.equal(result.failed, 1);
  assert.match(result.failures[0].message, /unavailable/);
  assert.equal(records.get(gate).jobMode, 'restricted');
  assert.equal(records.get(root + 'ojtGates/two').jobMode, 'restricted');
  assert.equal(records.get(assignment), beforeRevoke);
  await call('admin', 'bulk', { confirm: true, students: ['one', 'two'], operation: 'grant' });
  assert.equal(records.get(root + 'ojtGates/two').jobMode, 'granted');
  await call('admin', 'jobAccess', { ...input, mode: 'restricted', remark: 'Individual review required' });
  assert.equal(records.get(gate).jobMode, 'restricted');
  await call('admin', 'jobAccess', { ...input, mode: 'automatic' });
  assert.equal(records.get(gate).jobMode, 'automatic');
  assert.equal(records.get(gate).blockedAt, policy.opens);
});

test('effective access gives manual restriction and grant priority over automatic campaign deadlines', () => {
  const { jobPortalRestricted } = require('./job-portal-access.cjs');
  assert.equal(jobPortalRestricted(undefined, now), false);
  assert.equal(jobPortalRestricted({ jobMode: 'restricted', blockedAt: null }, now), true);
  assert.equal(jobPortalRestricted({ jobMode: 'granted', blockedAt: now - 1 }, now), false);
  assert.equal(jobPortalRestricted({ jobMode: 'automatic', blockedAt: now - 1 }, now), true);
  assert.equal(jobPortalRestricted({ blockedAt: now + 1 }, now), false);
});

test('cohort dropdown options use the active student roster and require institution access', async () => {
  const { call, records } = callableFixture();
  records.set('students/one', { name: 'Student One', branch: 'Software', department: 'Computing', campus: 'Thane',
    eligibilityNumber: 'private-id', batch: 2027, program: 'BTech', semester: 8 });
  records.set('memberships/other', { active: true, collegeId: 'another-campus', role: 'student' });
  await assert.rejects(call('one', 'cohortOptions'), { code: 'permission-denied' });
  const { rows } = await call('admin', 'cohortOptions');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].department, 'Computing');
  assert.equal(rows[0].specialization, 'Software');
  assert.equal(rows[0].email, 'one@example.test');
  assert.equal(rows[0].eligibilityNumber, undefined);
  assert.equal(rows[1].name, 'two@example.test');
});

test('callable PDF operations stay private and replacement/removal update metadata and storage', async () => {
  const { call, storage, records, files, root } = callableFixture();
  await assert.rejects(call(null, 'file', { uid: 'two', kind: 'offer' }), { code: 'unauthenticated' });
  await assert.rejects(call('one', 'file', { uid: 'two', kind: 'offer' }), { code: 'not-found' });
  assert.equal(storage.reads, 0);
  await assert.rejects(call('one', 'review', { uid: 'two' }), { code: 'permission-denied' });
  await call('one', 'upload', { kind: 'offer', name: 'offer.pdf', content: validPdf });
  const path = root + 'ojtAssignments/cohort~one';
  const first = records.get(path).documents.offer.id;
  assert.equal((await call('one', 'file', { kind: 'offer' })).content, validPdf);
  await call('one', 'upload', { kind: 'offer', name: 'replacement.pdf', content: validPdf });
  const next = records.get(path).documents.offer.id;
  assert.notEqual(next, first);
  assert(!files.has('ojt/campus/cohort/one/' + first + '.pdf'));
  await call('one', 'remove', { kind: 'offer' });
  assert.equal(records.get(path).documents.offer, undefined);
  assert(!files.has('ojt/campus/cohort/one/' + next + '.pdf'));
});

test('failed uploads and rejected final submissions preserve the existing assignment', async () => {
  const { call, storage, records, root } = callableFixture();
  const path = root + 'ojtAssignments/cohort~one';
  storage.fail = true;
  await assert.rejects(call('one', 'upload', { kind: 'offer', name: 'offer.pdf', content: validPdf }), /Storage unavailable/);
  assert.equal(records.get(path).documents, undefined);
  const form = { availability: 'Confirmed', company: 'Company', position: 'Trainee', end: '2027-01-10', declaration: true };
  await assert.rejects(call('one', 'save', { form, final: true }), { code: 'failed-precondition' });
  assert.equal(records.get(path).status, 'Not Submitted');
  await call('one', 'save', { form: { availability: 'Searching', declaration: true }, final: true });
  assert.equal(records.get(path).status, 'Submitted');
  assert.equal(records.get(root + 'ojtGates/one').blockedAt, policy.opens);
});


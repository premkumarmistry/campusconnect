const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

function fixture() {
  const docs = new Map();
  const files = new Map();
  const now = { toMillis: () => 1700000000000 };
  const snapshot = key => ({
    id: key.split('/').at(-1),
    exists: docs.has(key),
    data: () => docs.get(key),
    get: field => docs.get(key)?.[field],
  });
  const write = (ref, value, merge = false) =>
    docs.set(ref.path, merge ? { ...docs.get(ref.path), ...value } : value);
  let seq = 0;
  function ref(path) {
    const query = (condition = () => true, limit = Infinity) => ({
      limit: value => query(condition, value),
      get: async () => ({ docs: [...docs.keys()].filter(key => key.startsWith(path + '/') &&
        !key.slice(path.length + 1).includes('/') && condition(docs.get(key))).slice(0, limit).map(snapshot) }),
    });
    const instance = {
      path, id: path.split('/').at(-1), doc: (key = 'doc' + ++seq) => ref(path + '/' + key),
      collection: key => ref(path + '/' + key),
      get: async () => snapshot(path),
      add: async value => write(instance.doc(), value),
      orderBy: () => query(),
      where: (field, _, value) => query(row => row[field] === value),
      limit: value => query(undefined, value),
    };
    return instance;
  }
  const db = {
    collection: ref,
    getAll: async (...refs) => refs.filter(item => item.path).map(item => snapshot(item.path)),
    runTransaction: async work => {
      const ops = [];
      const result = await work({
        get: async item => snapshot(item.path),
        set: (item, value, options) => ops.push(() => write(item, value, options?.merge)),
        create: (item, value) => ops.push(() => { if (docs.has(item.path)) throw Error('Document exists'); write(item, value); }),
        update: (item, value) => ops.push(() => write(item, value, true)),
        delete: item => ops.push(() => docs.delete(item.path)),
      });
      for (const op of ops) op();
      return result;
    },
  };
  class TestError extends Error {
    constructor(code, message) { super(message); this.code = code; }
  }
  const mocks = {
    'firebase-admin/app': { initializeApp: () => ({}) },
    'firebase-admin/firestore': { getFirestore: () => db, FieldValue: { serverTimestamp: () => now } },
    'firebase-admin/storage': { getStorage: () => ({ bucket: () => ({
      file: key => ({
        save: async bytes => files.set(key, bytes),
        download: async () => [files.get(key)],
        delete: async () => files.delete(key),
      }),
    }) }) },
    'firebase-functions/v2/https': { onCall: (_, handler) => handler, HttpsError: TestError },
    'firebase-functions/params': { defineString: (_, settings) => ({ value: () => settings?.default }) },
    jszip: class {},
    './user-access.cjs': {},
    './campus-assistant.cjs': {},
    './ojt.cjs': {},
    './academic-master.cjs': {},
  };
  const context = { exports: {}, Buffer, console, require: name => mocks[name] ?? require(name) };
  runInNewContext(readFileSync(require.resolve('./index.cjs'), 'utf8'), context);
  const bank = context.exports.careerBank;
  function member(uid, role, collegeId = 'campus', roleId) {
    docs.set('memberships/' + uid, { active: true, role, collegeId, roleId, email: uid + '@campus.test' });
    return (action, data) => bank({ auth: { uid, token: { email_verified: true, email: uid + '@campus.test' } }, data: { ...data, action } });
  }
  return { docs, files, bank, member };
}

const pdf = Buffer.from('%PDF-1.7\n%%EOF\n').toString('base64');

test('resume drafts remain private and publications lock the reviewed PDF version', async () => {
  const { docs, member } = fixture();
  const student = member('student', 'student');
  const admin = member('admin', 'admin');
  const other = member('other', 'admin');
  const profile = 'colleges/campus/careerProfiles/student';
  docs.set(profile, { consent: true });
  await student('upload', { title: 'Initial', filename: 'initial.pdf', content: pdf, makePrimary: true });
  const version = docs.get(profile).primary;
  const content = { annotations: [{ id: 'pin-1', type: 'pin', page: 2, points: [[.2, .4]], text: 'Clarify this result.' }],
    feedback: { summary: 'Add evidence.' } };
  const input = { student: 'student', version, content, revision: 0 };
  await assert.rejects(student('reviewDraft', input), { code: 'permission-denied' });
  await admin('reviewDraft', input);
  const pending = await student('reviewRead', { version });
  assert.equal(pending.draft, undefined);
  assert.equal(pending.history.length, 0);
  await assert.rejects(other('reviewDraft', { ...input, revision: 1 }), { code: 'failed-precondition' });
  await assert.rejects(admin('reviewPublish', { ...input, outcome: 'Revision Required', requestId: 'review-one' }), { code: 'aborted' });
  const publication = { ...input, revision: 1, outcome: 'Revision Required', requestId: 'review-one' };
  await admin('reviewPublish', publication);
  await admin('reviewPublish', publication);
  const result = await student('reviewRead', { version });
  assert.equal(result.status, 'Revision Required');
  assert.equal(result.history.length, 1);
  assert.equal(result.history[0].annotations[0].points[0].x, .2);
  await assert.rejects(student('remove', { id: version }), { code: 'failed-precondition' });
  await assert.rejects(student('upload', { title: 'Replacement', filename: 'replace.pdf', content: pdf, replace: version }),
    { code: 'failed-precondition' });
  await student('upload', { title: 'Revision', filename: 'revision.pdf', content: pdf, makePrimary: true });
  assert.notEqual(docs.get(profile).primary, version);
  assert.equal((await student('reviewRead', { version })).history.length, 1);
  assert.equal((await student('reviewRead', { version: docs.get(profile).primary })).history.length, 0);
});

test('template publication applies to the intended campus and returns the original file', async () => {
  const { docs, member } = fixture();
  const admin = member('admin', 'admin');
  const student = member('student', 'student');
  const { seed } = require('./academic-data.cjs');
  docs.set('academicMaster/catalog', { ...seed, schools: [{ id: 'SCI', label: 'Science', active: true, aliases: [] }],
    branches: [{ id: 'CT', label: 'Computer Technology', active: true, aliases: [], programmeIds: ['BTech'] }],
    mappings: [{ id: 'THANE~SCI~BTech~CT', campus: 'THANE', school: 'SCI', programme: 'BTech', branch: 'CT', active: true }] });
  docs.set('students/student', { campus: 'Thane' });
  const template = { title: 'Standard', state: 'Draft', campus: 'Thane', editable: { name: 'template.pdf', content: pdf } };
  await assert.rejects(admin('templateSave', { template: { ...template, program: 'MTech', branch: 'CT' } }), { code: 'invalid-argument' });
  const { id } = await admin('templateSave', { template });
  assert.equal((await student('templateList')).rows.length, 0);
  await assert.rejects(student('templateFile', { id }), { code: 'not-found' });
  await admin('templateSave', { id, template: { ...template, state: 'Published', editable: undefined } });
  assert.equal((await student('templateList')).rows.length, 1);
  assert.equal((await student('templateFile', { id })).content, pdf);
  docs.set('students/student', { campus: 'Pune' });
  assert.equal((await student('templateList')).rows.length, 0);
  await assert.rejects(student('templateFile', { id }), { code: 'not-found' });
});

test('upload and share makes a new resume immediately visible to authorized TNP', async () => {
  const { docs, member } = fixture();
  const student = member('student', 'student');
  const admin = member('admin', 'admin');
  const outsider = member('outsider', 'admin', 'other');
  await student('upload', { title: 'Resume', filename: 'resume.pdf', content: pdf, shareForReview: true });
  assert.equal(docs.get('colleges/campus/careerProfiles/student').consent, true);
  assert.equal((await admin('file', { student: 'student' })).content, pdf);
  await assert.rejects(outsider('file', { student: 'student' }), { code: 'permission-denied' });
  await assert.rejects(admin('shareLegacyResume'), { code: 'permission-denied' });
});

test('verifies account, role, institution and consent before resume access', async () => {
  const { docs, bank, member } = fixture();
  const student = member('student', 'student');
  const peer = member('peer', 'student');
  const same = member('same', 'admin');
  const other = member('other', 'admin', 'other-campus');
  const staff = member('staff', 'staff', 'campus', 'placement');
  docs.set('colleges/campus/staffRoles/placement', { permissions: ['jobs'] });
  await assert.rejects(bank({ data: { action: 'self' } }), { code: 'unauthenticated' });
  await assert.rejects(staff('activity'), { code: 'permission-denied' });
  await assert.rejects(peer('directory'), { code: 'permission-denied' });
  await student('upload', { title: 'General', filename: 'resume.pdf', content: pdf });
  const career = docs.get('colleges/campus/careerProfiles/student');
  assert.equal(career.versions.length, 1);
  const id = career.primary;
  await assert.rejects(same('file', { student: 'student', id }), { code: 'permission-denied' });
  await student('save', { profile: { consent: true } });
  await assert.rejects(other('file', { student: 'student', id }), { code: 'permission-denied' });
  await assert.rejects(peer('file', { student: 'student', id }), { code: 'not-found' });
  assert.equal((await same('file', { student: 'student', id })).content, pdf);
  assert.equal([...docs].find(([key]) => key.startsWith('colleges/campus/careerExports/'))?.[1].actor, 'same');
  docs.set('colleges/campus/staffRoles/placement', { permissions: ['resumes'] });
  assert.equal((await staff('file', { student: 'student', id })).content, pdf);
  await student('save', { profile: { consent: false } });
  await assert.rejects(staff('file', { student: 'student', id }), { code: 'permission-denied' });
});

test('validates and rotates private resumes without storing file bytes in Firestore', async () => {
  const { docs, files, member } = fixture();
  const student = member('student', 'student');
  await assert.rejects(student('upload', { title: 'General', filename: 'resume.exe', content: pdf }), { code: 'invalid-argument' });
  await assert.rejects(student('upload', { title: 'General', filename: 'resume.pdf', content: 'bm90IGEgUERG' }), { code: 'invalid-argument' });
  await student('upload', { title: 'General', filename: 'resume.pdf', content: pdf });
  const key = 'colleges/campus/careerProfiles/student';
  const initial = docs.get(key).primary;
  await student('upload', { title: 'Updated', filename: 'updated.pdf', content: pdf, replace: initial });
  const current = docs.get(key);
  assert.equal(current.versions[0].version, 2);
  assert.notEqual(current.primary, initial);
  assert.equal(files.size, 1);
  assert.ok(!JSON.stringify(current).includes(pdf));
  await student('remove', { id: current.primary });
  assert.equal(files.size, 0);
  assert.equal(docs.has('students/student/careerStatus/resume'), false);
});

test('normalizes skills, preserves verified academic values and blocks unsafe links', async () => {
  const { docs, member } = fixture();
  const student = member('student', 'student');
  docs.set('students/student/careerStatus/verifiedAcademics', { cgpa: 8.5 });
  await student('save', { profile: { cgpa: 10, skills: [{ name: ' Python ' }, { name: 'python' }, { name: 'PYTHON' }] } });
  const career = docs.get('colleges/campus/careerProfiles/student');
  assert.equal(career.skills.map(item => item.name).join(','), 'Python');
  assert.equal(career.cgpa, 8.5);
  await assert.rejects(student('save', { profile: { links: [{ platform: 'Other', url: 'javascript:alert(1)' }] } }), { code: 'invalid-argument' });
});

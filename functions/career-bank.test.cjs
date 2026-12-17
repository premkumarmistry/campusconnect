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
    const instance = {
      path, doc: (key = 'doc' + ++seq) => ref(path + '/' + key),
      collection: key => ref(path + '/' + key),
      get: async () => snapshot(path),
      add: async value => write(instance.doc(), value),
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
  assert.equal(docs.get('colleges/campus/careerExports/doc1').actor, 'same');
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

const seed = require('./academic-seed.json');
const { getApp } = require('firebase-admin/app');
const { getFirestore, FieldValue, FieldPath } = require('firebase-admin/firestore');
const { onCall, HttpsError } = require('firebase-functions/v2/https');

const { groups, clean, normalizeAcademic, academicDocument: document, canonicalCampus, readAcademicMaster, configuredPaths, resolveAcademics } = require('./academic-data.cjs');
const { initializeUniversityCatalogue } = require('./academic-university.cjs');
const { academicYearChoices } = require('./academic-paths.mjs');
const fail = (code, message) => { throw new HttpsError(code, message); };

function prepareCatalog(input) {
  if (!input || groups.some(group => !Array.isArray(input[group]) || input[group].length > 150) ||
    !Array.isArray(input.mappings) || input.mappings.length > 350) fail('invalid-argument', 'Check the catalogue size and fields.');
  const catalog = {};
  for (const group of groups) {
    catalog[group] = input[group].map(record => {
      const id = clean(record?.id, 50), label = clean(record?.label);
      if (!/^[A-Za-z0-9_-]+$/.test(id) || !label) fail('invalid-argument', 'Each record needs a stable ID and display name.');
      const aliases = Array.isArray(record.aliases) ? [...new Set(record.aliases.map(value => clean(value)).filter(Boolean))].slice(0, 20) : [];
      const retired = group === 'campuses' && [id, label, record.centre, ...aliases]
        .some(value => /aundh|nibm/.test(normalizeAcademic(value)));
      const output = { id, label, aliases, active: !retired && record.active === true };
      if (group === 'branches' && Array.isArray(record.programmeIds)) {
        output.programmeIds = [...new Set(record.programmeIds)];
        if (!output.programmeIds.every(id => catalog.programmes.some(programme => programme.id === id))) {
          fail('invalid-argument', 'Branch associations must reference existing programmes.');
        }
      }
      if (group === 'campuses') Object.assign(output, { name: clean(record.name) || label, centre: clean(record.centre) });
      if (group === 'programmes') {
        if (!Number.isInteger(record.semesters) || record.semesters < 1 || record.semesters > 16) fail('invalid-argument', 'Programmes need 1–16 semesters.');
        output.semesters = record.semesters;
      }
      return output;
    });
    const keys = new Map();
    for (const record of catalog[group]) for (const value of [record.id, record.label, ...record.aliases]) {
      const key = normalizeAcademic(value);
      const others = keys.get(key) || [];
      if (!key || others.some(other => other.id !== record.id && (group !== 'branches' ||
        value === record.id || normalizeAcademic(other.id) === key || !record.programmeIds?.length || !other.programmeIds?.length ||
        record.programmeIds.some(id => other.programmeIds.includes(id))))) {
        fail('invalid-argument', 'Academic IDs and aliases must resolve uniquely within the applicable programme.');
      }
      others.push(record); keys.set(key, others);
    }
    if (new Set(catalog[group].map(record => record.id)).size !== catalog[group].length) fail('invalid-argument', 'Duplicate academic ID.');
  }
  for (const required of seed.campuses.filter(row => !row.active)) {
    const record = catalog.campuses.find(row => row.id === required.id);
    if (record?.active) fail('invalid-argument', 'Pune Aundh and Pune NIBM must remain inactive.');
    if (!record) catalog.campuses.push(required);
  }
  const pune = catalog.campuses.find(row => row.id === 'PUNE');
  if (!pune?.active || pune.name !== 'Pune' || pune.centre !== 'Pimple Gurav' || pune.label !== 'Pune – Pimple Gurav' ||
      canonicalCampus('Pimple Gurav', catalog) !== 'PUNE' || canonicalCampus('Pune', catalog) !== 'PUNE') {
    fail('invalid-argument', 'Keep the active Pune campus as PUNE, Pune – Pimple Gurav.');
  }
  if (catalog.campuses.some(row => row.active && [row.id, row.label, row.centre, ...row.aliases]
    .some(value => /aundh|nibm/.test(normalizeAcademic(value))))) fail('invalid-argument', 'Aundh and NIBM cannot be active campus options.');
  const mappingKeys = new Set();
  catalog.mappings = input.mappings.map(row => {
    const path = Object.fromEntries(['campus', 'school', 'programme', 'branch'].map((field, index) => {
      if (!catalog[groups[index]].some(entry => entry.id === row?.[field])) fail('invalid-argument', 'Mappings must reference existing records.');
      return [field, row[field]];
    }));
    const id = Object.values(path).join('~');
    if (mappingKeys.has(id)) fail('invalid-argument', 'Duplicate academic mapping.');
    mappingKeys.add(id);
    const branch = catalog.branches.find(entry => entry.id === path.branch);
    if (row.active === true && branch.programmeIds?.length && !branch.programmeIds.includes(path.programme)) {
      fail('invalid-argument', 'The branch does not belong to the selected programme.');
    }
    const totalSemesters = catalog.programmes.find(entry => entry.id === path.programme).semesters;
    const verificationStatus = row.verificationStatus === 'pending' ? 'pending' : 'verified';
    return { ...path, id, active: row.active === true && verificationStatus === 'verified', verificationStatus,
      totalSemesters, durationYears: totalSemesters / 2 };
  });
  catalog.campusAliases = Object.fromEntries(catalog.campuses.flatMap(row =>
    [row.id, row.label, ...row.aliases].map(value => [normalizeAcademic(value), row.id])));
  catalog.campusValues = Object.fromEntries(catalog.campuses.map(row => [row.id, [row.id, row.label, ...row.aliases]]));
  catalog.activeCampusIds = catalog.campuses.filter(row => row.active).map(row => row.id);
  catalog.activeCampusValues = catalog.activeCampusIds.flatMap(id => catalog.campusValues[id]);
  catalog.programmeSemesters = Object.fromEntries(catalog.programmes.filter(row => row.active).map(row => [row.id, row.semesters]));
  catalog.allProgrammeSemesters = Object.fromEntries(catalog.programmes.map(row => [row.id, row.semesters]));
  catalog.programmeYears = Object.fromEntries(catalog.programmes.map(row =>
    [row.id, academicYearChoices(row.semesters).map(year => Number(year))]));
  catalog.activePaths = configuredPaths(catalog).map(path => path.id);
  return catalog;
}

exports.academicMaster = onCall(async ({ auth, data }) => {
  if (!auth?.token.email_verified) fail('unauthenticated', 'Sign in with a verified account.');
  const db = getFirestore(getApp(), process.env.CAREER_DATABASE_ID || 'default');
  const actor = db.collection('memberships').doc(auth.uid);
  const authorize = member => {
    if (member?.active !== true || member.role !== 'admin' || member.email !== auth.token.email) fail('permission-denied', 'Administrator access is required.');
    return member.collegeId;
  };
  const college = authorize((await actor.get()).data());
  if (['initializePreview', 'initializeApply'].includes(data?.action)) {
    if (data.action === 'initializePreview') {
      const current = await readAcademicMaster(db);
      const { catalog, ...summary } = initializeUniversityCatalogue(current);
      return { ...summary, revision: current.revision || 0 };
    }
    if (data.confirm !== true) fail('invalid-argument', 'Confirm catalogue initialization.');
    return db.runTransaction(async tx => {
      authorize((await tx.get(actor)).data());
      const ref = document(db);
      const current = (await tx.get(ref)).data() || seed;
      if ((current.revision || 0) !== data.revision) fail('aborted', 'The catalogue changed. Preview again.');
      const { catalog, ...summary } = initializeUniversityCatalogue(current);
      const next = prepareCatalog(catalog);
      if (JSON.stringify(next) !== JSON.stringify(prepareCatalog(current))) {
        tx.set(ref, { ...next, revision: data.revision + 1, updatedAt: FieldValue.serverTimestamp(), updatedBy: auth.uid });
      }
      return summary;
    });
  }
  if (data?.action === 'save') {
    const catalog = prepareCatalog(data.catalog);
    return db.runTransaction(async tx => {
      authorize((await tx.get(actor)).data());
      const ref = document(db);
      const previous = (await tx.get(ref)).data() || seed;
      if ((previous.revision || 0) !== data.revision) fail('aborted', 'The catalogue has changed. Reload before saving.');
      for (const group of [...groups, 'mappings']) if (previous[group].some(row => !catalog[group].some(item => item.id === row.id))) {
        fail('failed-precondition', 'Deactivate existing catalogue records instead of removing their IDs.');
      }
      const existing = new Set(previous.mappings.map(path => path.id));
      if (catalog.mappings.some(path => !existing.has(path.id) &&
          !catalog.branches.some(branch => branch.id === path.branch && branch.programmeIds?.includes(path.programme)))) {
        fail('invalid-argument', 'Associate each branch with its programme before creating a new mapping.');
      }
      tx.set(ref, { ...catalog, revision: data.revision + 1, updatedAt: FieldValue.serverTimestamp(), updatedBy: auth.uid });
      return { revision: data.revision + 1 };
    });
  }
  if (data?.action === 'resolve') {
    if (data.confirm !== true || typeof data.uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.uid)) {
      fail('invalid-argument', 'Choose a student and confirm the academic correction.');
    }
    const profile = db.collection('students').doc(data.uid);
    const member = db.collection('memberships').doc(data.uid);
    const reviews = db.collection('colleges').doc(college).collection('academicReview');
    return db.runTransaction(async tx => {
      const [admin, student, previous, catalog] = await Promise.all([tx.get(actor), tx.get(member), tx.get(profile), tx.get(document(db))]);
      if (authorize(admin.data()) !== college || student.get('collegeId') !== college || student.get('role') !== 'student' || !previous.exists) {
        fail('permission-denied', 'The student is outside your institution.');
      }
      const master = catalog.data() || seed;
      const path = configuredPaths(master).find(row => row.campus === data.campus && row.school === data.school &&
        row.programme === data.programme && row.branch === data.branch);
      const programme = master.programmes.find(row => row.id === data.programme);
      if (!path || !Number.isInteger(data.semester) || data.semester < 1 || data.semester > programme.semesters) {
        fail('invalid-argument', 'Choose an active academic mapping and semester.');
      }
      const fields = { campus: path.campus, campusId: path.campus, schoolId: path.school, program: path.programme, programmeId: path.programme,
        branch: path.branch, branchId: path.branch, semester: data.semester, academicYear: Math.ceil(data.semester / 2) };
      tx.create(reviews.doc(data.uid).collection('history').doc(), { before: Object.fromEntries(Object.keys(fields)
        .map(key => [key, previous.get(key) ?? null])), after: fields, actor: auth.uid, createdAt: FieldValue.serverTimestamp() });
      tx.update(profile, { ...fields, updatedAt: FieldValue.serverTimestamp() });
      tx.delete(reviews.doc(data.uid));
      return {};
    });
  }
  if (data?.action === 'inspect') {
    if (typeof data.uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(data.uid)) fail('invalid-argument', 'Choose a student.');
    const [member, profile, master] = await Promise.all([db.collection('memberships').doc(data.uid).get(),
      db.collection('students').doc(data.uid).get(), readAcademicMaster(db)]);
    if (member.get('collegeId') !== college || member.get('role') !== 'student' || !profile.exists) {
      fail('not-found', 'This student has no academic profile in your institution.');
    }
    const { update, issues } = resolveAcademics(profile.data(), master);
    return { uid: data.uid, email: member.get('email'), name: clean(profile.get('name')), issues, update,
      existing: { campus: clean(profile.get('campus')), program: clean(profile.get('program')), branch: clean(profile.get('branch')),
        semester: Number(profile.get('semester')) || 0, ...update } };
  }
  if (!['preview', 'apply'].includes(data?.action)) fail('invalid-argument', 'Choose a catalogue action.');
  if (data.action === 'apply' && data.confirm !== true) fail('invalid-argument', 'Confirm the migration.');
  const ref = document(db);
  const snapshot = await ref.get();
  const master = snapshot.data() || seed;
  let query = db.collection('memberships').where('collegeId', '==', college).where('role', '==', 'student').orderBy(FieldPath.documentId()).limit(25);
  if (data.cursor) query = query.startAfter(clean(data.cursor, 128));
  const members = await query.get();
  const entries = members.docs;
  const profiles = entries.length ? await db.getAll(...entries.map(entry => db.collection('students').doc(entry.id))) : [];
  const result = profiles.flatMap((profile, index) => {
    if (!profile.exists) return [];
    const { update, issues } = resolveAcademics(profile.data(), master);
    return [{ uid: profile.id, name: clean(profile.get('name')), email: entries[index].get('email') || '', update, issues,
      existing: { campus: clean(profile.get('campus')), program: clean(profile.get('program')), branch: clean(profile.get('branch')),
        semester: Number(profile.get('semester')) || 0, ...update } }];
  });
  if (data.action === 'apply') await db.runTransaction(async tx => {
    if (authorize((await tx.get(actor)).data()) !== college) fail('permission-denied', 'Administrator institution changed.');
    const current = (await tx.get(ref)).data() || seed;
    if ((current.revision || 0) !== (master.revision || 0)) fail('aborted', 'The catalogue changed. Preview again.');
    const currentProfiles = await Promise.all(profiles.map(profile => tx.get(profile.ref)));
    const currentMembers = await Promise.all(entries.map(entry => tx.get(entry.ref)));
    currentProfiles.forEach((profile, index) => {
      if (!profile.exists || currentMembers[index].get('collegeId') !== college || currentMembers[index].get('role') !== 'student') return;
      const { update, issues } = resolveAcademics(profile.data(), current);
      const flag = db.collection('colleges').doc(college).collection('academicReview').doc(profile.id);
      if (issues.length) tx.set(flag, { issues, campus: clean(profile.get('campus')), programme: clean(profile.get('program')),
        branch: clean(profile.get('branch')), updatedAt: FieldValue.serverTimestamp() });
      else tx.delete(flag);
      const changed = Object.fromEntries(Object.entries(update).filter(([key, value]) => profile.get(key) !== value));
      if (Object.keys(changed).length) tx.update(profile.ref, changed);
    });
  });
  return { rows: result, next: entries.length === 25 ? entries.at(-1).id : null };
});

exports.canonicalCampus = canonicalCampus;
exports.normalizeAcademic = normalizeAcademic;
exports.readAcademicMaster = readAcademicMaster;
exports.resolveAcademics = resolveAcademics;
exports.prepareCatalog = prepareCatalog;

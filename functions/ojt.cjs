const { getApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { randomUUID } = require('node:crypto');
const { authorization } = require('./user-access.cjs');
const { jobPortalRestricted } = require('./job-portal-access.cjs');
const { canonicalCampus, lookup, readAcademicMaster, seed } = require('./academic-data.cjs');
const { filterAcademicPaths } = require('./academic-paths.mjs');
const { buildOjtSpreadsheet } = require('./ojt-spreadsheet.cjs');

const documentKinds = ['offer', 'joining', 'confirmation', 'noc', 'agreement', 'completion', 'other'];
const fields = ['company', 'website', 'industry', 'address', 'city', 'state', 'country', 'location', 'hrName', 'hrEmail',
  'hrPhone', 'position', 'domain', 'description', 'source', 'mode', 'start', 'end', 'hours', 'stipendType', 'stipend',
  'currency', 'supervisor', 'supervisorTitle', 'supervisorEmail', 'supervisorPhone', 'explanation'];
const availability = ['Confirmed', 'Offer received', 'College offer pending', 'Searching', 'Completed', 'Other'];
const lifecycle = ['Not Confirmed', 'Offer Received', 'Joining Pending', 'Ongoing', 'Completed', 'Discontinued'];
const states = ['Draft', 'Scheduled', 'Active', 'Paused', 'Closed', 'Archived'];
const modes = ['Optional', 'Reminder', 'Mandatory', 'Mandatory after deadline'];
const fail = (code, message) => { throw new HttpsError(code, message); };
const text = (value, limit = 180) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const minDay = 86400000;
const lower = value => text(value).toLowerCase();
const time = () => FieldValue.serverTimestamp();
const safe = value => {
  if (typeof value !== 'string' || !/^[\w-]{1,128}$/.test(value)) fail('invalid-argument', 'Invalid record ID.');
  return value;
};
const list = (input, max = 30) => Array.isArray(input) ? [...new Set(input.map(value => text(String(value))).filter(Boolean))].slice(0, max) : [];
const date = input => {
  if (typeof input !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input)) return null;
  const parsed = Date.parse(input + 'T00:00:00Z');
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === input ? parsed : null;
};
function matching(campaign, profile, uid, master = seed) {
  const t = campaign.target;
  const some = (choices, value) => !choices.length || choices.some(choice => lower(choice) === lower(String(value ?? '')));
  if (t.students.length && !t.students.includes(uid)) return false;
  if (!profile) return t.students.includes(uid) && !t.campuses.length && !t.departments.length && !t.specializations.length && !t.batches.length && !t.programs.length;
  const campus = canonicalCampus(profile.campusId || profile.campus, master);
  const school = lookup(master.schools, profile.schoolId || profile.department)?.id || profile.department || profile.branch;
  const programme = lookup(master.programmes, profile.programmeId || profile.program)?.id || profile.program;
  const branch = lookup(master.branches.filter(row => !row.programmeIds?.length || row.programmeIds.includes(programme)),
    profile.branchId || profile.branch)?.id || profile.branch;
  return (!t.campuses.length || Boolean(campus && t.campuses.some(value => canonicalCampus(value, master) === campus))) &&
    some(t.departments, school) && some(t.specializations, branch) && some(t.batches, profile.batch) &&
    (!t.programs.length || t.programs.some(pair => lower(lookup(master.programmes, pair.program)?.id || pair.program) === lower(programme) &&
      (!pair.semester || pair.semester === profile.semester)));
}

function blockAt(policy, now) {
  if (policy.assigned === false) return null;
  if (!['Active', 'Scheduled'].includes(policy.state) || !policy.restrictJobs || !['Mandatory', 'Mandatory after deadline'].includes(policy.mode)) return null;
  if (policy.status === 'Approved') return null;
  const approved = !policy.verify && ['Submitted', 'Under Review'].includes(policy.status);
  const accepted = ['Submitted', 'Approved', 'Under Review'].includes(policy.status);
  if (accepted && policy.pending && policy.pendingPolicy !== 'never') {
    if (policy.pendingPolicy === 'always') return null;
  } else if (approved && !policy.pending) return null;
  if (policy.status === 'Correction Required' && !policy.force && !policy.correctionBlocks) return null;
  const starts = policy.mode === 'Mandatory after deadline' ? Math.max(policy.opens, policy.deadline) : policy.opens;
  return Math.max(starts, policy.exemptUntil || 0,
    accepted && policy.pending && policy.pendingPolicy === 'temporary' ? (policy.submitted || now) + policy.pendingDays * minDay : 0);
}

function submission(campaign, input, documents, final) {
  const status = text(input.availability);
  if (!availability.includes(status)) fail('invalid-argument', 'Select an OJT availability status.');
  const pending = !['Confirmed', 'Completed', 'Offer received'].includes(status);
  const values = Object.fromEntries(fields.map(name => [name, text(input[name], ['description', 'explanation'].includes(name) ? 2500 : 250)]));
  const start = date(values.start);
  const end = date(values.end);
  if (!pending && ((values.start && start === null) || (values.end && end === null) || (start !== null && end !== null && end < start))) {
    fail('invalid-argument', 'Check the start and end dates. The end date must be on or after the start date.');
  }
  if (values.website && !/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(values.website)) fail('invalid-argument', 'Enter a valid company website.');
  for (const name of ['hrEmail', 'supervisorEmail']) if (values[name] && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(values[name])) fail('invalid-argument', 'Check the contact email address.');
  if (values.hours && (!Number.isFinite(Number(values.hours)) || Number(values.hours) <= 0 || Number(values.hours) > 168)) fail('invalid-argument', 'Enter valid weekly hours.');
  if (values.stipend && (!Number.isFinite(Number(values.stipend)) || Number(values.stipend) < 0)) fail('invalid-argument', 'Enter a valid stipend.');
  if (final) {
    if (input.declaration !== true) fail('invalid-argument', 'Confirm the declaration before submitting.');
    if (pending) {
      if (status === 'Other' && !values.explanation) fail('invalid-argument', 'Explain your OJT status.');
    } else {
      const missing = [...new Set(['company', 'position', ...campaign.requiredFields])].filter(field => !values[field]);
      if (values.stipendType === 'Paid' && (!values.stipend || Number(values.stipend) <= 0)) missing.push('stipend');
      const absent = campaign.requiredDocs.filter(kind => !documents[kind]);
      if (missing.length || absent.length) fail('failed-precondition', 'Complete required fields and documents: ' + [...missing, ...absent].join(', ') + '.');
    }
  }
  return { availability: status, pending, values: pending ? { explanation: values.explanation } : values,
    duration: pending || start === null || end === null ? null : (end - start) / minDay + 1,
    training: pending ? 'Not Confirmed' : status === 'Completed' ? 'Completed' : status === 'Offer received' ? 'Offer Received' : 'Joining Pending' };
}

function campaignInput(input) {
  const title = text(input.title, 120);
  const opens = date(input.openDate);
  const deadline = date(input.deadlineDate);
  if (!title || !text(input.year) || opens === null || deadline === null || deadline < opens ||
      !modes.includes(input.mode) || !states.includes(input.state)) fail('invalid-argument', 'Check the campaign title, academic year, mode and dates.');
  const target = input.target || {};
  if (target.students?.length > 120) fail('invalid-argument', 'Select up to 120 specific students per campaign.');
  if (target.programs?.length > 80) fail('invalid-argument', 'Select up to 80 program and semester pairs.');
  const programs = Array.isArray(target.programs) ? target.programs.map(pair => {
    const program = text(pair.program);
    const semester = Number(pair.semester || 0);
    if (!program || !Number.isInteger(semester) || semester < 0 || semester > 12) fail('invalid-argument', 'Check program and semester pairs.');
    return { program, semester };
  }) : [];
  const pendingPolicy = ['always', 'temporary', 'never'].includes(input.pendingPolicy) ? input.pendingPolicy : 'never';
  return { title, year: text(input.year), instructions: text(input.instructions, 3500),
    openDate: input.openDate, deadlineDate: input.deadlineDate, opens: opens - 19800000, deadline: deadline + 66600000,
    target: { campuses: list(target.campuses, 1000), departments: list(target.departments, 1000), specializations: list(target.specializations, 1000),
      batches: list(target.batches, 1000), students: list(target.students, 120).map(safe), programs },
    state: input.state, mode: input.mode, restrictJobs: input.restrictJobs === true,
    requiredFields: list(input.requiredFields).filter(field => fields.includes(field)),
    requiredDocs: list(input.requiredDocs).filter(kind => documentKinds.includes(kind)),
    pendingPolicy, pendingDays: Math.min(90, Math.max(1, Math.floor(Number(input.pendingDays)) || 7)),
    verify: input.verify === true, correctionBlocks: input.correctionBlocks === true, allowEdit: input.allowEdit === true,
    maxMb: Math.min(5, Math.max(1, Math.floor(Number(input.maxMb)) || 5)) };
}

exports.matching = matching;
exports.blockAt = blockAt;
exports.submission = submission;
exports.campaignInput = campaignInput;

exports.ojtManagement = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async ({ auth, data }) => {
  if (!auth?.token.email_verified) fail('unauthenticated', 'Sign in with your verified institutional email.');
  const uid = safe(auth.uid);
  const app = getApp();
  const db = getFirestore(app, process.env.CAREER_DATABASE_ID || 'default');
  const memberships = db.collection('memberships');
  const profiles = db.collection('students');
  const member = (await memberships.doc(uid).get()).data();
  if (!member?.active || member.email !== auth.token.email) fail('permission-denied', 'Active roster access is required.');
  const college = db.collection('colleges').doc(safe(member.collegeId));
  const student = member.role === 'student';
  const legacy = member.role === 'staff' && (await college.collection('staffRoles').doc(safe(member.roleId)).get()).data();
  const manages = member.role === 'admin' || legacy?.permissions?.includes('ojt') === true;
  const scopes = college.collection('accessDirectory');
  const getGrant = async (get = ref => ref.get()) => {
    if (manages || student) return authorization(manages, [], uid);
    if (!['staff', 'coordinator'].includes(member.role)) fail('permission-denied', 'OJT Management permission is required.');
    const assigned = (await get(college.collection('accessAssignments').doc(uid))).get('roles') || [];
    const roles = await Promise.all(assigned.map(role => get(college.collection('accessRoles').doc(safe(role)))));
    return authorization(false, roles.filter(doc => doc.exists).map(doc => doc.data()), uid);
  };
  const grant = await getGrant();
  if (!student && !grant('ojt.view', undefined, true)) fail('permission-denied', 'OJT Management permission is required.');
  const matchesScope = (can, permission, id, metadata) => can('ojt.view', { id, scopeData: metadata || {} }) &&
    can(permission, { id, scopeData: metadata || {} });
  const requireScope = async (permission, id) => {
    if (manages || student) return;
    const metadata = await scopes.doc(id).get();
    if (!matchesScope(grant, permission, id, metadata.data())) fail('permission-denied', 'This record is outside your OJT access scope.');
  };
  const action = data?.action;
  const studentActions = ['mine', 'summary', 'save', 'upload', 'remove', 'file', 'history', 'reconcileApproved'];
  if (student && !studentActions.includes(action)) fail('permission-denied', 'This operation requires OJT Management access.');
  if (!student && !manages && ['cohortOptions', 'preview', 'campaign', 'bulk'].includes(action)) fail('permission-denied', 'Institution-level OJT management is required.');
  if (!student && ['mine', 'summary', 'save', 'upload', 'remove'].includes(action)) fail('permission-denied', 'Students manage their own submissions.');
  const campaigns = college.collection('ojtCampaigns');
  const assignments = college.collection('ojtAssignments');
  const gates = college.collection('ojtGates');
  const audit = college.collection('ojtAudit');
  const jobAccessAudit = studentId => college.collection('jobPortalAccess').doc(studentId).collection('changes');
  const canManageJobAccess = member.role === 'admin';
  const assignment = (campaign, student) => assignments.doc(campaign + '~' + student);
  const object = (campaign, student, id) => getStorage(app).bucket(process.env.CAREER_BUCKET).file('ojt/' + college.id + '/' + campaign + '/' + student + '/' + id + '.pdf');
  const now = Date.now();
  const cleanRow = row => { const { notes, verifiedBy, ...result } = row; return student ? result : row; };
  function studentConfig(doc, row) {
    const { target, createdAt, updatedAt, updatedBy, ...safeConfig } = doc.data();
    return { ...safeConfig, ...row.override };
  }
  function updateGate(tx, ref, previous, campaign, next) {
    const entries = { ...previous?.entries };
    const value = blockAt(next, now);
    if (value === null) delete entries[campaign];
    else entries[campaign] = value;
    const reminders = { ...previous?.reminders };
    if (next.assigned !== false && ['Active', 'Scheduled'].includes(next.state) &&
        ['Not Submitted', 'Draft', 'Correction Required', 'Rejected'].includes(next.status) &&
        (next.mode === 'Reminder' || next.reminder)) {
      reminders[campaign] = { title: next.title, opens: next.opens };
    } else delete reminders[campaign];
    const times = Object.values(entries);
    if (times.length || Object.keys(reminders).length || previous?.jobMode) {
      tx.set(ref, { ...previous, entries, reminders, blockedAt: times.length ? Math.min(...times) : null });
    }
    else if (previous) tx.delete(ref);
  }
  if (action === 'reconcileApproved') {
    if (!student) fail('permission-denied', 'This check is for your own student account.');
    const ref = gates.doc(uid);
    return db.runTransaction(async tx => {
      const gate = (await tx.get(ref)).data();
      const entries = Object.entries(gate?.entries || {});
      if (!entries.length || entries.length > 120) return { changed: false };
      const due = entries.filter(([, deadline]) => deadline <= now);
      const records = await Promise.all(due.map(([campaign]) => tx.get(assignment(safe(campaign), uid))));
      const approved = new Set(due.filter((_, index) => records[index].get('status') === 'Approved').map(([campaign]) => campaign));
      if (!approved.size) return { changed: false };
      const remaining = Object.fromEntries(entries.filter(([campaign]) => !approved.has(campaign)));
      const reminders = Object.fromEntries(Object.entries(gate.reminders || {}).filter(([campaign]) => !approved.has(campaign)));
      const times = Object.values(remaining);
      tx.set(ref, { ...gate, entries: remaining, reminders, blockedAt: times.length ? Math.min(...times) : null });
      return { changed: true };
    });
  }
  function checkedRecord(row, campaign, allowCorrection = true) {
    const policy = { ...campaign, ...row.override };
    if (!row.assigned || !['Active', 'Scheduled'].includes(campaign.state) || now < campaign.opens) fail('failed-precondition', 'Submissions are not open.');
    if (!policy.allowEdit && !['Not Submitted', 'Draft'].includes(row.status) &&
        !(allowCorrection && ['Correction Required', 'Rejected'].includes(row.status))) fail('failed-precondition', 'Ask TNP to reopen this submission.');
    return policy;
  }
  async function mutate(campaignId, studentId, operation, combined = false) {
    const ref = assignment(campaignId, studentId);
    const gate = gates.doc(studentId);
    await db.runTransaction(async tx => {
      const [campaignDoc, record, previous, liveMember] = await Promise.all([
        tx.get(campaigns.doc(campaignId)), tx.get(ref), tx.get(gate), tx.get(memberships.doc(studentId)),
      ]);
      if (!campaignDoc.exists || !record.exists || !liveMember.get('active') ||
          liveMember.get('collegeId') !== college.id || liveMember.get('role') !== 'student') fail('not-found', 'The OJT assignment is unavailable.');
      if (!student && !manages) {
        const [metadata, liveGrant] = await Promise.all([tx.get(scopes.doc(studentId)), getGrant(ref => tx.get(ref))]);
        if (!matchesScope(liveGrant, 'ojt.review', studentId, metadata.data())) fail('permission-denied', 'This record is outside your OJT review scope.');
      }
      const campaign = campaignDoc.data();
      const row = record.data();
      const next = operation(row, campaign);
      if (combined) await verifyAccessAdministrator(tx);
      tx.update(ref, { ...next, updatedAt: time() });
      if (!student || next.status !== row.status) tx.create(audit.doc(), { actor: uid, campaign: campaignId, student: studentId,
        action: action === 'bulk' ? 'bulk:' + text(data.operation) : action, previous: row.status, next: next.status || row.status, createdAt: time() });
      const policy = combined ? recordJobAccess(tx, studentId, campaignId, previous.data(), 'granted', text(data.accessReason, 1400), 'individual') : previous.data();
      updateGate(tx, gate, policy, campaignId, { ...campaign, ...row, ...row.override, ...next, ...next.override });
    });
  }
  async function verifyAccessAdministrator(tx) {
    const actor = (await tx.get(memberships.doc(uid))).data();
    if (actor?.active !== true || actor.role !== 'admin' || actor.collegeId !== college.id || actor.email !== auth.token.email) {
      fail('permission-denied', 'An active institution administrator must manage Job Portal access.');
    }
  }
  function recordJobAccess(tx, studentId, campaignId, previous, mode, reason, source) {
    const prior = previous?.jobMode || 'automatic';
    if (prior === mode) return previous;
    tx.create(jobAccessAudit(studentId).doc(), { student: studentId, campaign: campaignId, previous: prior,
      mode, reason, actor: uid, actorName: text(auth.token.name || member.name), source, createdAt: time() });
    return { ...previous, jobMode: mode, jobChangedAt: time(), blockedAt: previous?.blockedAt ?? null };
  }
  async function changeJobAccess(campaignId, studentId, mode, reason, source) {
    if (!canManageJobAccess) fail('permission-denied', 'Institution administrator access is required.');
    return db.runTransaction(async tx => {
      const ref = gates.doc(studentId);
      const [gate, record, targetMember] = await Promise.all([
        tx.get(ref), tx.get(assignment(campaignId, studentId)), tx.get(memberships.doc(studentId)),
      ]);
      await verifyAccessAdministrator(tx);
      if (!record.exists || targetMember.get('collegeId') !== college.id || targetMember.get('role') !== 'student') {
        fail('not-found', 'The OJT assignment is unavailable.');
      }
      const previous = gate.data();
      const next = recordJobAccess(tx, studentId, campaignId, previous, mode, reason, source);
      if (next !== previous) tx.set(ref, next);
    });
  }
  function validateJobAccess(mode, reason) {
    if (!['automatic', 'granted', 'restricted'].includes(mode) || (mode === 'restricted' && !reason)) {
      fail('invalid-argument', 'Choose an access policy and enter a reason for restrictions.');
    }
  }
  if (action === 'summary') {
    const page = await assignments.where('uid', '==', uid).limit(120).get();
    const submitted = page.docs.map(doc => doc.data()).filter(row => row.submitted)
      .sort((a, b) => b.submitted - a.submitted);
    const row = submitted.find(item => item.assigned) || submitted[0];
    if (!row) return {};
    return { row: { status: row.status, training: row.training || 'Not Confirmed', duration: row.duration,
      values: { company: row.values?.company || '', position: row.values?.position || '',
        start: row.values?.start || '', end: row.values?.end || '' } } };
  }
  if (action === 'mine') {
    const [rows, profile, gate] = await Promise.all([assignments.where('uid', '==', uid).limit(120).get(), profiles.doc(uid).get(), gates.doc(uid).get()]);
    const docs = rows.empty ? [] : await db.getAll(...rows.docs.map(doc => campaigns.doc(doc.get('campaign'))));
    return { profile: profile.data() || {}, locked: jobPortalRestricted(gate.data(), now),
      rows: rows.docs.flatMap((doc, i) => docs[i]?.exists && docs[i].get('state') !== 'Draft'
        ? [{ ...cleanRow(doc.data()), config: studentConfig(docs[i], doc.data()) }] : []) };
  }
  if (action === 'campaigns') {
    const page = await campaigns.orderBy('updatedAt', 'desc').limit(80).get();
    return { manages, canManageJobAccess, canReview: grant('ojt.review', undefined, true), canDocuments: grant('ojt.documents', undefined, true),
      canExport: grant('ojt.export', undefined, true), rows: page.docs.map(doc => {
        const { target, ...data } = doc.data();
        return { id: doc.id, ...data, ...(manages ? { target } : {}) };
      }) };
  }
  if (['cohortOptions', 'preview', 'campaign'].includes(action)) {
    const optionsOnly = action === 'cohortOptions';
    const input = optionsOnly ? null : campaignInput(data.campaign || {});
    const master = await readAcademicMaster(db);
    if (input && ['Active', 'Scheduled'].includes(input.state) && input.target.campuses.some(value =>
      !master.campuses.some(campus => campus.active && campus.id === canonicalCampus(value, master)))) {
      fail('invalid-argument', 'Replace inactive or unrecognized campus selections before activating the campaign.');
    }
    if (input && (action === 'preview' || ['Active', 'Scheduled'].includes(input.state))) {
      const target = input.target;
      const selectedProgrammes = target.programs.map(pair => lookup(master.programmes, pair.program)?.id || pair.program);
      if (target.departments.length || target.specializations.length || target.programs.length) {
        const paths = filterAcademicPaths(master, { campus: target.campuses.map(value => canonicalCampus(value, master)),
          school: target.departments, programme: selectedProgrammes, branch: target.specializations });
        if (!paths.length || target.departments.some(id => !paths.some(path => path.school === id)) ||
            target.specializations.some(id => !paths.some(path => path.branch === id)) ||
            target.programs.some((pair, index) => !paths.some(path => path.programme === selectedProgrammes[index]) ||
              pair.semester > (master.programmes.find(row => row.id === selectedProgrammes[index])?.semesters || 0))) {
          fail('invalid-argument', 'Some OJT academic targets do not belong to a verified campus mapping.');
        }
      }
    }
    const selected = [];
    if (optionsOnly || action === 'preview' || ['Active', 'Scheduled'].includes(input.state)) {
      const roster = await memberships.where('collegeId', '==', college.id).where('role', '==', 'student').where('active', '==', true).limit(1001).get();
      if (roster.size > 1000) fail('resource-exhausted', 'This workflow supports institutions with up to 1,000 active students.');
      for (let offset = 0; offset < roster.size; offset += 100) {
        const subset = roster.docs.slice(offset, offset + 100);
        const docs = await db.getAll(...subset.map(doc => profiles.doc(doc.id)));
        for (let index = 0; index < docs.length; index++) {
          const profile = docs[index].data();
          if (optionsOnly || matching(input, profile, docs[index].id, master)) selected.push({ uid: docs[index].id, name: profile?.name || subset[index].get('email'),
            campus: canonicalCampus(profile?.campusId || profile?.campus, master) || profile?.campus || '',
            department: profile?.schoolId || profile?.department || profile?.branch || '',
            program: profile?.program || '', semester: profile?.semester || 0,
            batch: profile?.batch || 0, ...(optionsOnly ? { specialization: profile?.branch || '', email: subset[index].get('email') || '' }
              : { eligibilityNumber: profile?.eligibilityNumber || '' }) });
        }
      }
    }
    if (optionsOnly) return { rows: selected };
    if (action === 'preview') return { count: selected.length, rows: selected.slice(0, 120) };
    const ref = data.id ? campaigns.doc(safe(data.id)) : campaigns.doc();
    if (['Active', 'Scheduled'].includes(input.state) && input.restrictJobs &&
        ['Mandatory', 'Mandatory after deadline'].includes(input.mode) && data.confirm !== true) {
      fail('failed-precondition', 'Confirm publication of job access restrictions.');
    }
    if (selected.length > 120) fail('resource-exhausted', 'Create cohorts of up to 120 students per campaign so assignments and access restrictions are saved together.');
    await db.runTransaction(async tx => {
      const current = await tx.get(ref);
      const existing = await tx.get(assignments.where('campaign', '==', ref.id).limit(121));
      const previous = new Map(existing.docs.map(doc => [doc.get('uid'), doc.data()]));
      const targets = new Map(selected.map(row => [row.uid, row]));
      const keys = [...new Set([...previous.keys(), ...targets.keys()])];
      if (keys.length > 120) fail('resource-exhausted', 'Create a new campaign for a different cohort.');
      const gateDocs = await Promise.all(keys.map(key => tx.get(gates.doc(key))));
      if (current.exists && current.get('state') !== 'Draft' && input.state === 'Draft') fail('failed-precondition', 'Duplicate a campaign to create a new draft.');
      tx.set(ref, { ...input, updatedAt: time(), updatedBy: uid, createdAt: current.get('createdAt') || time() });
      keys.forEach((key, index) => {
        const old = previous.get(key);
        const snapshot = targets.get(key);
        const assigned = ['Active', 'Scheduled'].includes(input.state) ? Boolean(snapshot) : old?.assigned === true;
        const record = { ...old, uid: key, campaign: ref.id, student: snapshot || old?.student, assigned,
          status: old?.status || 'Not Submitted', updatedAt: time() };
        tx.set(assignment(ref.id, key), record);
        updateGate(tx, gateDocs[index].ref, gateDocs[index].data(), ref.id,
          { ...input, ...record.override, ...record, state: assigned ? input.state : 'Paused' });
      });
      tx.create(audit.doc(), { actor: uid, campaign: ref.id, action, next: input.state, createdAt: time() });
    });
    return { id: ref.id, count: selected.length };
  }
  const id = safe(data.campaignId);
  if (action === 'jobAccess' || action === 'jobAccessHistory') {
    if (!canManageJobAccess) fail('permission-denied', 'Institution administrator access is required.');
    const target = safe(data.uid);
    if (action === 'jobAccessHistory') {
      if (!(await assignment(id, target).get()).exists) fail('not-found', 'The OJT assignment is unavailable.');
      const page = await jobAccessAudit(target).orderBy('createdAt', 'desc').limit(30).get();
      return { rows: page.docs.map(doc => ({ ...doc.data(), id: doc.id,
        date: doc.get('createdAt')?.toMillis() || 0 })) };
    }
    const reason = text(data.remark, 1400);
    validateJobAccess(data.mode, reason);
    if (data.confirm !== true) fail('invalid-argument', 'Confirm the Job Portal access change.');
    await changeJobAccess(id, target, data.mode, reason, 'individual');
    return {};
  }
  if (action === 'records' || action === 'export') {
    const campaign = await campaigns.doc(id).get();
    if (!campaign.exists) fail('not-found', 'Campaign not found.');
    const page = await assignments.where('campaign', '==', id).limit(120).get();
    let records = page.docs.map(doc => doc.data());
    if (!manages) {
      const permission = action === 'export' ? 'ojt.export' : 'ojt.view';
      if (!grant(permission, undefined, true)) fail('permission-denied', 'The requested OJT permission is required.');
      const scopeDocs = records.length ? await db.getAll(...records.map(row => scopes.doc(row.uid))) : [];
      records = records.filter((row, index) => matchesScope(grant, permission, row.uid, scopeDocs[index].data()));
    }
    const filters = data.filter || {};
    const master = await readAcademicMaster(db);
    const selected = Array.isArray(data.selected) ? new Set(data.selected.slice(0,120).map(safe)) : null;
    records = records.filter(row => (!selected || selected.has(row.uid)) && (!filters.status || row.status === filters.status) &&
      ['campus', 'program', 'department', 'batch', 'semester'].every(field => !filters[field] || (field === 'campus'
        ? canonicalCampus(row.student.campus, master) === filters[field] : lower(String(row.student[field])) === lower(filters[field]))) &&
      (!filters.search || lower([row.student.name, row.student.eligibilityNumber, row.values?.company].join(' ')).includes(lower(filters.search))));
    const snapshots = records.length ? await db.getAll(...records.flatMap(row => [gates.doc(row.uid), memberships.doc(row.uid)])) : [];
    const rows = records.map((row, index) => {
      const gate = snapshots[index * 2].data();
      const account = snapshots[index * 2 + 1].data();
      const active = account?.active === true && account.role === 'student' && account.collegeId === college.id;
      return { ...row, activityAt: row.updatedAt?.toMillis?.() || 0,
        jobAccess: { mode: gate?.jobMode || 'automatic', changedAt: gate?.jobChangedAt?.toMillis?.() || 0,
        effective: active && !jobPortalRestricted(gate, now) ? 'allowed' : 'restricted' } };
    }).filter(row => !filters.access || 'mode:' + row.jobAccess.mode === filters.access || 'effective:' + row.jobAccess.effective === filters.access);
    if (action === 'records') return { rows, count: rows.length };
    const cell = value => {
      const str = String(value ?? '');
      return '"' + (/^[\s\x00-\x1f]*[=+\-@]/.test(str) ? "'" + str : str).replaceAll('"', '""') + '"';
    };
    const exportRows = [['Student', 'Eligibility number', 'Campus', 'Program', 'Semester', 'Company', 'Position', 'Start', 'End',
      'Duration days', 'Stipend type', 'Stipend', 'Submission', 'Training', 'Job Portal access', 'Job Portal policy'],
      ...rows.map(row => [row.student.name, row.student.eligibilityNumber, lookup(master.campuses, row.student.campus)?.label || row.student.campus, row.student.program, row.student.semester,
        row.values?.company, row.values?.position, row.values?.start, row.values?.end, row.duration, row.values?.stipendType,
        row.values?.stipend, row.status, row.training, row.jobAccess.effective, row.jobAccess.mode])];
    const output = data.format === 'xlsx' ? { content: await buildOjtSpreadsheet(exportRows) }
      : { csv: exportRows.map(row => row.map(cell).join(',')).join('\r\n') };
    await audit.add({ actor: uid, campaign: id, action, count: rows.length, createdAt: time() });
    return output;
  }
  if (action === 'bulk') {
    if (data.confirm !== true || !Array.isArray(data.students) || !data.students.length || data.students.length > 25) {
      fail('invalid-argument', 'Confirm the operation for up to 25 selected students.');
    }
    const operation = data.operation;
    const remark = text(data.remark, 1400);
    const jobMode = operation === 'grant' ? 'granted' : operation === 'revoke' ? 'restricted' : operation === 'automatic' ? 'automatic' : undefined;
    if (jobMode) {
      if (!canManageJobAccess) fail('permission-denied', 'Institution administrator access is required.');
      validateJobAccess(jobMode, remark);
    } else if (!['reminder', 'correction', 'exemption', 'removeExemption', 'mentor'].includes(operation) || !remark) {
      fail('invalid-argument', 'Choose an operation and enter its details.');
    }
    const expires = date(data.expires);
    if (operation === 'exemption' && expires !== null && expires + 66600000 <= now) fail('invalid-argument', 'Set a future exemption expiry.');
    const result = { succeeded: 0, failed: 0, failures: [] };
    for (const idForStudent of [...new Set(data.students.map(safe))]) {
      try {
        if (jobMode) await changeJobAccess(id, idForStudent, jobMode, remark, 'bulk');
        else await mutate(id, idForStudent, (row) => {
          if (operation === 'mentor') return { mentor: text(remark) };
          if (operation === 'exemption') return { status: 'Exempted', remark, exemptUntil: expires !== null ? expires + 66600000 : Number.MAX_SAFE_INTEGER,
            verifiedAt: time(), verifiedBy: uid };
          if (operation === 'removeExemption') {
            if (row.status !== 'Exempted') fail('failed-precondition', 'The record has no exemption.');
            return { status: row.submitted ? 'Under Review' : 'Not Submitted', remark, exemptUntil: 0, verifiedAt: time(), verifiedBy: uid };
          }
          if (operation === 'correction') return { status: 'Correction Required', remark, verifiedAt: time(), verifiedBy: uid, exemptUntil: 0 };
          return { reminder: remark };
        });
        result.succeeded++;
      } catch (error) {
        result.failed++;
        result.failures.push({ uid: idForStudent, message: error instanceof HttpsError ? error.message : 'Could not update this record.' });
      }
    }
    return result;
  }
  const target = student ? uid : safe(data.uid);
  if (action === 'save') {
    await mutate(id, target, (row, campaign) => {
      const policy = checkedRecord(row, campaign);
      const final = data.final === true;
      const next = submission(policy, data.form || {}, row.documents || {}, final);
      return { ...next, status: final ? 'Submitted' : 'Draft', submitted: final ? now : row.submitted || null,
        submittedAt: final ? time() : row.submittedAt || null, force: final ? false : row.force === true };
    });
    return {};
  }
  if (action === 'review') {
    const status = text(data.status);
    const remark = text(data.remark, 1400);
    const combined = data.grantAccess === true;
    if (combined && (!canManageJobAccess || status !== 'Approved' || data.confirm !== true)) {
      fail('permission-denied', 'Only an institution administrator can confirm approval and grant access together.');
    }
    if (!manages && (data.force || ['Exempted', 'Not Submitted'].includes(status))) fail('permission-denied', 'This review action requires institution-level access.');
    if (!['Under Review', 'Approved', 'Correction Required', 'Rejected', 'Exempted', 'Not Submitted'].includes(status) ||
        (['Correction Required', 'Rejected', 'Exempted', 'Not Submitted'].includes(status) && !remark)) {
      fail('invalid-argument', 'Choose a verification result and enter a reason where required.');
    }
    await mutate(id, target, (row, campaign) => {
      if (['Approved', 'Under Review'].includes(status) && !['Submitted', 'Under Review', 'Approved'].includes(row.status)) {
        fail('failed-precondition', 'Review requires a submitted record.');
      }
      const override = data.force === true ? {
        mode: modes.includes(data.mode) ? data.mode : 'Mandatory', restrictJobs: true,
        requiredFields: list(data.requiredFields ?? campaign.requiredFields).filter(field => fields.includes(field)),
        requiredDocs: list(data.requiredDocs ?? campaign.requiredDocs).filter(kind => documentKinds.includes(kind)),
        ...(date(data.deadline) !== null ? { deadline: date(data.deadline) + 66600000, deadlineDate: data.deadline } : {}),
      } : row.override || {};
      const expires = date(data.expires);
      if (status === 'Exempted' && expires !== null && expires + 66600000 <= now) fail('invalid-argument', 'Choose a future exemption expiry.');
      return { status, override, force: status === 'Correction Required' && data.force === true,
        exemptUntil: status === 'Exempted' ? (expires !== null ? expires + 66600000 : Number.MAX_SAFE_INTEGER) : 0,
        remark, notes: text(data.notes, 1800), verifiedBy: uid, verifiedAt: time(),
        mentor: (manages && text(data.mentor)) || row.mentor || '', training: lifecycle.includes(data.training) ? data.training : row.training || 'Not Confirmed' };
    }, combined);
    return {};
  }
  if (action === 'history') {
    await requireScope('ojt.view', target);
    const page = await audit.where('campaign', '==', id).where('student', '==', target).limit(80).get();
    if (student) return { rows: page.docs.map(doc => ({ id: doc.id, action: doc.get('action'), next: doc.get('next'), createdAt: doc.get('createdAt') })) };
    return { manages, canReview: grant('ojt.review', undefined, true), canDocuments: grant('ojt.documents', undefined, true),
      canExport: grant('ojt.export', undefined, true), rows: page.docs.map(doc => {
        const { target, ...data } = doc.data();
        return { id: doc.id, ...data, ...(manages ? { target } : {}) };
      }) };
  }
  const kind = data.kind;
  if (!documentKinds.includes(kind)) fail('invalid-argument', 'Choose a document type.');
  const row = (await assignment(id, target).get()).data();
  if (!row) fail('not-found', 'The OJT assignment is unavailable.');
  if (action === 'file') {
    await requireScope('ojt.documents', target);
    const metadata = row.documents?.[kind];
    if (!metadata) fail('not-found', 'Document is unavailable.');
    const [file] = await object(id, target, metadata.id).download();
    if (!student) await audit.add({ actor: uid, campaign: id, student: target, action, kind, createdAt: time() });
    return { name: metadata.name, content: file.toString('base64') };
  }
  if (action === 'remove' || action === 'upload') {
    const config = (await campaigns.doc(id).get()).data();
    if (!config) fail('not-found', 'Campaign not found.');
    const policy = checkedRecord(row, config);
    const limit = policy.maxMb * 1024 * 1024;
    const fileId = randomUUID();
    const file = object(id, uid, fileId);
    const name = text(data.name);
    let metadata;
    if (action === 'upload') {
      if (!/\.pdf$/i.test(name) || typeof data.content !== 'string' || data.content.length > Math.ceil(limit / 3) * 4) fail('invalid-argument', 'Choose a PDF within the campaign limit.');
      const bytes = Buffer.from(data.content, 'base64');
      if (bytes.length > limit || !/^%PDF-\d\.\d/.test(bytes.subarray(0, 8).toString()) ||
          !/%%EOF\s*$/.test(bytes.subarray(-1024).toString())) fail('invalid-argument', 'Invalid PDF or file is too large.');
      metadata = { id: fileId, name, bytes: bytes.length, uploaded: now };
      await file.save(bytes, { contentType: 'application/pdf', resumable: false });
    }
    let previous;
    try {
      await mutate(id, uid, (current, campaign) => {
        checkedRecord(current, campaign);
        const documents = { ...current.documents };
        previous = documents[kind];
        if (metadata) documents[kind] = metadata;
        else delete documents[kind];
        return { documents, status: 'Draft' };
      });
    } catch (error) {
      if (metadata) await file.delete({ ignoreNotFound: true }).catch(() => {});
      throw error;
    }
    if (previous) await object(id, uid, previous.id).delete({ ignoreNotFound: true }).catch(() => {});
    return {};
  }
  fail('invalid-argument', 'Unknown OJT operation.');
});

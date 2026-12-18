const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue, FieldPath } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineString } = require('firebase-functions/params');
const { randomUUID } = require('node:crypto');
const JSZip = require('jszip');
const { handleReview, handleTemplates } = require('./resume-review.cjs');
const { authorization } = require('./user-access.cjs');
const { canonicalCampus, lookup, readAcademicMaster } = require('./academic-data.cjs');

const app = initializeApp();
const database = defineString('CAREER_DATABASE_ID', { default: 'default' });
const bucketName = defineString('CAREER_BUCKET');
const uploadLimitMb = defineString('CAREER_MAX_PDF_MB', { default: '5' });
const fields = {
  skills: ['name', 'category', 'level'],
  links: ['platform', 'url'],
  certificates: ['name', 'issuer', 'issued', 'expires', 'credential', 'url', 'attachment'],
  projects: ['title', 'description', 'technologies', 'duration', 'repository', 'url', 'type', 'contribution'],
  experience: ['company', 'position', 'type', 'start', 'end', 'description', 'skills'],
};
const numeric = { cgpa: 10, backlogs: 100, grade10: 100, grade12: 100 };
const timestamp = () => FieldValue.serverTimestamp();
const fail = (code, message) => { throw new HttpsError(code, message); };
const clean = (v, max = 160) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const safeId = v => {
  if (typeof v !== 'string' || !/^[\w-]{1,128}$/.test(v)) fail('invalid-argument', 'Invalid record ID.');
  return v;
};
function url(v) {
  if (!v) return '';
  try {
    const link = new URL(v);
    if (['http:', 'https:'].includes(link.protocol) && !link.username && !link.password) return link.href;
  } catch {}
  return fail('invalid-argument', 'Enter a valid HTTPS or HTTP link.');
}

function profileInput(data) {
  const input = data.profile || {};
  const result = { consent: input.consent === true, summary: clean(input.summary, 3000) };
  for (const key of ['department', 'roles', 'industries', 'locations', 'internship', 'fullTime', 'relocate', 'higherStudies']) {
    result[key] = clean(input[key]);
  }
  for (const [key, max] of Object.entries(numeric)) {
    const value = input[key];
    if (value == null || value === '') { result[key] = null; continue; }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max ||
      (key === 'backlogs' && !Number.isInteger(value))) fail('invalid-argument', 'Academic values are out of range.');
    result[key] = value;
  }
  for (const [section, keys] of Object.entries(fields)) {
    const rows = Array.isArray(input[section]) ? input[section] : [];
    if (rows.length > 30) fail('invalid-argument', 'Use up to 30 entries per section.');
    const seen = new Set();
    result[section] = rows.map(row => Object.fromEntries(keys.map(key => {
      const value = clean(row?.[key], ['description', 'contribution'].includes(key) ? 1500 : 500);
      return [key, ['url', 'repository'].includes(key) ? url(value) : value];
    }))).filter(row => {
      const name = row[keys[0]].toLowerCase();
      if (!name || (section === 'skills' && seen.has(name))) return false;
      seen.add(name);
      return true;
    });
  }
  return result;
}

function score(base, career, photo, resume) {
  return (base.name && base.contactNumber && base.eligibilityNumber && photo ? 15 : 0)
    + (base.program && base.branch && base.batch && career.cgpa != null && career.backlogs != null &&
       career.grade10 != null && career.grade12 != null ? 20 : 0)
    + (resume ? 25 : 0) + (career.skills?.length ? 20 : 0)
    + (career.links?.some(link => link.url) ? 10 : 0) + (career.roles && career.locations ? 10 : 0);
}

function csv(rows, master) {
  const escape = value => {
    const plain = String(value ?? '');
    const safe = /^[\s\x00-\x1f]*[=+\-@]/.test(plain) ? "'" + plain : plain;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return ['Name,Email,Enrollment,Campus,Campus ID,Department,Degree,Academic year,Semester,Graduation year,CGPA,Skills,Completion,Placement',
    ...rows.map(({ base, career, completion, placement }) => [
      base.name, base.email, base.eligibilityNumber, lookup(master.campuses, base.campus)?.label || base.campus,
      canonicalCampus(base.campus, master), career.department || lookup(master.branches, base.branch)?.label || base.branch, base.program,
      base.academicYear || (base.semester ? Math.ceil(base.semester / 2) : ''), base.semester,
      base.batch, career.cgpa, career.skills?.map(item => item.name).join(', '), completion, placement,
    ].map(escape).join(','))].join('\r\n');
}

exports.careerBank = onCall({ timeoutSeconds: 120, memory: '512MiB' }, async ({ auth, data }) => {
  if (!auth?.token.email_verified) fail('unauthenticated', 'Sign in with a verified institutional email.');
  const db = getFirestore(app, database.value());
  const uid = safeId(auth.uid);
  const memberRef = db.collection('memberships');
  const member = (await memberRef.doc(uid).get()).data();
  if (!member?.active || member.email !== auth.token.email || !member.collegeId) fail('permission-denied', 'Active roster access is required.');
  const college = db.collection('colleges').doc(safeId(member.collegeId));
  const careers = college.collection('careerProfiles');
  const shortlists = college.collection('careerShortlists');
  const logs = college.collection('careerExports');
  const requests = college.collection('careerRequests');
  const own = member.role === 'student';
  const action = data?.action;
  const maxBytes = Math.min(5, Math.max(1, Number(uploadLimitMb.value()) || 5)) * 1024 * 1024;
  const studentActions = ['self', 'save', 'upload', 'shareLegacyResume', 'certificate', 'primary', 'remove', 'file'];
  const sharedActions = ['reviewRead', 'templateList', 'templateFile'];
  if (own && !studentActions.includes(action) && !sharedActions.includes(action)) fail('permission-denied', 'Staff access is required.');
  let scopedGrant;
  async function readScopedGrant(get) {
    const assigned = (await get(college.collection('accessAssignments').doc(uid))).get('roles') || [];
    const roles = await Promise.all(assigned.map(id => get(college.collection('accessRoles').doc(safeId(id)))));
    return authorization(false, roles.filter(doc => doc.exists).map(doc => doc.data()), uid);
  }
  if (!own && member.role !== 'admin') {
    const role = member.role === 'staff' && member.roleId && (await college.collection('staffRoles').doc(safeId(member.roleId)).get()).data();
    if (!role?.permissions?.includes('resumes')) {
      if (!['staff', 'coordinator'].includes(member.role) || !authorization ||
          !['directory', 'file', 'resumeVersions', 'reviewRead', 'reviewDraft', 'reviewPublish'].includes(action)) {
        fail('permission-denied', 'Resume Bank permission is required.');
      }
      const grant = await readScopedGrant(ref => ref.get());
      if (!grant('resume.view', undefined, true)) fail('permission-denied', 'Resume Bank permission is required.');
      scopedGrant = async (get, student, permission = 'resume.view') => {
        const target = college.collection('accessDirectory').doc(student);
        const scopeData = (get ? await get(target) : await target.get()).data() || {};
        const current = get ? await readScopedGrant(get) : grant;
        const row = { id: student, scopeData };
        return current('resume.view', row) && current(permission, row);
      };
    }
  }
  if (!own && studentActions.includes(action) && action !== 'file') fail('permission-denied', 'Only students can edit their career profiles.');
  const bucket = () => getStorage(app).bucket(bucketName.value());
  const object = (student, id) => bucket().file('students/' + student + '/resumes/' + id + '.pdf');
  const certificateObject = (student, id) => bucket().file('students/' + student + '/certifications/' + id + '.pdf');
  const studentRef = student => db.collection('students').doc(student);
  const resumeStatus = student => studentRef(student).collection('careerStatus').doc('resume');

  async function record(student, supplied) {
    if (scopedGrant && !await scopedGrant(undefined, student)) return null;
    const [membership, baseDoc, careerDoc, attachments, verified] = await Promise.all([
      memberRef.doc(student).get(), studentRef(student).get(), supplied ?? careers.doc(student).get(),
      db.getAll(studentRef(student).collection('attachments').doc('photo'),
        studentRef(student).collection('attachments').doc('resume'), { fieldMask: ['contentType'] }),
      studentRef(student).collection('careerStatus').doc('verifiedAcademics').get(),
    ]);
    const m = membership.data();
    const validation = verified.data() || {};
    const [photo, legacy] = attachments;
    const career = { ...careerDoc.data() };
    const verifiedFields = Object.keys(numeric).filter(key => typeof validation[key] === 'number');
    for (const key of verifiedFields) career[key] = validation[key];
    if (!m?.active || m.role !== 'student' || m.collegeId !== member.collegeId || (!own && !career.consent)) return null;
    const base = { ...baseDoc.data(), email: m.email };
    const versions = career.versions || [];
    const primary = versions.find(item => item.id === career.primary) || versions[0];
    return {
      id: student, base, career, versions, primary, verifiedFields, photo: photo.exists, legacy: legacy.exists,
      completion: score(base, career, photo.exists, Boolean(primary || legacy.exists)),
      updated: career.updatedAt?.toMillis?.() ?? null,
    };
  }

  async function download(row, id, includeLegacy = false) {
    if (id === 'legacy' && includeLegacy && row.legacy) {
      const attachment = (await studentRef(row.id).collection('attachments').doc('resume').get()).data();
      if (attachment?.content) return [attachment.content.toBuffer ? attachment.content.toBuffer() : Buffer.from(attachment.content), 'Resume'];
    }
    if (typeof id === 'string' && id.startsWith('certificate:')) {
      const attachment = safeId(id.slice('certificate:'.length));
      const certificate = row.career.certificates?.find(item => item.attachment === attachment);
      if (!certificate) fail('not-found', 'Certificate attachment is no longer available.');
      const [bytes] = await certificateObject(row.id, attachment).download();
      return [bytes, certificate.name];
    }
    const version = row.versions.find(item => item.id === (id || row.primary?.id || (row.legacy ? 'legacy' : undefined)));
    if (!version) fail('not-found', 'This resume version is no longer available.');
    const [bytes] = await object(row.id, version.id).download();
    return [bytes, version.title];
  }

  const filename = (row, descriptor = 'Resume') =>
    [row.base.name || row.id, row.base.branch, row.base.batch, descriptor].filter(Boolean)
      .map(p => String(p).replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 64)).join('_') + '.pdf';

  if (['reviewRead', 'reviewDraft', 'reviewPublish'].includes(action)) {
    return handleReview({ action, data, auth, uid, own, member, college, careers, memberRef, db, record, fail, safeId, timestamp, scopedGrant });
  }
  if (action === 'resumeVersions') {
    const row = await record(safeId(data.student));
    if (!row) fail('permission-denied', 'Resume access requires placement consent.');
    return { versions: row.versions };
  }
  if (['templateList', 'templateFile', 'templateSave', 'templateVersions'].includes(action)) {
    return handleTemplates({ action, data, own, uid, member, college, db, record, bucket, fail, safeId, timestamp });
  }

  if (action === 'self') {
    const row = await record(uid);
    if (!row) fail('permission-denied', 'Student roster access is required.');
    const inbox = await requests.doc(uid).collection('messages').orderBy('createdAt', 'desc').limit(20).get();
    return { ...row, requests: inbox.docs.map(doc => ({ message: doc.get('message'), date: doc.get('createdAt').toMillis() })) };
  }
  if (action === 'shareLegacyResume') {
    await db.runTransaction(async tx => {
      const [account, resume] = await Promise.all([tx.get(memberRef.doc(uid)), tx.get(studentRef(uid).collection('attachments').doc('resume'))]);
      if (account.get('active') !== true || account.get('role') !== 'student' || account.get('collegeId') !== member.collegeId ||
          account.get('email') !== auth.token.email) fail('permission-denied', 'Active student access is required.');
      if (!resume.exists || resume.get('contentType') !== 'application/pdf') fail('failed-precondition', 'Upload a resume before sharing.');
      tx.set(careers.doc(uid), { consent: true, updatedAt: timestamp() }, { merge: true });
    });
    return {};
  }
  if (action === 'save') {
    const next = profileInput(data);
    const ref = careers.doc(uid);
    const removed = await db.runTransaction(async tx => {
      const previous = (await tx.get(ref)).data();
      const ids = new Set((previous?.certificates || []).flatMap(item => item.attachment || []));
      next.certificates = next.certificates.map(item => ({
        ...item, attachment: ids.has(item.attachment) ? item.attachment : '',
      }));
      const verification = (await tx.get(studentRef(uid).collection('careerStatus').doc('verifiedAcademics'))).data();
      for (const key of Object.keys(numeric)) {
        if (typeof verification?.[key] === 'number') next[key] = verification[key];
      }
      tx.set(ref, { ...next, updatedAt: timestamp(), createdAt: previous?.createdAt ?? timestamp(),
        history: [Date.now(), ...(previous?.history || [])].slice(0, 20) }, { merge: true });
      return [...ids].filter(id => !next.certificates.some(item => item.attachment === id));
    });
    for (const id of removed) await certificateObject(uid, id).delete({ ignoreNotFound: true }).catch(console.error);
    return {};
  }
  if (action === 'upload' || action === 'certificate') {
    const title = clean(data.title, action === 'certificate' ? 500 : 80);
    const original = clean(data.filename, 160);
    if (!title || !/\.pdf$/i.test(original) || typeof data.content !== 'string' ||
      data.content.length > Math.ceil(maxBytes / 3) * 4) fail('invalid-argument', 'Choose a PDF up to 5 MB and enter a title.');
    const bytes = Buffer.from(data.content, 'base64');
    if (bytes.length > maxBytes || !/^%PDF-[12]\.\d/.test(bytes.subarray(0, 12).toString()) ||
      !/%%EOF\s*$/.test(bytes.subarray(-1024).toString())) fail('invalid-argument', 'The file must be a valid PDF up to 5 MB.');
    const id = randomUUID();
    if (action === 'certificate') {
      const attachment = certificateObject(uid, id);
      await attachment.save(bytes, { contentType: 'application/pdf', resumable: false });
      let previous;
      try {
        previous = await db.runTransaction(async tx => {
          const ref = careers.doc(uid);
          const certificates = (await tx.get(ref)).get('certificates') || [];
          const index = data.index;
          if (!Number.isInteger(index) || certificates[index]?.name !== title) fail('failed-precondition', 'Save the certificate before attaching a PDF.');
          const old = certificates[index].attachment;
          certificates[index] = { ...certificates[index], attachment: id };
          tx.update(ref, { certificates, updatedAt: timestamp() });
          return old;
        });
      } catch (error) {
        await attachment.delete({ ignoreNotFound: true }).catch(console.error);
        throw error;
      }
      if (previous) await certificateObject(uid, previous).delete({ ignoreNotFound: true }).catch(console.error);
      return {};
    }
    await object(uid, id).save(bytes, { contentType: 'application/pdf', resumable: false });
    const replacement = data.replace ? safeId(data.replace) : '';
    let previousId;
    try {
      previousId = await db.runTransaction(async tx => {
        const ref = careers.doc(uid);
        const career = (await tx.get(ref)).data() || {};
        const versions = career.versions || [];
        const previous = versions.find(item => item.id === replacement);
        if (replacement && !previous) fail('not-found', 'Version to replace was removed.');
        if (previous && (await tx.get(college.collection('resumeReviewVersions').doc(uid + '~' + previous.id))).exists) {
          fail('failed-precondition', 'Upload a new version to preserve the reviewed resume.');
        }
        if (!previous && versions.length >= 30) fail('resource-exhausted', 'Keep up to 30 resume versions.');
        const version = { id, title, original, size: bytes.length, mime: 'application/pdf',
          version: Math.max(0, ...versions.map(item => Number(item.version) || 0)) + 1,
          revisionRemarks: clean(data.revisionRemarks, 900),
          uploaded: previous?.uploaded ?? Date.now(), modified: Date.now() };
        tx.set(resumeStatus(uid), { available: true });
        tx.set(ref, { versions: [...versions.filter(item => item.id !== replacement), version],
          primary: data.makePrimary === true || !career.primary || career.primary === replacement ? id : career.primary,
          ...(data.shareForReview === true ? { consent: true } : {}), updatedAt: timestamp() }, { merge: true });
        tx.create(college.collection('resumeVersionEvents').doc(), { actor: uid, student: uid, version: id, action: 'Upload', createdAt: timestamp() });
        return previous?.id;
      });
    } catch (error) {
      await object(uid, id).delete({ ignoreNotFound: true }).catch(console.error);
      throw error;
    }
    if (previousId) await object(uid, previousId).delete({ ignoreNotFound: true }).catch(console.error);
    return {};
  }
  if (action === 'primary' || action === 'remove') {
    const id = safeId(data.id);
    await db.runTransaction(async tx => {
      const ref = careers.doc(uid);
      const career = (await tx.get(ref)).data() || {};
      if (!career.versions?.some(item => item.id === id)) fail('not-found', 'Resume version was removed.');
      if (action === 'remove' && (await tx.get(college.collection('resumeReviewVersions').doc(uid + '~' + id))).exists) {
        fail('failed-precondition', 'Reviewed resume versions are kept with their feedback.');
      }
      const versions = action === 'remove' ? career.versions.filter(item => item.id !== id) : career.versions;
      if (!versions.length) tx.delete(resumeStatus(uid));
      tx.update(ref, { versions, primary: action === 'primary' ? id : career.primary === id ? versions[0]?.id ?? null : career.primary,
        updatedAt: timestamp() });
    });
    if (action === 'remove') await object(uid, id).delete({ ignoreNotFound: true }).catch(console.error);
    return {};
  }
  if (action === 'file') {
    const row = await record(own ? uid : safeId(data.student));
    if (!row) fail('permission-denied', 'Resume access requires placement consent.');
    const [bytes, title] = await download(row, data.id || row.primary?.id || (row.legacy ? 'legacy' : undefined), true);
    if (!own) await logs.add({ actor: uid, action: 'Resume access', students: [row.id], success: 1, skipped: 0, createdAt: timestamp() });
    return { content: bytes.toString('base64'), filename: filename(row, title) };
  }

  const staffMeta = college.collection('careerStaff');
  async function staffRecord(student, supplied) {
    const row = await record(student, supplied);
    if (!row) return null;
    const meta = scopedGrant ? undefined : (await staffMeta.doc(student).get()).data();
    return { ...row, notes: meta?.notes ?? '', placement: meta?.placement ?? 'Unspecified' };
  }

  if (action === 'directory' || action === 'matching') {
    const filter = data.filter || {};
    const master = await readAcademicMaster(db);
    const split = value => clean(value, 500).toLowerCase().split(',').map(item => item.trim()).filter(Boolean);
    const exact = (value, selected) => !selected || String(value ?? '').toLowerCase() === clean(selected).toLowerCase();
    const includes = (value, selected) => !selected || String(value ?? '').toLowerCase().includes(clean(selected).toLowerCase());
    const bounds = (value, selected, compare) => !selected || (value != null && compare(Number(value), Number(selected)));
    const metrics = { registered: 0, shortlisted: 0, shared: 0, withResume: 0, complete: 0, recent: 0, departments: {}, skills: {}, review: {} };
    const choices = { campus: new Set(), branch: new Set(), academic: new Set() };
    const selected = [];
    let count = 0;
    let pageCursor;
    const cursor = data.cursor ? safeId(data.cursor) : '';
    const limit = 25;
    const cutoff = Date.now() - 30 * 86400000;
    const requiredSkills = split(filter.skills);
    // Walk small batches so matches and statistics span the directory without returning private
    // records outside the requested page. The consent index excludes unshared profiles.
    for (;;) {
      let query = careers.where('consent', '==', true).orderBy(FieldPath.documentId()).limit(50);
      if (pageCursor) query = query.startAfter(pageCursor);
      const page = await query.get();
      const batch = await Promise.all(page.docs.map(doc => staffRecord(doc.id, doc)));
      const versionRows = action === 'directory' ? batch.filter(row => row?.primary) : [];
      const states = versionRows.length ? await db.getAll(...versionRows.map(row =>
        college.collection('resumeReviewVersions').doc(row.id + '~' + row.primary.id)), { fieldMask: ['status', 'reviewerName', 'publishedId'] }) : [];
      const mapped = new Map(versionRows.map((row, index) => [row.id, states[index].data()]));
      for (const row of batch) {
        if (!row) continue;
        const { base, career } = row;
        const department = career.department || base.branch || 'Unspecified';
        const skills = (career.skills || []).map(item => item.name.toLowerCase());
        const resume = Boolean(row.primary || row.legacy);
        const state = mapped.get(row.id);
        const pending = row.primary && row.career.latestReview && row.career.latestReview.version !== row.primary.id ? 'Resubmitted' : 'Pending Review';
        row.resumeReview = { status: !resume ? 'Not Uploaded' : state?.status || pending, reviewer: state?.reviewerName || '' };
        metrics.review[row.resumeReview.status] = (metrics.review[row.resumeReview.status] || 0) + 1;
        if (base.campus) choices.campus.add(base.campus);
        if (base.branch) choices.branch.add(base.branch);
        if (base.semester) choices.academic.add(String(Math.ceil(base.semester / 2)));
        metrics.shared++;
        if (resume) {
          metrics.withResume++;
          if (row.primary?.modified >= cutoff) metrics.recent++;
          Object.defineProperty(metrics.departments, department, {
            value: (Object.hasOwn(metrics.departments, department) ? metrics.departments[department] : 0) + 1,
            enumerable: true, configurable: true,
          });
        }
        if (row.completion === 100) metrics.complete++;
        for (const skill of skills) {
          Object.defineProperty(metrics.skills, skill, {
            value: (Object.hasOwn(metrics.skills, skill) ? metrics.skills[skill] : 0) + 1,
            enumerable: true, configurable: true,
          });
        }
        if (!includes([base.name, base.eligibilityNumber].join(' '), filter.search) ||
            (filter.campus && canonicalCampus(base.campusId || base.campus, master) !== filter.campus) ||
            !exact(lookup(master.branches, base.branchId || base.branch)?.id || base.branch, filter.branch) ||
            (filter.queue === 'true' && ['Not Uploaded', 'Approved'].includes(row.resumeReview.status)) ||
            (filter.history === 'true' && !row.career.latestReview) ||
            !exact(row.resumeReview.status, filter.reviewStatus) ||
            (filter.department && !split(filter.department).includes(department.toLowerCase())) ||
            !exact(base.program, filter.degree) || !exact(base.batch, filter.graduation) ||
            !exact(Math.ceil(base.semester / 2), filter.academic) || !exact(career.backlogs, filter.backlogs) ||
            !bounds(career.cgpa, filter.minCgpa, (a, b) => a >= b) ||
            !bounds(career.cgpa, filter.maxCgpa, (a, b) => a <= b) ||
            !bounds(row.completion, filter.completion, (a, b) => a >= b) ||
            (requiredSkills.length && !(filter.skillMode === 'OR' ? requiredSkills.some(s => skills.includes(s)) : requiredSkills.every(s => skills.includes(s)))) ||
            !includes(career.certificates?.map(item => item.name).join(' '), filter.certification) ||
            !includes(career.roles, filter.role) || !exact(row.placement, filter.placement) ||
            !exact(career.experience?.length ? 'Yes' : 'No', filter.internship) ||
            !exact(resume ? 'Yes' : 'No', filter.resume) ||
            (filter.modified && !(row.primary?.modified >= Date.parse(filter.modified)))) continue;
        count++;
        if (action === 'matching') {
          if (count > 100) fail('resource-exhausted', 'Narrow the filters to select up to 100 students.');
          selected.push(row.id);
        } else if ((row.id > cursor) && selected.length <= limit) {
          selected.push(row);
        }
      }
      if (page.size < 50) break;
      pageCursor = page.docs.at(-1).id;
    }
    if (action === 'matching') return { ids: selected };
    const [registered, lists] = scopedGrant ? [null, null] : await Promise.all([
      memberRef.where('collegeId', '==', member.collegeId).where('role', '==', 'student').where('active', '==', true).count().get(),
      shortlists.select('students').get(),
    ]);
    metrics.registered = registered ? registered.data().count : metrics.shared;
    metrics.shortlisted = lists ? new Set(lists.docs.flatMap(doc => doc.get('students') || [])).size : 0;
    return { rows: selected.slice(0, limit), count, metrics, scoped: Boolean(scopedGrant), master: Object.fromEntries(Object.entries(choices).map(([key, set]) =>
      [key, [...set].sort()])), next: selected.length > limit ? selected[limit - 1].id : null };
  }
  if (action === 'notes') {
    const student = safeId(data.student);
    if (!await record(student)) fail('permission-denied', 'Student is outside the shared directory.');
    const placement = clean(data.placement);
    if (!['Unspecified', 'Seeking', 'Interviewing', 'Placed'].includes(placement)) fail('invalid-argument', 'Choose a placement status.');
    await staffMeta.doc(student).set({ notes: clean(data.notes, 3000), placement, actor: uid, updatedAt: timestamp() });
    return {};
  }
  if (action === 'activity') {
    const [lists, exports] = await Promise.all([
      shortlists.orderBy('updatedAt', 'desc').limit(50).get(),
      logs.orderBy('createdAt', 'desc').limit(50).get(),
    ]);
    return { lists: lists.docs.map(doc => ({ ...doc.data(), id: doc.id })),
      history: exports.docs.map(doc => ({ ...doc.data(), date: doc.get('createdAt').toMillis() })) };
  }
  if (action === 'shortlist' || action === 'request' || action === 'export') {
    if (!Array.isArray(data.students) || data.students.length > 100) fail('invalid-argument', 'Select up to 100 students at a time.');
    const students = [...new Set(data.students.map(safeId))];
    const rows = (await Promise.all(students.map(student => staffRecord(student)))).filter(Boolean);
    if (action === 'shortlist') {
      const name = clean(data.name, 100);
      if (!name) fail('invalid-argument', 'Enter a shortlist name.');
      await (data.id ? shortlists.doc(safeId(data.id)) : shortlists.doc()).set({
        name, remarks: clean(data.remarks, 1500), students: rows.map(row => row.id), actor: uid, updatedAt: timestamp(),
      });
      return {};
    }
    if (action === 'request') {
      const message = clean(data.message, 1000);
      if (!message || !rows.length) fail('invalid-argument', 'Select students and enter an update request.');
      const batch = db.batch();
      for (const row of rows) batch.create(requests.doc(row.id).collection('messages').doc(), {
        message, actor: uid, createdAt: timestamp(),
      });
      await batch.commit();
      return { success: rows.length };
    }
    const format = data.format;
    if (!['csv', 'zip', 'combined'].includes(format) || !students.length) fail('invalid-argument', 'Choose students and an export format.');
    if (format !== 'csv' && rows.length > 20) fail('resource-exhausted', 'Select up to 20 students per ZIP.');
    let skipped = students.length - rows.length;
    let success = rows.length;
    let output = Buffer.from('\ufeff' + csv(rows, await readAcademicMaster(db)));
    if (format !== 'csv') {
      const zip = new JSZip();
      if (format === 'combined') zip.file('Student_Information.csv', output);
      success = 0;
      let total = 0;
      for (const row of rows) {
        try {
          const [bytes] = await download(row, row.primary?.id ?? 'legacy', true);
          if (total + bytes.length > 15 * 1024 * 1024) { skipped++; continue; }
          total += bytes.length;
          const department = (row.career.department || row.base.branch || 'General').replace(/[^\p{L}\p{N}_-]+/gu, '_');
          zip.file('Resumes/' + department + '/' + row.id + '_' + filename(row), bytes);
          success++;
        } catch (error) {
          console.error('Resume export skipped a file', error.code);
          skipped++;
        }
      }
      output = await zip.generateAsync({ type: 'nodebuffer' });
    }
    await logs.add({ actor: uid, action: format.toUpperCase(), students: rows.map(row => row.id), success, skipped, createdAt: timestamp() });
    return { content: output.toString('base64'), filename: 'CampusConnect_Resume_Export.' + (format === 'csv' ? 'csv' : 'zip'), success, skipped };
  }
  fail('invalid-argument', 'Unknown Resume Bank operation.');
});
exports.userAccess = require('./user-access.cjs').userAccess;
exports.campusAssistant = require('./campus-assistant.cjs').campusAssistant;
exports.ojtManagement = require('./ojt.cjs').ojtManagement;
exports.academicMaster = require('./academic-master.cjs').academicMaster;

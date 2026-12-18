const { randomUUID } = require('node:crypto');
const { canonicalCampus, lookup, readAcademicMaster } = require('./academic-data.cjs');
const { validAcademicTarget } = require('./academic-paths.mjs');

const annotationTypes = ['pen', 'highlight', 'underline', 'strike', 'circle', 'rectangle', 'arrow', 'text', 'pin', 'tick', 'cross'];
const colors = ['#cf253a', '#ffd637', '#16804c', '#2859bb', '#222222'];
const text = (value, limit = 300) => typeof value === 'string' ? value.trim().slice(0, limit) : '';

function reviewContent(input, invalid) {
  const annotations = input?.annotations;
  if (!Array.isArray(annotations) || annotations.length > 200) invalid('Reviews support up to 200 annotations.');
  const ids = new Set();
  const marks = annotations.map(mark => {
    if (!mark || !/^[\w-]{1,80}$/.test(mark.id) || ids.has(mark.id) ||
        !annotationTypes.includes(mark.type) || !Number.isInteger(mark.page) || mark.page < 1 || mark.page > 200 ||
        !Array.isArray(mark.points) || !mark.points.length || mark.points.length > 256 ||
        !mark.points.every(point => Array.isArray(point) && point.length === 2 && point.every(value => Number.isFinite(value) && value >= 0 && value <= 1))) {
      invalid('One or more PDF annotations are invalid.');
    }
    ids.add(mark.id);
    return { id: mark.id, type: mark.type, page: mark.page, color: colors.includes(mark.color) ? mark.color : colors[0],
      width: Math.min(12, Math.max(1, Number(mark.width) || 2)), text: text(mark.text, 1000),
      category: text(mark.category, 80), priority: text(mark.priority, 60),
      points: mark.points.map(([x, y]) => ({ x: Math.round(x * 100000) / 100000, y: Math.round(y * 100000) / 100000 })) };
  });
  const feedback = Object.fromEntries(['summary', 'strengths', 'improvements', 'required', 'recommended', 'remarks']
    .map(field => [field, text(input.feedback?.[field], 2400)]));
  const checklist = Object.fromEntries(Object.entries(input.checklist || {}).slice(0, 18).filter(([key, value]) =>
    /^[a-z][a-z ]{1,45}$/i.test(key) && ['Meets expectations', 'Needs improvement', 'Not applicable'].includes(value)));
  const content = { annotations: marks, feedback, checklist };
  if (Buffer.byteLength(JSON.stringify(content)) > 180000) invalid('This review exceeds the annotation limit. Remove some marks and retry.');
  return content;
}

async function handleReview({ action, data, auth, uid, own, member, college, careers, memberRef, db, record, fail, safeId, timestamp, scopedGrant }) {
  const student = own ? uid : safeId(data.student);
  const row = await record(student);
  if (!row) fail('permission-denied', 'Resume access requires active membership and placement consent.');
  const id = safeId(data.version);
  if (!row.versions.some(version => version.id === id)) fail('not-found', 'Choose a stored resume version.');
  const ref = college.collection('resumeReviewVersions').doc(student + '~' + id);
  const events = ref.collection('published');
  if (action === 'reviewRead') {
    const [state, history] = await Promise.all([ref.get(), events.orderBy('createdAt', 'desc').limit(25).get()]);
    const value = state.data() || {};
    const edit = !own && (!scopedGrant || await scopedGrant(undefined, student, 'resume.review')) && (!value.reviewer || value.reviewer === uid);
    return { status: value.status || 'Pending Review', ...(own ? {} : { ...(edit ? { draft: value.draft } : {}), reviewer: value.reviewer,
      revision: value.revision || value.draft?.revision || 0, editable: edit,
      canPublish: edit && (!scopedGrant || await scopedGrant(undefined, student, 'resume.publish')) }),
      history: history.docs.map(item => ({ id: item.id, ...item.data(), date: item.get('createdAt')?.toMillis() || 0 })) };
  }
  if (own) fail('permission-denied', 'Review editing requires TNP access.');
  const content = reviewContent(data.content, message => fail('invalid-argument', message));
  const publish = action === 'reviewPublish';
  const outcome = data.outcome;
  if (publish && !['Approved', 'Revision Required', 'Feedback'].includes(outcome)) fail('invalid-argument', 'Choose a review outcome.');
  const deadline = text(data.deadline, 10);
  if (deadline && (!/^\d{4}-\d{2}-\d{2}$/.test(deadline) || !Number.isFinite(Date.parse(deadline)) ||
      new Date(deadline).toISOString().slice(0, 10) !== deadline)) fail('invalid-argument', 'Enter a valid revision deadline.');
  const requestId = publish ? safeId(data.requestId) : '';
  return db.runTransaction(async tx => {
    const [old, current, actor, target, publication] = await Promise.all([tx.get(ref), tx.get(careers.doc(student)),
      tx.get(memberRef.doc(uid)), tx.get(memberRef.doc(student)), publish ? tx.get(events.doc(requestId)) : Promise.resolve(null)]);
    const live = actor.data();
    if (!live?.active || live.collegeId !== member.collegeId || live.email !== auth.token.email ||
        !target.get('active') || target.get('collegeId') !== member.collegeId || target.get('role') !== 'student' ||
        !current.get('consent') || !current.get('versions')?.some(version => version.id === id)) fail('permission-denied', 'Resume review access changed.');
    if (scopedGrant) {
      if (!['staff', 'coordinator'].includes(live.role) || !await scopedGrant(ref => tx.get(ref), student, 'resume.review') ||
        (publish && !await scopedGrant(ref => tx.get(ref), student, 'resume.publish'))) fail('permission-denied', 'Resume review permission is required for this student.');
    } else if (live.role !== 'admin') {
      const role = live.role === 'staff' && live.roleId && (await tx.get(college.collection('staffRoles').doc(safeId(live.roleId)))).data();
      if (!role?.permissions?.includes('resumes')) fail('permission-denied', 'Resume Bank access changed.');
    }
    if (publication?.exists) {
      if (publication.get('reviewer') !== uid) fail('permission-denied', 'This publication belongs to another reviewer.');
      return { revision: old.get('revision') || 0, publishedId: requestId };
    }
    const previous = old.data() || {};
    if (previous.reviewer && previous.reviewer !== uid) fail('failed-precondition', 'Another reviewer owns this draft.');
    if ((previous.revision || previous.draft?.revision || 0) !== data.revision) fail('aborted', 'The draft changed. Reopen this version before editing.');
    const revision = data.revision + 1;
    const reviewerName = text(live.name || auth.token.name || live.email);
    const status = publish ? (outcome === 'Feedback' ? previous.status || 'Pending Review' : outcome) : previous.status || 'Under Review';
    if (publish) {
      tx.create(events.doc(requestId), { ...content, version: id, reviewer: uid, reviewerName, outcome,
        previousStatus: previous.status || 'Pending Review', status, deadline, instructions: text(data.instructions, 2400), createdAt: timestamp() });
      tx.set(ref, { student, version: id, status, reviewer: null, reviewerName, publishedId: requestId, draft: null, revision, updatedAt: timestamp() });
      tx.set(careers.doc(student), { latestReview: { version: id, id: requestId, outcome, reviewerName, date: Date.now(),
        count: content.annotations.length, summary: text(content.feedback.summary, 220) } }, { merge: true });
    } else {
      tx.set(ref, { student, version: id, status, reviewer: uid, reviewerName, publishedId: previous.publishedId || null,
        draft: content, revision, updatedAt: timestamp() });
    }
    return { revision, publishedId: requestId };
  });
}

const formats = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text' };

async function templateFile(input, invalid) {
  if (!input || typeof input.content !== 'string' || input.content.length > 7 * 1024 * 1024) invalid('Choose a document up to 5 MB.');
  const name = text(input.name, 140).replace(/[\\/]/g, '_');
  const format = name.split('.').at(-1)?.toLowerCase();
  const bytes = Buffer.from(input.content, 'base64');
  if (!Object.hasOwn(formats, format) || !bytes.length || bytes.length > 5 * 1024 * 1024) invalid('Choose a DOCX, ODT or PDF up to 5 MB.');
  if (format === 'pdf') {
    if (!bytes.subarray(0, 8).toString().startsWith('%PDF-')) invalid('The PDF signature is invalid.');
  } else {
    const JSZip = require('jszip');
    const zip = await JSZip.loadAsync(bytes).catch(() => null);
    const mime = zip?.file('mimetype');
    const document = format === 'docx' ? zip?.file('word/document.xml') && zip.file('[Content_Types].xml')
      : mime && mime._data.uncompressedSize <= 100 && (await mime.async('string')) === formats.odt && zip.file('content.xml');
    if (!document || Object.keys(zip.files).some(key => /(?:vbaProject|^Scripts\/|^Basic\/)/i.test(key))) invalid('Choose a valid editable document without macros.');
  }
  return { bytes, name, format, size: bytes.length };
}

async function handleTemplates({ action, data, own, uid, member, college, db, record, bucket, fail, safeId, timestamp }) {
  const library = college.collection('resumeTemplates');
  const master = await readAcademicMaster(db);
  function targetOf(entry) {
    const programme = lookup(master.programmes, entry.program)?.id || entry.program || '';
    const branch = lookup(master.branches.filter(record =>
      !programme || !record.programmeIds?.length || record.programmeIds.includes(programme)), entry.branch)?.id || entry.branch || '';
    return { campus: canonicalCampus(entry.campus, master) || entry.campus || '', programme, branch, year: entry.academic || '' };
  }
  const applicable = (entry, base) => {
    const campus = canonicalCampus(base.campusId || base.campus, master);
    const programme = lookup(master.programmes, base.programmeId || base.program)?.id || base.program;
    const branch = lookup(master.branches, base.branchId || base.branch)?.id || base.branch;
    return validAcademicTarget(master, targetOf(entry)) && (!entry.campus || Boolean(campus && canonicalCampus(entry.campus, master) === campus)) &&
      (!entry.program || text(lookup(master.programmes, entry.program)?.id || entry.program).toLowerCase() === text(programme).toLowerCase()) &&
      (!entry.branch || text(lookup(master.branches, entry.branch)?.id || entry.branch).toLowerCase() === text(branch).toLowerCase()) &&
      (!entry.academic || entry.academic === String(base.academicYear || Math.ceil(base.semester / 2)));
  };
  const base = own ? (await record(uid))?.base : null;
  if (own && !base) fail('permission-denied', 'Active student access is required.');
  const visible = entry => !own || (entry.state === 'Published' && applicable(entry, base));
  if (action === 'templateList') {
    const query = own ? library.where('state', '==', 'Published') : library;
    const page = await query.limit(100).get();
    return { manages: !own && member.role === 'admin', rows: page.docs.flatMap(doc => visible(doc.data()) ?
      [{ ...doc.data(), id: doc.id, updated: doc.get('updatedAt')?.toMillis() || 0 }] : []) };
  }
  const ref = data.id ? library.doc(safeId(data.id)) : library.doc();
  const filePath = (version, variant) => 'resume-templates/' + college.id + '/' + ref.id + '/' + version + '/' + variant;
  if (action === 'templateVersions') {
    if (own || member.role !== 'admin') fail('permission-denied', 'Institution administrator access is required.');
    const result = await ref.collection('versions').orderBy('uploadedAt', 'desc').limit(25).get();
    return { rows: result.docs.map(doc => ({ id: doc.id, name: doc.get('editable')?.name, date: doc.get('uploadedAt')?.toMillis() || 0 })) };
  }
  if (action === 'templateFile') {
    const entry = (await ref.get()).data();
    if (!entry || !visible(entry)) fail('not-found', 'Template is unavailable.');
    const id = own ? entry.current : safeId(data.version || entry.current);
    const version = (await ref.collection('versions').doc(id).get()).data();
    const variant = data.preview === true ? 'preview' : 'editable';
    const asset = version?.[variant];
    if (!asset) fail('not-found', 'This template file is unavailable.');
    const [bytes] = await bucket().file(filePath(id, variant)).download();
    return { content: bytes.toString('base64'), filename: asset.name, mime: formats[asset.format] };
  }
  if (own || member.role !== 'admin') fail('permission-denied', 'Institution administrator access is required.');
  const input = data.template || {};
  const entry = Object.fromEntries(['title', 'description', 'category', 'campus', 'program', 'branch', 'academic', 'label', 'instructions']
    .map(key => [key, text(input[key], ['description', 'instructions'].includes(key) ? 1600 : 140)]));
  if (!entry.title || !['Draft', 'Published', 'Archived'].includes(input.state)) fail('invalid-argument', 'Enter a title and choose a publication status.');
  const invalid = message => fail('invalid-argument', message);
  for (const [field, group] of Object.entries({ campus: 'campuses', program: 'programmes', branch: 'branches' })) {
    if (!entry[field]) continue;
    const entries = field === 'branch' && entry.program ? master.branches.filter(record =>
      !record.programmeIds?.length || record.programmeIds.includes(entry.program)) : master[group];
    const target = lookup(entries, entry[field]);
    if (!target?.active && input.state === 'Published') invalid('Choose active academic targets before publishing.');
    if (target) entry[field] = target.id;
  }
  if (entry.academic && !/^[1-8]$/.test(entry.academic)) invalid('Choose a valid academic year.');
  const target = { campus: entry.campus, programme: entry.program, branch: entry.branch, year: entry.academic };
  if (input.state !== 'Archived' && !validAcademicTarget(master, target)) {
    invalid('No branches are configured for this campus and programme, or the selected academic year is unavailable.');
  }
  const editable = input.editable ? await templateFile(input.editable, invalid) : null;
  const preview = input.preview ? await templateFile(input.preview, invalid) : null;
  if (preview && (preview.format !== 'pdf' || !editable)) invalid('Add a PDF preview with a template document.');
  const id = randomUUID();
  const uploads = [['editable', editable], ['preview', preview]].filter(([, asset]) => asset);
  try {
    for (const [variant, asset] of uploads) await bucket().file(filePath(id, variant)).save(asset.bytes,
      { contentType: formats[asset.format], resumable: false, preconditionOpts: { ifGenerationMatch: 0 } });
    await db.runTransaction(async tx => {
      const [prior, actor, catalogue] = await Promise.all([tx.get(ref), tx.get(db.collection('memberships').doc(uid)),
        tx.get(db.collection('academicMaster').doc('catalog'))]);
      if (!actor.get('active') || actor.get('role') !== 'admin' || actor.get('collegeId') !== college.id) {
        fail('permission-denied', 'Institution administrator access changed.');
      }
      if (!prior.exists && !editable) invalid('Add a template document.');
      if (input.state !== 'Archived' && !validAcademicTarget(catalogue.data() || master, target)) {
        fail('failed-precondition', 'The academic catalogue changed. Choose an active academic combination.');
      }
      const current = editable ? id : prior.get('current');
      if (editable) tx.create(ref.collection('versions').doc(id), { ...Object.fromEntries(uploads.map(([variant, { bytes, ...metadata }]) =>
        [variant, metadata])), uploadedAt: timestamp(), actor: uid });
      tx.set(ref, { ...entry, state: input.state, recommended: input.recommended === true, current, format: editable?.format || prior.get('format'),
        hasPreview: editable ? Boolean(preview) : prior.get('hasPreview') === true, createdAt: prior.get('createdAt') || timestamp(),
        updatedAt: timestamp(), actor: uid });
      tx.create(ref.collection('events').doc(), { actor: uid, action: editable ? 'Upload' : 'Update',
        before: prior.get('state') || null, after: input.state, version: current, createdAt: timestamp() });
    });
  } catch (error) {
    await Promise.allSettled(uploads.map(([variant]) => bucket().file(filePath(id, variant)).delete({ ignoreNotFound: true })));
    throw error;
  }
  return { id: ref.id };
}

module.exports = { handleReview, handleTemplates, reviewContent };

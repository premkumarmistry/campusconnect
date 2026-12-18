const { getApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { HttpsError, onCall } = require('firebase-functions/v2/https');
const { jobPortalRestricted } = require('./job-portal-access.cjs');
const { seed, canonicalCampus, lookup, readAcademicMaster } = require('./academic-data.cjs');

const clean = (value, max = 600) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const normalized = value => clean(value).toLowerCase();
const key = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);
const fail = (code, message) => { throw new HttpsError(code, message); };
const time = () => FieldValue.serverTimestamp();
const staffRoles = ['admin', 'staff', 'coordinator'];

function queryFilters(prompt) {
  const text = normalized(prompt);
  const batch = /\b(20\d{2}|2100)\b/.exec(text);
  const days = /(?:within|next)\s+(\d{1,2}|seven|one|two|three)\s+days?/.exec(text);
  const cgpa = /\bcgpa\s*(above|over|>=|at least|greater than|below|under|<=|at most|>|<)\s*(10(?:\.0+)?|[0-9](?:\.\d+)?)(?![\d.])/.exec(text);
  const department = /\b(cse|ece|eee|it|mechanical|civil|ai\/ml)\s+(?:department|students?|graduates?)\b|\b(?:department|branch)\s*[:=]\s*([a-z][\w /-]{1,24}?)(?=,|\bwith\b|\band\b|$)/.exec(text);
  const skills = /\b(?:skills?\s*[:=]|with)\s*((?:(?!\bcgpa\b|\bgraduation\b|\bfrom\b|\babove\b|\binterested\b)[\w+#.,/ &-])+?)\s*(?:\bskills?\b|$)/.exec(text);
  const wordDays = { seven: 7, one: 1, two: 2, three: 3 };
  return { batch: batch ? Number(batch[1]) : null, days: days ? Number(days[1]) || wordDays[days[1]] || null : null,
    cgpa: cgpa ? { operator: cgpa[1], value: Number(cgpa[2]) } : null,
    department: department ? (department[1] || department[2]).trim() : '',
    skills: skills && !/\b(?:resume|missing|backlogs|stipend|pending)\b/.test(skills[1])
      ? skills[1].split(/,|\band\b/).map(value => value.trim()).filter(Boolean).slice(0, 8) : [],
    internship: /\binternships?\b/.test(text), unplaced: /\bunplaced\b/.test(text), missingResume: /(?:without|no|missing|not uploaded).{0,18}resumes?|resumes?.{0,15}missing/.test(text),
  };
}

function eligibility(job, profile, now, master = seed) {
  const reasons = [];
  let unknown = false;
  const campus = job.eligibleCampuses?.length ? job.eligibleCampuses : job.eligibleCampus ? [job.eligibleCampus] : [];
  if (job.closedAt || job.applicationEnabled !== true) reasons.push('Applications are closed.');
  const deadline = job.deadline ? Date.parse(job.deadline + 'T18:30:00Z') : null;
  if (job.deadline && !Number.isFinite(deadline)) unknown = true;
  if (deadline != null && deadline <= now) reasons.push('The application deadline has passed.');
  const ownCampus = canonicalCampus(profile?.campusId || profile?.campus, master);
  if (campus.length && !ownCampus) unknown = true;
  else if (campus.length && !campus.some(value => canonicalCampus(value, master) === ownCampus)) reasons.push('Your campus is outside the published campus list.');
  if (job.eligibleYear && !profile?.batch) unknown = true;
  else if (job.eligibleYear && Number(job.eligibleYear) !== profile.batch) reasons.push('Your graduation year differs from the published requirement.');
  return { status: reasons.length ? 'Not eligible' : unknown ? 'Needs review' : 'Meets portal eligibility',
    reasons, closesAt: Number.isFinite(deadline) ? deadline : null };
}

function skillCoverage(summary, skills) {
  const line = clean(summary, 12000).split(/\r?\n/).find(text => /^\s*(?:required|mandatory) skills\s*:/i.test(text));
  if (!line || !skills.length) return null;
  const required = [...new Set(line.slice(line.indexOf(':') + 1).split(/[,;|]/).map(normalized).filter(Boolean))].slice(0, 20);
  if (!required.length || required.some(skill => skill.length > 60)) return null;
  const owned = new Set(skills.map(normalized));
  const matched = required.filter(skill => owned.has(skill));
  return { percent: Math.round(matched.length / required.length * 100), matched, missing: required.filter(skill => !owned.has(skill)) };
}

function compareCgpa(actual, rule) {
  if (!rule) return true;
  if (typeof actual !== 'number') return false;
  if (['above', 'over', 'greater than', '>'].includes(rule.operator)) return actual > rule.value;
  if (['below', 'under', '<'].includes(rule.operator)) return actual < rule.value;
  return ['<=', 'at most'].includes(rule.operator) ? actual <= rule.value : actual >= rule.value;
}

exports.queryFilters = queryFilters;
exports.eligibility = eligibility;
exports.compareCgpa = compareCgpa;
exports.skillCoverage = skillCoverage;

exports.campusAssistant = onCall({ timeoutSeconds: 35 }, async ({ auth, data }) => {
  if (!auth?.token.email_verified || !key(auth.uid)) fail('unauthenticated', 'Sign in with a verified account.');
  const db = getFirestore(getApp(), process.env.CAREER_DATABASE_ID || 'default');
  const uid = auth.uid;
  const members = db.collection('memberships');
  const studentRef = db.collection('students').doc(uid);
  const member = (await members.doc(uid).get()).data();
  if (!member?.active || !key(member.collegeId) || member.email !== auth.token.email ||
      !(member.role === 'student' || staffRoles.includes(member.role))) fail('permission-denied', 'Active roster access is required.');
  const student = member.role === 'student';
  const admin = member.role === 'admin';
  const college = db.collection('colleges').doc(member.collegeId);
  const settingsRef = college.collection('assistantSettings').doc('config');
  const usageRef = college.collection('assistantUsage');
  const histories = college.collection('assistantUsers').doc(uid).collection('conversations');
  const settings = (await settingsRef.get()).data() || {};
  const staffRole = member.role === 'staff' && key(member.roleId)
    ? (await college.collection('staffRoles').doc(member.roleId).get()).data() : null;
  const permits = grant => admin || staffRole?.permissions?.includes(grant);
  const canJobs = student || member.role === 'coordinator' || permits('jobs') || permits('reports');
  const canDirectory = !student && permits('resumes');
  const action = data?.action;
  if (action === 'settings') {
    if (!admin) fail('permission-denied', 'Administrator access is required.');
    if (data.update) {
      const daily = Number(data.update.daily);
      const monthly = Number(data.update.monthly);
      if (!Number.isInteger(daily) || !Number.isInteger(monthly) || daily < 1 || daily > 100 ||
          monthly < daily || monthly > 1500) fail('invalid-argument', 'Use a daily limit of 1?100 and a monthly limit up to 1500.');
      await settingsRef.set({ enabled: data.update.enabled === true, students: data.update.students === true, staff: data.update.staff === true,
        daily, monthly, updatedAt: time(), updatedBy: uid });
      return {};
    }
    const month = new Date(Date.now() + 19800000).toISOString().slice(0, 7);
    return { config: { enabled: settings.enabled !== false, students: settings.students !== false, staff: settings.staff !== false,
      daily: settings.daily || 20, monthly: settings.monthly || 200 }, usage: (await usageRef.doc('college-' + month).get()).data() || {} };
  }
  if (settings.enabled === false || (student ? settings.students === false : settings.staff === false)) {
    fail('failed-precondition', 'CampusConnect AI is disabled for this account.');
  }
  if (action === 'history') {
    const docs = (await histories.orderBy('updatedAt', 'desc').limit(20).get()).docs;
    return { conversations: docs.map(doc => ({ id: doc.id, title: doc.get('title'), pinned: doc.get('pinned'), prompts: doc.get('prompts') })) };
  }
  if (['rename', 'pin', 'delete'].includes(action)) {
    if (!key(data.id)) fail('invalid-argument', 'Choose a conversation.');
    const ref = histories.doc(data.id);
    await db.runTransaction(async tx => {
      if (!(await tx.get(ref)).exists) fail('not-found', 'Conversation was removed.');
      if (action === 'delete') tx.delete(ref);
      else tx.update(ref, { ...(action === 'rename' ? { title: clean(data.title, 70) || 'Conversation' } : { pinned: data.pinned === true }), updatedAt: time() });
    });
    return {};
  }
  if (action !== 'ask') fail('invalid-argument', 'Unknown assistant action.');
  const prompt = clean(data.prompt);
  if (!prompt) fail('invalid-argument', 'Enter a question.');
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const dailyRef = usageRef.doc(uid + '-' + today);
  const monthlyRef = usageRef.doc(uid + '-' + month);
  await db.runTransaction(async tx => {
    const [day, period] = await Promise.all([tx.get(dailyRef), tx.get(monthlyRef)]);
    if ((day.get('count') || 0) >= (settings.daily || 20) || (period.get('count') || 0) >= (settings.monthly || 200)) {
      fail('resource-exhausted', 'You have reached the assistant usage limit.');
    }
    const last = day.get('updatedAt')?.toMillis();
    if (last && Date.now() - last < 1200) fail('resource-exhausted', 'Wait briefly before sending another question.');
    for (const ref of [dailyRef, monthlyRef]) tx.set(ref, { count: FieldValue.increment(1), updatedAt: time() }, { merge: true });
  });
  const filters = queryFilters(prompt);
  const intent = normalized(prompt);
  const restrictedStudentQuery = student && /\b(?:show|find|list|count)\b.*\bstudents?\b|\b(?:placement percentage|company-wise|selection rate)\b/.test(intent);
  let result;
  let feature = 'guidance';
  if (restrictedStudentQuery) {
    result = { message: 'Student accounts can access their own records and published jobs.' };
  } else if (!student && /\b(?:students?|cgpa|unplaced|candidate|resumes?)\b/.test(intent) &&
    !/\b(?:announcement|notice|reminder|deadline)\b/.test(intent)) {
    feature = 'studentSearch';
    if (!canDirectory) fail('permission-denied', 'Student search requires Resume Bank access.');
    const page = await college.collection('careerProfiles').where('consent', '==', true).limit(100).get();
    const docs = page.docs;
    const records = docs.length ? await db.getAll(...docs.map(doc => members.doc(doc.id)),
      ...docs.map(doc => db.collection('students').doc(doc.id)), ...docs.map(doc => college.collection('careerStaff').doc(doc.id)),
      ...docs.map(doc => db.collection('students').doc(doc.id).collection('attachments').doc('resume')),
      { fieldMask: ['active', 'role', 'collegeId', 'name', 'branch', 'batch', 'placement', 'contentType'] }) : [];
    const rows = docs.flatMap((doc, index) => {
      const grant = records[index].data();
      if (!grant?.active || grant.role !== 'student' || grant.collegeId !== member.collegeId) return [];
      const base = records[index + docs.length].data() || {};
      const career = doc.data();
      const skills = (career.skills || []).map(item => item.name);
      const department = career.department || base.branch || '';
      const placement = records[index + docs.length * 2].get('placement') || 'Unspecified';
      const resume = Boolean(career.versions?.length) || records[index + docs.length * 3].exists;
      if ((filters.department && normalized(department) !== filters.department) || (filters.batch && base.batch !== filters.batch) ||
          !compareCgpa(career.cgpa, filters.cgpa) || !filters.skills.every(item => skills.some(skill => normalized(skill) === item)) ||
          (filters.unplaced && !['Seeking', 'Interviewing'].includes(placement)) || (filters.missingResume && resume)) return [];
      return [{ name: clean(base.name, 100) || 'Student', department, batch: base.batch || null, cgpa: career.cgpa ?? null,
        skills: skills.slice(0, 8), placement, resume }];
    });
    result = { message: docs.length === 100 ? 'Results cover the first 100 shared profiles. Use Resume Bank for the full directory.'
      : 'Results cover active students who shared their career profiles with TNP.', students: rows.slice(0, 20), count: rows.length,
      filters, link: { href: '/tnp/resume-bank', label: 'Open Resume Bank' } };
  } else if (/\b(?:participat|performance|percentage|analytics|statistics|selection rates|salary trends)/.test(intent)) {
    result = { message: 'There is no verified institutional dataset available here for that metric. Open the existing reports for recorded job interest where available.',
      ...(permits('reports') ? { link: { href: '/tnp/reports', label: 'Open interest reports' } } : {}) };
  } else if (student && /\b(?:placement status|placed|placement outcome)\b/.test(intent)) {
    const meta = (await college.collection('careerStaff').doc(uid).get()).data();
    result = { message: meta?.placement && meta.placement !== 'Unspecified'
      ? 'Your current TNP placement status is ' + clean(meta.placement, 60) + '.'
      : 'TNP has not recorded a placement status for your account.' };
  } else if (student && /\b(?:resume|skills? should|skill gaps?|roadmap|interview)\b/.test(intent) &&
      !/\b(?:jobs?|opportunities|internships?)\b/.test(intent)) {
    const career = (await college.collection('careerProfiles').doc(uid).get()).data() || {};
    const skills = (career.skills || []).map(item => item.name).slice(0, 10);
    const target = /\b(java|python|flutter|android|data analyst|full stack|ai\/ml|cloud)\b/.exec(intent)?.[1];
    const guidance = /\bresume\b/.test(intent) ? [
      ...(career.summary ? [] : ['Write a short summary focused on a target role and skills you can demonstrate.']),
      ...(career.projects?.length ? [] : ['Add a project with your contribution, tools used, and a measurable result where you have one.']),
      ...(career.skills?.length ? [] : ['Add technical skills you can explain in an interview.']),
      'Check that section headings, dates, and contact links are easy to scan. This review uses your Career Profile entries.',
    ] : /\binterview\b/.test(intent) ? [
      'Practice question: describe a project where you made a technical trade-off. What options did you evaluate and how did you test the outcome?',
      'Evaluate your answer for context, the decision, evidence, and what you would change. This is a practice question.',
      ...(target ? ['For ' + target + ', prepare to explain a debugging example and one core concept with a working example.'] : []),
    ] : [
      'Week 1: pick one core concept and demonstrate it in a small exercise.',
      'Week 2: build and document a small project. Include tests or a reproducible example.',
      'Week 3: compare your project with an actual published role and practice explaining your decisions.',
    ];
    result = { message: skills.length ? 'Skills on your Career Profile: ' + skills.join(', ') + '.' : 'Your Career Profile has no recorded skills yet.',
      bullets: guidance, link: { href: '/career-profile', label: 'Open Career Profile' } };
  } else if (/\b(?:stipends?|salary|backlogs|minimum cgpa)\b/.test(intent) && /\b(?:jobs?|internships?|opportunities)\b/.test(intent)) {
    result = { message: 'Published jobs do not have structured fields for that requirement. Open Explore and verify the employer?s instructions in each posting.',
      link: { href: student ? '/' : '/tnp/jobs', label: student ? 'Open Explore' : 'Open job drafts' } };
  } else if (canJobs && /\b(?:jobs?|companies|eligible|eligibility|deadline|opportunities|internships?|apply|applications?|announcement|notice|reminder)\b/.test(intent)) {
    feature = 'jobs';
    if (student) {
      const ojt = await college.collection('ojtGates').doc(uid).get();
      if (jobPortalRestricted(ojt.data())) fail('failed-precondition', 'Job Portal access is restricted. Open My OJT or contact the Training and Placement Cell.');
      const [profile, photo, legacyResume, careerResume] = await db.getAll(studentRef,
        studentRef.collection('attachments').doc('photo'), studentRef.collection('attachments').doc('resume'),
        studentRef.collection('careerStatus').doc('resume'),
        { fieldMask: ['name', 'contactNumber', 'branch', 'program', 'campus', 'eligibilityNumber', 'semester', 'batch'] });
      const base = profile.data();
      if (!base?.name || !base.branch || !base.program || !base.campus || !base.eligibilityNumber ||
          !base.contactNumber || !base.semester || !base.batch || !photo.exists || !(legacyResume.exists || careerResume.exists)) {
        fail('permission-denied', 'Complete your student profile to view published job records.');
      }
    }
    const [listed, base, history, career, master] = await Promise.all([
      college.collection('publishedJobs').orderBy('publishedAt', 'desc').limit(100).get(),
      student ? studentRef.get() : null,
      student && /\b(?:applications?|my interest|applied)\b/.test(intent)
        ? college.collection('studentHistories').doc(uid).collection('opportunities').limit(100).get() : null,
      student ? college.collection('careerProfiles').doc(uid).get() : null,
      readAcademicMaster(db),
    ]);
    const applicationIds = history ? new Set(history.docs.map(doc => doc.id)) : null;
    const skills = career?.get('skills')?.map(item => item.name) || [];
    let rows = listed.docs.map(doc => {
      const job = doc.data();
      const review = eligibility(job, base?.data(), Date.now(), master);
      return { id: doc.id, company: job.company, title: job.title, type: job.jobType, location: job.location,
        deadline: job.deadline || '', eligibleYear: job.eligibleYear || '',
        campuses: (job.eligibleCampuses || []).map(value => lookup(master.campuses, value)?.label || value),
        coverage: skillCoverage(job.summary, skills), ...review };
    }).filter(job => (!filters.internship || job.type === 'Internship') &&
      (!filters.batch || !job.eligibleYear || Number(job.eligibleYear) === filters.batch));
    if (applicationIds) rows = rows.filter(job => applicationIds.has(job.id));
    else if (!/\b(?:why|not eligible)\b/.test(intent)) rows = rows.filter(job => job.status !== 'Not eligible');
    if (filters.days) rows = rows.filter(job => job.closesAt > Date.now() && job.closesAt <= Date.now() + filters.days * 86400000);
    const named = rows.filter(job => [job.company, job.title].some(value => normalized(value).length > 2 && intent.includes(normalized(value))));
    if (named.length) rows = named;
    const rankSkills = /\b(?:match|suitable|skills?)\b/.test(intent);
    rows.sort((a, b) => (rankSkills ? (b.coverage?.percent ?? -1) - (a.coverage?.percent ?? -1) : 0) ||
      (a.deadline || '9999').localeCompare(b.deadline || '9999'));
    const announcement = !student && /\b(?:announcement|notice|reminder)\b/.test(intent);
    result = { message: announcement && named.length !== 1 ? 'Include the exact company or role name for one published opportunity to draft an announcement.'
      : applicationIds ? 'These are recorded expressions of interest. Employer application and selection status are separate.'
      : 'Results use the latest published CampusConnect records. Portal eligibility checks campus, graduation year, and application availability. Confirm additional employer requirements in the posting.',
      jobs: rows.slice(0, 12), count: rows.length, filters,
      ...(announcement && named.length === 1 ? { draft: [named[0].company + ' | ' + named[0].title,
        named[0].type, named[0].location, named[0].deadline && 'Apply by ' + named[0].deadline,
        'CampusConnect: /j/' + named[0].id].filter(Boolean).join('\n') } : {}),
      partial: listed.size === 100 || history?.size === 100 };
  } else {
    result = { message: student
      ? 'Try asking for eligible jobs, upcoming deadlines, internships, recorded applications, or Career Profile guidance.'
      : 'Try asking for upcoming deadlines, a draft announcement for a named job, or students by branch, batch, CGPA, and skills if you have Resume Bank access.' };
  }

  const conversation = key(data.id) ? histories.doc(data.id) : histories.doc();
  await db.runTransaction(async tx => {
    const existing = await tx.get(conversation);
    if (!existing.exists) {
      const oldest = await tx.get(histories.orderBy('updatedAt').limit(20));
      if (oldest.size >= 20) fail('resource-exhausted', 'Keep up to 20 conversations. Delete an old conversation to start another.');
    }
    const previous = existing.data();
    tx.set(conversation, { title: previous?.title || clean(prompt, 65), pinned: previous?.pinned === true,
      prompts: [...(previous?.prompts || []), prompt].slice(-20), updatedAt: time() });
  });
  await usageRef.doc('college-' + month).set({ total: FieldValue.increment(1),
    [feature]: FieldValue.increment(1), [student ? 'student' : 'staff']: FieldValue.increment(1) }, { merge: true });
  return { ...result, conversation: conversation.id };
});

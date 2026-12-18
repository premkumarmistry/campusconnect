const { getApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldPath, FieldValue } = require('firebase-admin/firestore');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { canonicalCampus, lookup, readAcademicMaster } = require('./academic-data.cjs');
const registry = {
  users: ['view', 'create', 'edit', 'approve', 'reject', 'suspend', 'deactivate', 'archive', 'export', 'assign_role'],
  roles: ['view', 'create', 'edit', 'delete', 'assign'],
  security: ['revoke'],
  ojt: ['view', 'review', 'documents', 'export'],
  resume: ['view', 'review', 'publish'],
  audit: ['view', 'export'],
};
const permissions = Object.entries(registry).flatMap(([module, actions]) => actions.map(action => module + '.' + action));
const roleGrants = new Set(permissions.filter(permission => !permission.startsWith('roles.') &&
  !['users.create', 'users.assign_role'].includes(permission)));
const states = new Map([['Active', 'users.deactivate'], ['Suspended', 'users.suspend'],
  ['Deactivated', 'users.deactivate'], ['Archived', 'users.archive']]);
const timestamp = () => FieldValue.serverTimestamp();
const fail = (code, message) => { throw new HttpsError(code, message); };
const clean = (value, max = 120) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const key = value => {
  if (typeof value !== 'string' || !/^[\w-]{1,128}$/.test(value)) fail('invalid-argument', 'Invalid record ID.');
  return value;
};
const lower = input => clean(input).toLowerCase();
const identityRole = member => ['admin', 'staff', 'coordinator'].includes(member?.role);
const active = member => member?.active === true;
const idList = (items, limit) => {
  if (!Array.isArray(items) || items.length > limit) fail('invalid-argument', 'The selection is too large.');
  return [...new Set(items.map(key))];
};

function scopeMatches(scope, row, actor) {
  if (scope.kind === 'institution') return true;
  if (!row) return false;
  if (scope.kind === 'own') return row.id === actor;
  const scopeData = row.scopeData || row;
  if (scope.kind === 'department') return scope.values.includes(lower(scopeData.department));
  if (scope.kind === 'batch') return scope.values.includes(String(scopeData.batch ?? ''));
  if (scope.kind === 'academic') return scope.values.includes(String(scopeData.academic ?? ''));
  return false;
}

function scopeInput(input) {
  const kind = input?.kind;
  if (['institution', 'own'].includes(kind)) return { kind, values: [] };
  if (!['department', 'batch', 'academic'].includes(kind) || !Array.isArray(input.values) ||
      input.values.length > 20) fail('invalid-argument', 'Choose a supported scope and up to 20 values.');
  const values = [...new Set(input.values.map(lower).filter(Boolean))];
  if (!values.length || (kind === 'batch' && values.some(value => !/^(20\d\d|2100)$/.test(value))) ||
      (kind === 'academic' && values.some(value => !/^[1-8]$/.test(value)))) {
    fail('invalid-argument', 'Enter valid values for the selected scope.');
  }
  return { kind, values };
}

function authorization(admin, roles, uid) {
  return (permission, row, unscoped = false) => admin || roles.some(role =>
    role.active && role.permissions.includes(permission) &&
    ((unscoped && !row) || scopeMatches(role.scope, row, uid)));
}

function csvCell(value) {
  const str = String(value ?? '');
  return '"' + (/^[\s\x00-\x1f]*[=+\-@]/.test(str) ? "'" + str : str).replaceAll('"', '""') + '"';
}

exports.authorization = authorization;
exports.scopeInput = scopeInput;

exports.userAccess = onCall({ timeoutSeconds: 120 }, async ({ auth, data }) => {
  if (!auth?.token.email_verified) fail('unauthenticated', 'Sign in with a verified account.');
  const db = getFirestore(getApp(), process.env.CAREER_DATABASE_ID || 'default');
  const firebaseAuth = getAuth();
  const uid = key(auth.uid);
  const memberships = db.collection('memberships');
  const pending = db.collection('studentRequests');
  const students = db.collection('students');
  const actorRef = memberships.doc(uid);
  const member = (await actorRef.get()).data();
  if (!active(member) || member.email !== auth.token.email || !identityRole(member)) {
    fail('permission-denied', 'Active staff access is required.');
  }
  const collegeId = key(member.collegeId);
  const college = db.collection('colleges').doc(collegeId);
  const roles = college.collection('accessRoles');
  const assignments = college.collection('accessAssignments');
  const details = college.collection('accessDirectory');
  const audit = college.collection('accessAudit');
  const decisions = college.collection('registrationDecisions');
  const admin = member.role === 'admin';
  const action = data?.action;
  const roleDocs = async (actor, get = reference => reference.get()) => {
    const assigned = (await get(assignments.doc(actor))).get('roles') || [];
    const records = await Promise.all(assigned.map(id => get(roles.doc(key(id)))));
    return records.filter(doc => doc.exists).map(doc => ({ id: doc.id, ...doc.data() }));
  };
  const assigned = admin ? [] : await roleDocs(uid);
  const can = authorization(admin, assigned, uid);
  function requireGrant(permission, row, unscoped = false) {
    if (!can(permission, row, unscoped)) fail('permission-denied', 'This action is outside your access scope.');
  }
  const orgMember = value => value?.collegeId === collegeId;
  const publicGrant = (role, id) => ({ id, name: role.name, description: role.description, category: role.category,
    scope: role.scope, permissions: role.permissions, active: role.active, createdBy: role.createdBy,
    created: role.createdAt?.toMillis(), updated: role.updatedAt?.toMillis() });
  const event = (name, target, change) => ({
    actor: uid, action: name, target, change, scope: collegeId, result: 'Success', createdAt: timestamp(),
  });
  function enrich(id, m, directory, profile, account) {
    return { id, email: m.email, role: m.role, legacyRole: m.roleId ?? '',
      status: directory?.status || (m.active ? 'Active' : 'Deactivated'),
      name: directory?.name || profile?.name || account?.displayName || '',
      department: directory?.department || profile?.branch || '', batch: directory?.batch || profile?.batch || null,
      academic: directory?.academic || (profile?.semester ? Math.ceil(profile.semester / 2) : null),
      program: profile?.program || '', number: directory?.number || profile?.eligibilityNumber || '',
      campus: profile?.campus || '', school: profile?.schoolId || '',
      verified: account?.emailVerified ?? null, registered: account?.metadata.creationTime ?? '',
      lastLogin: account?.metadata.lastSignInTime ?? '', alumni: directory?.alumni === true,
      scopeData: { department: directory?.department || '', batch: directory?.batch ?? null, academic: directory?.academic ?? null },
    };
  }
  async function rowsFor(documents, includeAuth = true) {
    if (!documents.length) return [];
    const authUsers = includeAuth
      ? (await firebaseAuth.getUsers(documents.map(doc => ({ uid: doc.id })))).users : [];
    const accounts = new Map(authUsers.map(user => [user.uid, user]));
    const metadata = await db.getAll(...documents.map(doc => details.doc(doc.id)),
      ...documents.map(doc => students.doc(doc.id)),
      { fieldMask: ['name', 'department', 'number', 'batch', 'academic', 'alumni', 'status', 'branch', 'semester', 'program', 'eligibilityNumber', 'campus', 'schoolId'] });
    return documents.map((doc, index) => enrich(doc.id, doc.data(), metadata[index].data(),
      metadata[index + documents.length].data(), accounts.get(doc.id)));
  }
  if (action === 'bootstrap') {
    return { admin, registry, grants: permissions.filter(permission => can(permission, undefined, !['users.approve', 'users.reject', 'audit.view', 'audit.export'].includes(permission))),
      roles: assigned.map(role => publicGrant(role, role.id)) };
  }
  if (action === 'directory' || action === 'export') {
    const exportMode = action === 'export';
    requireGrant('users.view', undefined, true);
    if (exportMode) requireGrant('users.export', undefined, true);
    const filter = data.filter || {};
    const master = await readAcademicMaster(db);
    const cursor = data.cursor ? key(data.cursor) : '';
    const counts = { total: 0, active: 0, unverified: 0, recent: 0, byRole: {}, byDepartment: {}, byStatus: {} };
    let selected = [];
    let last;
    let count = 0;
    for (;;) {
      let search = memberships.where('collegeId', '==', collegeId).orderBy(FieldPath.documentId()).limit(40);
      if (last) search = search.startAfter(last);
      const page = await search.get();
      for (const row of await rowsFor(page.docs)) {
        if (!can('users.view', row) || (exportMode && !can('users.export', row))) continue;
        counts.total++;
        if (row.status === 'Active') counts.active++;
        if (row.verified === false) counts.unverified++;
        if (Date.parse(row.registered) > Date.now() - 30 * 86400000) counts.recent++;
        for (const [map, value] of [[counts.byRole, row.role], [counts.byDepartment, row.department || 'Unassigned'], [counts.byStatus, row.status]]) {
          Object.defineProperty(map, value, { enumerable: true, configurable: true,
            value: (Object.hasOwn(map, value) ? map[value] : 0) + 1 });
        }
        if (filter.search && !lower([row.email, row.name, row.number].join(' ')).includes(lower(filter.search))) continue;
        if (filter.campus && canonicalCampus(row.campus, master) !== filter.campus) continue;
        if (['role', 'department', 'batch', 'academic', 'program', 'status'].some(field => filter[field] && lower(String(row[field] ?? '')) !== lower(filter[field]))) continue;
        if (filter.verified && String(row.verified) !== filter.verified) continue;
        if ((filter.registered && !(Date.parse(row.registered) >= Date.parse(filter.registered))) ||
            (filter.activity && !(Date.parse(row.lastLogin) >= Date.parse(filter.activity)))) continue;
        if (filter.alumni && String(row.alumni) !== filter.alumni) continue;
        count++;
        if (row.id > cursor && selected.length < (exportMode ? 501 : 26)) selected.push(row);
      }
      if (page.size < 40) break;
      last = page.docs.at(-1).id;
    }
    if (exportMode) {
      if (selected.length > 500 || cursor) fail('resource-exhausted', 'Narrow the filters to export up to 500 users.');
      await audit.add(event('User export', 'directory', { count: selected.length }));
      const columns = ['name', 'email', 'number', 'role', 'campus', 'school', 'department', 'batch', 'academic', 'program', 'status', 'verified', 'registered', 'lastLogin', 'alumni'];
      return { csv: [columns.join(','), ...selected.map(row => {
        const display = { ...row, campus: lookup(master.campuses, row.campus)?.label || row.campus,
          school: lookup(master.schools, row.school)?.label || row.school };
        return columns.map(field => csvCell(display[field])).join(',');
      })].join('\r\n') };
    }
    const pendingCount = admin ? (await pending.where('collegeId', '==', collegeId).count().get()).data().count : null;
    const roleCount = admin ? (await roles.where('active', '==', true).count().get()).data().count : null;
    selected = selected.map(row => ({ ...row, actions: permissions.filter(permission => can(permission, row)) }));
    return { rows: selected.slice(0, 25), count, counts, pendingCount, roleCount, next: selected.length > 25 ? selected[24].id : null };
  }
  if (action === 'profile') {
    const id = key(data.id);
    const doc = await memberships.doc(id).get();
    if (!orgMember(doc.data())) fail('not-found', 'User is unavailable.');
    const [row] = await rowsFor([doc]);
    requireGrant('users.view', row);
    const result = { row, actions: permissions.filter(permission => can(permission, row)) };
    if (admin) {
      result.roles = (await roleDocs(id)).map(role => publicGrant(role, role.id));
      result.events = (await audit.where('target', '==', id).limit(50).get()).docs.map(readEvent)
        .sort((a, b) => b.date - a.date);
    }
    return result;
  }
  if (action === 'roles') {
    requireGrant('roles.view');
    const [defs, people] = await Promise.all([roles.orderBy('name').limit(201).get(), assignments.get()]);
    const usage = new Map();
    for (const item of people.docs) for (const role of item.get('roles')) usage.set(role, (usage.get(role) || 0) + 1);
    return { rows: defs.docs.map(doc => ({ ...publicGrant(doc.data(), doc.id), assigned: usage.get(doc.id) || 0 })) };
  }
  if (action === 'saveRole' || action === 'deleteRole') {
    requireGrant(action === 'deleteRole' ? 'roles.delete' : data.id ? 'roles.edit' : 'roles.create');
    const ref = data.id ? roles.doc(key(data.id)) : roles.doc();
    await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data();
      if (data.id && !current) fail('not-found', 'Role no longer exists.');
      if (action === 'deleteRole') {
        if (!current) fail('not-found', 'Select a custom role.');
        if (!(await tx.get(assignments.where('roles', 'array-contains', ref.id).limit(1))).empty) {
          fail('failed-precondition', 'Remove or replace all assignments before deleting this role.');
        }
        tx.delete(ref);
        tx.create(audit.doc(), event('Role deleted', ref.id, { name: current.name }));
        return;
      }
      const name = clean(data.name);
      const grants = Array.isArray(data.permissions) ? [...new Set(data.permissions)] : [];
      if (!name || !grants.length || grants.some(grant => !roleGrants.has(grant))) fail('invalid-argument', 'Enter a name and select delegable permissions.');
      if (!current && (await tx.get(roles.limit(200))).size >= 200) fail('resource-exhausted', 'The institution has reached its custom role limit.');
      const next = { name, description: clean(data.description, 800), category: clean(data.category, 60),
        scope: scopeInput(data.scope), permissions: grants, active: data.active !== false };
      tx.set(ref, { ...next, createdBy: current?.createdBy || uid, createdAt: current?.createdAt || timestamp(), updatedAt: timestamp() });
      tx.create(audit.doc(), event(current ? 'Role modified' : 'Role created', ref.id, {
        previous: current ? { permissions: current.permissions, active: current.active, scope: current.scope } : null,
        next: { permissions: next.permissions, active: next.active, scope: next.scope },
      }));
    });
    return { id: ref.id };
  }
  if (action === 'invite') {
    requireGrant('users.create');
    const email = lower(data.email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail('invalid-argument', 'Enter a valid email.');
    const roleIds = idList(data.roles || [], 8);
    const account = await firebaseAuth.createUser({ email, displayName: clean(data.name) || undefined });
    try {
      await db.runTransaction(async tx => {
        const selectedRoles = await Promise.all(roleIds.map(id => tx.get(roles.doc(id))));
        if (selectedRoles.some(role => !role.exists || !role.get('active'))) fail('invalid-argument', 'Choose active roles.');
        const legacy = college.collection('staffRoles').doc('managed-access');
        const legacyEntry = await tx.get(legacy);
        if (!legacyEntry.exists) tx.create(legacy, { name: 'Access workspace', permissions: [] });
        else if (legacyEntry.get('permissions')?.length) fail('failed-precondition', 'The managed staff role has unexpected legacy permissions.');
        tx.create(memberships.doc(account.uid), { collegeId, email, active: true, role: 'staff', roleId: legacy.id });
        tx.create(assignments.doc(account.uid), { roles: roleIds, updatedAt: timestamp() });
        tx.create(details.doc(account.uid), { name: clean(data.name), status: 'Active', updatedAt: timestamp() });
        tx.create(audit.doc(), event('Staff invited', account.uid, { roles: roleIds }));
      });
    } catch (error) {
      await firebaseAuth.deleteUser(account.uid).catch(() => {});
      throw error;
    }
    return { email };
  }
  if (action === 'pending') {
    if (!can('users.approve', undefined, true) && !can('users.reject', undefined, true)) fail('permission-denied', 'Approval permission is required.');
    // Pending requests have no verified department. Only institution-wide permission can review them.
    if (!can('users.approve') && !can('users.reject')) fail('permission-denied', 'Pending registrations require institution-wide permission.');
    let search = pending.where('collegeId', '==', collegeId).orderBy(FieldPath.documentId()).limit(26);
    if (data.cursor) search = search.startAfter(key(data.cursor));
    const page = await search.get();
    const statuses = page.size ? await db.getAll(...page.docs.map(doc => details.doc(doc.id))) : [];
    return { rows: page.docs.slice(0, 25).map((doc, i) => ({ id: doc.id, email: doc.get('email'),
      verified: doc.get('emailVerified') === true, rejection: statuses[i].get('rejection') || '' })),
      next: page.size > 25 ? page.docs[24].id : null };
  }
  if (action === 'registration') {
    const ids = idList(data.ids, 50);
    const reject = data.decision === 'reject';
    if (!reject && data.decision !== 'approve') fail('invalid-argument', 'Choose approve or reject.');
    const permission = reject ? 'users.reject' : 'users.approve';
    requireGrant(permission);
    const reason = clean(data.reason, 800);
    if (reject && !reason) fail('invalid-argument', 'Enter a rejection reason.');
    const accounts = reject ? [] : (await firebaseAuth.getUsers(ids.map(id => ({ uid: id })))).users;
    const lookup = new Map(accounts.map(account => [account.uid, account]));
    return bulk(ids, id => db.runTransaction(async tx => {
      const req = (await tx.get(pending.doc(id))).data();
      const existing = (await tx.get(memberships.doc(id))).data();
      const liveActor = (await tx.get(actorRef)).data();
      const liveRoles = liveActor?.role === 'admin' ? [] : await roleDocs(uid, ref => tx.get(ref));
      if (!active(liveActor) || !orgMember(liveActor) || !authorization(liveActor.role === 'admin', liveRoles, uid)(permission) ||
          existing || !orgMember(req)) fail('permission-denied', 'Registration cannot be modified.');
      if (reject) {
        tx.set(details.doc(id), { status: 'Rejected', rejection: reason, updatedAt: timestamp() }, { merge: true });
        tx.set(decisions.doc(id), { status: 'Rejected', reason, updatedAt: timestamp() });
      } else {
        const account = lookup.get(id);
        if (!account?.emailVerified || account.disabled || account.email !== req.email || req.emailVerified !== true) {
          fail('failed-precondition', 'Registration requires a matching verified account.');
        }
        tx.create(memberships.doc(id), { email: req.email, collegeId, active: true, role: 'student' });
        tx.delete(pending.doc(id));
        tx.delete(decisions.doc(id));
        tx.set(details.doc(id), { status: 'Active', rejection: '', updatedAt: timestamp() }, { merge: true });
      }
      tx.create(audit.doc(), event(reject ? 'Registration rejected' : 'Registration approved', id, reject ? { reason } : {}));
    }));
  }
  if (action === 'update') {
    const ids = idList(data.ids, 50);
    const kind = data.kind;
    const permission = kind === 'status' ? states.get(data.status) : ({
      metadata: 'users.edit', assignment: 'roles.assign', revoke: 'security.revoke',
    })[kind];
    if (!permission) fail('invalid-argument', 'Choose a valid operation.');
    requireGrant(permission, undefined, true);
    return bulk(ids, async id => {
      if (id === uid) fail('failed-precondition', 'Your own account cannot be modified here.');
      await db.runTransaction(async tx => {
        const targetRef = memberships.doc(id);
        const [target, meta, profile, current, actor] = await Promise.all([
          tx.get(targetRef), tx.get(details.doc(id)), tx.get(students.doc(id)), tx.get(assignments.doc(id)), tx.get(actorRef),
        ]);
        const targetMember = target.data();
        const liveActor = actor.data();
        if (!orgMember(targetMember) || !active(liveActor) || !orgMember(liveActor) ||
            (targetMember.role === 'admin' && liveActor.role !== 'admin')) fail('permission-denied', 'User is outside your access scope.');
        const liveRoles = liveActor.role === 'admin' ? [] : await roleDocs(uid, ref => tx.get(ref));
        const check = authorization(liveActor.role === 'admin', liveRoles, uid);
        const row = enrich(id, targetMember, meta.data(), profile.data());
        if (!check(permission, row)) fail('permission-denied', 'This action is outside your access scope.');
        let change;
        if (kind === 'status') {
          if (targetMember.role === 'admin' && data.status !== 'Active') {
            const living = await tx.get(memberships.where('collegeId', '==', collegeId).where('role', '==', 'admin').where('active', '==', true).limit(2));
            if (living.size < 2) fail('failed-precondition', 'Keep at least one active administrator.');
          }
          tx.update(targetRef, { active: data.status === 'Active' });
          tx.set(details.doc(id), { status: data.status, updatedAt: timestamp() }, { merge: true });
          change = { previous: row.status, next: data.status };
        } else if (kind === 'assignment') {
          if (!identityRole(targetMember) || targetMember.role === 'admin') fail('failed-precondition', 'Assign custom roles to staff or coordinators.');
          const next = idList(data.roles, 8);
          const newRoles = await Promise.all(next.map(roleId => tx.get(roles.doc(roleId))));
          if (newRoles.some(role => !role.exists || !role.get('active'))) fail('invalid-argument', 'Choose active roles.');
          tx.set(assignments.doc(id), { roles: next, updatedAt: timestamp() });
          change = { previous: current.get('roles') || [], next };
        } else if (kind === 'metadata') {
          const next = {};
          for (const item of ['name', 'department', 'number']) if (typeof data[item] === 'string') next[item] = clean(data[item]);
          for (const [item, min, max] of [['batch', 2000, 2100], ['academic', 1, 8]]) {
            if (data[item] == null || data[item] === '') continue;
            const value = Number(data[item]);
            if (!Number.isInteger(value) || value < min || value > max) fail('invalid-argument', 'Academic data is invalid.');
            next[item] = value;
          }
          if (typeof data.alumni === 'boolean') next.alumni = data.alumni;
          if (!check(permission, { ...row, ...next, scopeData: { ...row.scopeData, ...next } })) fail('permission-denied', 'The updated record falls outside your access scope.');
          tx.set(details.doc(id), { ...next, updatedAt: timestamp() }, { merge: true });
          change = { previous: Object.fromEntries(Object.keys(next).map(field => [field, row[field]])), next };
        } else return;
        tx.create(audit.doc(), event('User ' + kind, id, change));
      });
      if (kind === 'revoke') {
        await firebaseAuth.revokeRefreshTokens(id);
        await audit.add(event('Sessions revoked', id, {}));
      }
    });
  }
  function readEvent(doc) {
    const { createdAt, ...info } = doc.data();
    return { ...info, id: doc.id, date: createdAt.toMillis() };
  }
  if (action === 'audit' || action === 'auditExport') {
    requireGrant(action === 'audit' ? 'audit.view' : 'audit.export');
    let search = audit.orderBy('createdAt', 'desc').limit(action === 'audit' ? 51 : 500);
    if (data.cursor && action === 'audit') {
      const previous = await audit.doc(key(data.cursor)).get();
      if (previous.exists) search = search.startAfter(previous);
    }
    const records = (await search.get()).docs;
    const term = lower(data.search);
    const matching = records.filter(doc => [doc.get('actor'), doc.get('target'), doc.get('action')].some(value => lower(value).includes(term)));
    const rows = (action === 'audit' ? matching.filter(doc => doc.id !== records[50]?.id) : matching).map(readEvent);
    if (action === 'auditExport') {
      await audit.add(event('Audit export', 'audit', { count: rows.length }));
      return { csv: ['Timestamp,Action,Actor,Target,Result', ...rows.map(row => [
        new Date(row.date).toISOString(), row.action, row.actor, row.target, row.result,
      ].map(csvCell).join(','))].join('\r\n') };
    }
    return { rows, next: records.length > 50 ? records[49].id : null };
  }
  fail('invalid-argument', 'Unknown access management operation.');
});

async function bulk(ids, work) {
  const succeeded = [];
  const failed = [];
  for (let offset = 0; offset < ids.length; offset += 5) {
    await Promise.all(ids.slice(offset, offset + 5).map(async id => {
      try { await work(id); succeeded.push(id); }
      catch (error) { failed.push({ id, message: error instanceof HttpsError ? error.message : 'The operation could not be completed.' }); }
    }));
  }
  return { succeeded, failed };
}

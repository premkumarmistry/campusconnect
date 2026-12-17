const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

class CallError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const context = {
  exports: {},
  require: name => name === 'firebase-functions/v2/https'
    ? { onCall: (_, handler) => handler, HttpsError: CallError } : {},
};
runInNewContext(readFileSync(require.resolve('./user-access.cjs'), 'utf8'), context);
const { authorization, scopeInput } = context.exports;

test('permissions and scopes stay paired across multiple roles', () => {
  const can = authorization(false, [
    { active: true, permissions: ['users.view'], scope: scopeInput({ kind: 'department', values: [' CSE '] }) },
    { active: true, permissions: ['users.export'], scope: scopeInput({ kind: 'department', values: ['IT'] }) },
    { active: false, permissions: ['users.view'], scope: scopeInput({ kind: 'institution' }) },
  ], 'staff-1');
  assert.equal(can('users.view', { department: 'cse' }), true);
  assert.equal(can('users.view', { department: 'IT' }), false);
  assert.equal(can('users.export', { department: 'cse' }), false);
  assert.equal(can('users.export', { department: 'IT' }), true);
  assert.equal(can('users.export'), false);
});

test('scope validation prevents missing and unsupported scopes from becoming institution grants', () => {
  assert.throws(() => scopeInput({ kind: 'department', values: [] }), { code: 'invalid-argument' });
  assert.throws(() => scopeInput({ kind: 'drive', values: ['drive-1'] }), { code: 'invalid-argument' });
  assert.throws(() => scopeInput({ kind: 'batch', values: ['next year'] }), { code: 'invalid-argument' });
  const limited = authorization(false, [
    { active: true, permissions: ['users.view'], scope: scopeInput({ kind: 'own' }) },
    { active: true, permissions: ['users.edit'], scope: scopeInput({ kind: 'batch', values: ['2028'] }) },
  ], 'staff-1');
  assert.equal(limited('users.view', { id: 'staff-1' }), true);
  assert.equal(limited('users.view', { id: 'other' }), false);
  assert.equal(limited('users.edit', { batch: 2028 }), true);
  assert.equal(limited('users.edit', { batch: 2029 }), false);
});

test('only the verified legacy admin authority starts with system permissions', () => {
  assert.equal(authorization(true, [], 'admin')('roles.assign'), true);
  assert.equal(authorization(false, [], 'coordinator')('roles.assign'), false);
  assert.equal(authorization(false, [], 'staff')('users.view'), false);
});

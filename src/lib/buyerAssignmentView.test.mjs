import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

function loadModule(file, dependencies = {}) {
  const { outputText } = ts.transpileModule(
    readFileSync(new URL(file, import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 } },
  );
  const context = { exports: {}, require: name => dependencies[name] };
  vm.runInNewContext(outputText, context);
  return context.exports;
}

const credentials = loadModule('./assignmentCredentials.ts');
const { serializeBuyerAssignment } = loadModule('./buyerAssignmentView.ts', { './assignmentCredentials': credentials });

const now = Date.parse('2026-09-14T00:00:00.000Z');
const stockAccount = {
  id: 9,
  account_identifier: 'account@example.com',
  account_type: 'sharing',
  profile_info: 'Profile 1',
  pin_info: '1234',
  account_secret_encrypted: 'encrypted-password',
  two_factor_secret_encrypted: 'encrypted-secret',
};

test('an active unexpired assignment exposes only buyer-safe account fields', () => {
  const result = serializeBuyerAssignment({
    id: 1,
    status: 'active',
    expired_at: '2026-09-15T00:00:00.000Z',
    stock_account: stockAccount,
  }, now);

  assert.equal(result.credential_available, true);
  assert.equal(result.stock_account.account_identifier, 'account@example.com');
  assert.equal(result.stock_account.has_two_factor_secret, true);
  assert.equal('two_factor_secret_encrypted' in result.stock_account, false);
  assert.equal('account_secret_encrypted' in result.stock_account, false);
});

test('credential changes stay on one assignment and the buyer response omits the encrypted values', () => {
  const assignment = { id: 1, status: 'active', expired_at: '2026-09-15T00:00:00.000Z', stock_account: stockAccount };
  const override = {
    account_identifier: 'updated@example.com',
    account_secret_encrypted: 'updated-encrypted-password',
    two_factor_secret_encrypted: null,
  };
  const edited = serializeBuyerAssignment({ ...assignment, credential_override: override }, now);
  const sibling = serializeBuyerAssignment({ ...assignment, id: 2 }, now);

  assert.equal(edited.stock_account.account_identifier, 'updated@example.com');
  assert.equal(edited.stock_account.has_two_factor_secret, false);
  assert.equal('credential_override' in edited, false);
  assert.equal(sibling.stock_account.account_identifier, 'account@example.com');
  assert.equal(sibling.stock_account.has_two_factor_secret, true);
  assert.equal(credentials.resolveAssignmentCredentials(stockAccount, override).account_secret_encrypted, 'updated-encrypted-password');
  assert.equal(credentials.resolveAssignmentCredentials(stockAccount, override).two_factor_secret_encrypted, null);
  assert.equal(credentials.resolveAssignmentCredentials(stockAccount, { account_identifier: 'only-email@example.com' }).two_factor_secret_encrypted, 'encrypted-secret');

  const expired = serializeBuyerAssignment({ ...assignment, status: 'expired', credential_override: override }, now);
  assert.equal('credential_override' in expired, false);
  assert.equal('account_identifier' in expired.stock_account, false);
});

test('an active assignment past its expiry remains in history without credentials', () => {
  const result = serializeBuyerAssignment({
    id: 2,
    status: 'active',
    expired_at: '2026-09-13T00:00:00.000Z',
    stock_account: [stockAccount],
  }, now);

  assert.equal(result.status, 'active');
  assert.equal(result.credential_available, false);
  assert.equal(result.stock_account.id, 9);
  assert.equal(result.stock_account.account_type, 'sharing');
  assert.equal('account_identifier' in result.stock_account, false);
  assert.equal('profile_info' in result.stock_account, false);
  assert.equal('pin_info' in result.stock_account, false);
});

test('a non-active assignment is retained but redacted even before its expiry', () => {
  const result = serializeBuyerAssignment({
    id: 3,
    status: 'replaced',
    expired_at: '2026-09-15T00:00:00.000Z',
    stock_account: stockAccount,
  }, now);

  assert.equal(result.credential_available, false);
  assert.equal('account_identifier' in result.stock_account, false);
});

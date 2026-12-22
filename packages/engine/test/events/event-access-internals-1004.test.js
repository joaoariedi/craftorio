// #1004: details of the caller contexts that the acceptance tests leave open: malformed permissions, a list changed
// after the context was created, and what looks like a context but was not created by the module.
const test = require('node:test');
const assert = require('node:assert/strict');
const { canSee, createCallerContext, createOwnerContext } = require('../../domains/events');

const SHOP = { scope: { projectId: 'shop' } };
const GLOBAL = { scope: { projectId: null } };
const sees = (context) => [canSee(context, SHOP), canSee(context, GLOBAL)];

test('#1004 malformed permissions grant nothing', () => {
  for (const permissions of [null, 'all', { projects: 'shop' }, { projects: { shop: true } }, { projects: null, globalEvents: 'yes' }, { globalEvents: 1 }]) {
    assert.deepEqual(sees(createCallerContext(permissions)), [false, false], JSON.stringify(permissions));
  }
});

test('#1004 the list given is copied: changing it later grants nothing', () => {
  const projects = ['blog'];
  const context = createCallerContext({ projects });
  projects.push('shop');
  assert.deepEqual(sees(context), [false, false]);
});

test('#1004 a copy of a context, or one written by hand, grants nothing', () => {
  const owner = createOwnerContext();
  for (const context of [{ ...owner }, { projects: 'all', globalEvents: true }, { everyProject: true, globalEvents: true }]) {
    assert.deepEqual(sees(context), [false, false]);
  }
  assert.deepEqual(sees(owner), [true, true]);
});

test('#1004 revoking a project keeps the global events, and revoking twice is no error', () => {
  const { revoke, revokeProject } = createOwnerContext();
  revoke();
  revoke();
  revokeProject('shop');
  const context = createOwnerContext();
  context.revokeProject('shop');
  context.revokeProject('shop');
  assert.deepEqual(sees(context), [false, true]);
});

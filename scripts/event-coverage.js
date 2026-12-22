// Event coverage (#1012, #1015): reads the engine's code (acorn syntax tree, packages/shared/code-complexity.js
// parse) and finds each place where a failure can be lost. The files are the paths of
// packages/engine/modules.json (relative to packages/engine, `../shared/` included); a root without it has
// no problems (the rule tests run on scratch folders).
//
// The failure paths and what loses the failure in each:
//   construct              loses the failure                     keeps it
//   catch                  empty catch, log only, return null    a recorder call, throw, return Promise.reject(e)
//                          or false, an `if` without `else`      in every branch (`if` with `else`)
//   .catch(fn), .then(_, fn)  `.catch(() => {})`                 the same as a catch
//   'error' event          `x.on('error', () => {})`             a recorder call or a rethrow in the handler
//   'exit'/'close' event   the exit code is never tested         `if (code !== 0) { record }`
//   callback error         `(err, data) => cb(null, data)`       `if (err) return cb(err)`
//   return in finally      `finally { return x; }` drops the error  a finally without return
// A callback error is the first parameter of a function argument named err, error or …Err(or), or of the
// last argument of a Node callback API (fs.readFile, child_process.exec…, resolved through its `require`,
// never by the method's name), whatever its name; a callback with no parameter there ignores the error.
// A named handler or helper (`.on('exit', onExit)`, `.catch(handle)`) is read from its declaration in the
// file, in the declaration's scope.
//
// Each path is one of five classes:
//   recorded    a call to recordFailure or recordAtBoundary (or a function marked by recordsItsFailures(fn, true)),
//               resolved through its `require('@craftorio/shared/event-record')` binding in the call's lexical
//               scope, never by name alone (accounts/readings.js and triggers.js have their own
//               `recordFailure`, a local declaration or a parameter shadows the import: those do not count)
//   passed on   rethrown, a rejected promise that is returned, a Promise executor's `reject(e)`, or a callback
//               parameter (cb, callback, done, next) called with the error
//   expected    expectedFailure(e, { code: '<literal>', reason: '<non-empty literal>' }); any other
//               code or reason (a spread, a computed key) is a general exception and is refused (kind
//               `refused`, a missing path)
//   undecided   the error goes to a callee the analyser cannot resolve (`handlers[kind](e)`), to an executor's
//               `resolve`, or to a parameter that is not a callback
//   missing     everything else
// A call counts only where it always runs: not inside a function declared in the path, not on the right of
// `&&`/`||`/`??`, not in a loop's body, a switch case or an inner catch, and in both branches of a `?:`
// or an `if`; a helper's returned rejection counts only where the call is returned or awaited. Missing, undecided and refused paths are problems (R24);
// a file that cannot be read or parsed is a problem of its own (kind `unreadable`, R26), never skipped; a
// file modules.json names that does not exist is unreadable too.
//
// The report (#1015) counts the classes per module and boundary (the path's file), with file:line per path
// (R27), for every module of modules.json, a module without paths showing zeros (R26). Each module has a
// contract, packages/engine/event-contracts/<module>.json { "module", "mode": "report" | "audited" }: an
// audited module's missing, undecided and refused paths are findings of the `event-coverage` rule of
// scripts/check.js; a module in report mode only reports (R24, plan D2). The rule also checks the event
// catalog's modules (packages/engine/domains/events/event-catalog.js, R19) and the unreadable files.
//
//   npm run check:events                          every problem of this checkout; exit 1 with any
//   node scripts/event-coverage.js --root <dir>   the same on another checkout
//   node scripts/event-coverage.js --report [--json] [--module <name>]
//                                                 the report (text or JSON); exit 1 on a rule finding of
//                                                 what it shows (--module: that module's, no catalog check);
//                                                 --module alone is the report of that module too
//
//   checkEventCoverage(root, { module })   [{ file, line, construct, kind, message }]
//   classifyFile(root, file)               { paths: [{ file, line, construct, kind }], problem } for one file
//   coverageReport(root, { module })       { modules: [{ module, mode, counts, boundaries, paths, unreadable }] }
//   eventCoverageRule(root, { module })    the check's findings, one text each

'use strict';

const fs = require('fs');
const path = require('path');
const { catalogProblems } = require('@craftorio/engine/domains/events');
const { moduleLookup } = require('@craftorio/engine/engine/affected-tests');
const { children, isFunction, parse } = require('@craftorio/shared/code-complexity');
const { listFiles } = require('./source-tree');

const ROOT = path.join(__dirname, '..');
const ENGINE = 'packages/engine';
const MANIFEST = `${ENGINE}/modules.json`;
const CONTRACTS = `${ENGINE}/event-contracts`;
const CATALOG = `${ENGINE}/domains/events/event-catalog.js`;
const RECORDER = '@craftorio/shared/event-record';
const RECORDER_FILE = 'packages/shared/event-record';
const SOURCE = /\.[cm]?js$/;
const CLASSES = ['recorded', 'passed_on', 'expected', 'undecided', 'missing'];
const PROBLEMS = new Set(['missing', 'refused', 'undecided']);
const MODES = new Set(['audited', 'report']);
const LISTENERS = new Set(['addListener', 'on', 'once', 'prependListener']);
const CALLBACK_ERROR = /^(err|error)$|Err(or)?$/;
const CALLBACK_PARAM = /^(callback|cb|done|next)$/;
// Node APIs whose last function argument gets the error first, whatever its parameter's name
const NODE_CALLBACKS = new Set([
  'access',
  'appendFile',
  'chmod',
  'copyFile',
  'exec',
  'execFile',
  'lstat',
  'mkdir',
  'mkdtemp',
  'readFile',
  'readdir',
  'readlink',
  'realpath',
  'rename',
  'rm',
  'rmdir',
  'stat',
  'symlink',
  'unlink',
  'writeFile',
]);
// the Node modules those APIs come from (`required`: the callback is not optional, so the last argument is it)
const NODE_APIS = {
  child_process: { names: new Set(['exec', 'execFile']), required: false },
  fs: { names: NODE_CALLBACKS, required: true },
};
const SCOPES = new Set(['ArrowFunctionExpression', 'BlockStatement', 'CatchClause', 'ForInStatement', 'ForOfStatement', 'ForStatement', 'FunctionDeclaration', 'FunctionExpression', 'Program', 'SwitchStatement']);
const MAX_DEPTH = 3;
// the first class found in a statement wins in this order; the worst branch of an `if` wins in RANK's;
// `rejected` only exists inside a helper (localKind): its caller turns it into passed_on or nothing
const DECISIONS = ['recorded', 'expected', 'refused', 'passed_on', 'rejected', 'undecided'];
const RANK = { missing: 0, refused: 1, undecided: 2, rejected: 3 };
const HINTS = {
  missing: 'the failure is lost: record it (recordFailure or recordAtBoundary of @craftorio/shared/event-record), pass it on, or declare it with expectedFailure(e, { code, reason })',
  refused: 'a general exception: expectedFailure needs a literal code and a non-empty literal reason',
  undecided: 'the failure goes to a callee the analyser cannot resolve or prove (a computed callee, resolve, a parameter that is not a callback): call it by name or record the failure',
};

// ---- scopes and bindings --------------------------------------------------------------------------------
// a binding: { kind: 'recorder', name } | { kind: 'namespace' } | { kind: 'function', fn }
//          | { kind: 'param', fn, index, name } | { kind: 'local' }
//          | { kind: 'nodeModule', module } | { kind: 'nodeApi', module, name }   (NODE_APIS)

function isRecorderRequire(node, env) {
  if (!node || node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'require') return false;
  const spec = node.arguments[0] && node.arguments[0].value;
  if (typeof spec !== 'string') return false;
  if (spec === RECORDER) return true;
  if (!spec.startsWith('.')) return false;
  const target = path.resolve(env.root, path.dirname(env.file), spec).replace(/\.js$/, '');
  return target === path.resolve(env.root, RECORDER_FILE);
}

// the NODE_APIS module a `require('fs')` / `require('node:fs')` names, or null (`fs/promises` has no callbacks)
function nodeModuleOf(node) {
  if (!node || node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || node.callee.name !== 'require') return null;
  const spec = node.arguments[0] && node.arguments[0].value;
  const name = typeof spec === 'string' ? spec.replace(/^node:/, '') : null;
  return name && Object.hasOwn(NODE_APIS, name) ? name : null;
}

function patternNames(p) {
  if (!p) return [];
  if (p.type === 'Identifier') return [p.name];
  if (p.type === 'ObjectPattern') return p.properties.flatMap((x) => patternNames(x.type === 'RestElement' ? x.argument : x.value));
  if (p.type === 'ArrayPattern') return p.elements.flatMap(patternNames);
  if (p.type === 'RestElement') return patternNames(p.argument);
  return p.type === 'AssignmentPattern' ? patternNames(p.left) : [];
}

function declareLocals(id, map) {
  for (const name of patternNames(id)) map.set(name, { kind: 'local' });
}

// a declarator: { recordFailure: rf } = require(…), events = require(…), rf = require(…).recordFailure, f = () => …
function declareDeclarator(decl, map, env) {
  const { id, init } = decl;
  if (isRecorderRequire(init, env) && id.type === 'Identifier') return map.set(id.name, { kind: 'namespace' });
  if (isRecorderRequire(init, env) && id.type === 'ObjectPattern') {
    declareLocals(id, map);
    for (const p of id.properties) {
      if (p.type === 'Property' && !p.computed && p.key.type === 'Identifier' && p.value.type === 'Identifier') map.set(p.value.name, { kind: 'recorder', name: p.key.name });
    }
    return map;
  }
  const member = init && init.type === 'MemberExpression' && !init.computed && isRecorderRequire(init.object, env);
  if (member && id.type === 'Identifier') return map.set(id.name, { kind: 'recorder', name: init.property.name });
  if (declareNodeApi(decl, map)) return map;
  if (id.type === 'Identifier' && isFunction(init)) return map.set(id.name, { kind: 'function', fn: init });
  return declareLocals(id, map);
}

// fs = require('fs'), { exec } = require('child_process'), rm = require('node:fs').rm; true when declared
function declareNodeApi({ id, init }, map) {
  const module = nodeModuleOf(init);
  if (module && id.type === 'Identifier') return map.set(id.name, { kind: 'nodeModule', module });
  if (module && id.type === 'ObjectPattern') {
    declareLocals(id, map);
    for (const p of id.properties) {
      if (p.type === 'Property' && !p.computed && p.key.type === 'Identifier' && p.value.type === 'Identifier') map.set(p.value.name, { kind: 'nodeApi', module, name: p.key.name });
    }
    return true;
  }
  const api = init && init.type === 'MemberExpression' && !init.computed && nodeModuleOf(init.object);
  return Boolean(api && id.type === 'Identifier' && map.set(id.name, { kind: 'nodeApi', module: api, name: init.property.name }));
}

function declareStatement(s, map, env, withVar) {
  const node = s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration' ? s.declaration : s;
  if (!node) return;
  if (node.type === 'VariableDeclaration' && (withVar || node.kind !== 'var')) node.declarations.forEach((d) => declareDeclarator(d, map, env));
  if (node.type === 'FunctionDeclaration' && node.id) map.set(node.id.name, { kind: 'function', fn: node });
  if (node.type === 'ClassDeclaration' && node.id) map.set(node.id.name, { kind: 'local' });
}

// the `var` declarations of a function or the program, in nested blocks too, not in nested functions
function hoistVars(body, map, env) {
  const visit = (node) => {
    if (isFunction(node)) return;
    if (node.type === 'VariableDeclaration' && node.kind === 'var') node.declarations.forEach((d) => declareDeclarator(d, map, env));
    for (const [, child] of children(node)) visit(child);
  };
  body.forEach(visit);
}

function buildScope(node, env) {
  const map = new Map();
  if (node.type === 'Program' || isFunction(node)) {
    if (isFunction(node)) node.params.forEach((p, index) => patternNames(p).forEach((name) => map.set(name, { kind: 'param', fn: node, index, name })));
    const body = node.type === 'Program' ? node.body : node.body.type === 'BlockStatement' ? node.body.body : [];
    hoistVars(body, map, env);
    body.forEach((s) => declareStatement(s, map, env, true));
  } else if (node.type === 'CatchClause') {
    declareLocals(node.param, map);
  } else if (node.type === 'BlockStatement') {
    node.body.forEach((s) => declareStatement(s, map, env, false));
  } else {
    if (node.type === 'SwitchStatement') {
      for (const arm of node.cases) for (const s of arm.consequent) declareStatement(s, map, env, false);
      return map;
    }
    const head = node.type === 'ForStatement' ? node.init : node.left;
    if (head && head.type === 'VariableDeclaration') head.declarations.forEach((d) => declareLocals(d.id, map));
  }
  return map;
}

function scopeOf(node, env) {
  if (!env.scopes.has(node)) env.scopes.set(node, buildScope(node, env));
  return env.scopes.get(node);
}

// the chain inside `node`: a function's body block shares the function's scope
function enter(node, parent, chain, env) {
  if (!SCOPES.has(node.type) || (node.type === 'BlockStatement' && isFunction(parent))) return chain;
  return [scopeOf(node, env), ...chain];
}

function lookup(name, chain) {
  for (const scope of chain) if (scope.has(name)) return scope.get(name);
  return null;
}

function walkScoped(node, chain, env, visit, parent = null) {
  const inner = enter(node, parent, chain, env);
  visit(node, inner);
  for (const [, child] of children(node)) walkScoped(child, inner, env, visit, node);
}

// the event-record export a call resolves to in its scope, or null
function recorderName(call, chain) {
  const c = call.callee;
  const b = c.type === 'Identifier' ? lookup(c.name, chain)
    : c.type === 'MemberExpression' && !c.computed && c.object.type === 'Identifier' ? lookup(c.object.name, chain) : null;
  if (!b) return null;
  if (b.kind === 'recorder' && c.type === 'Identifier') return b.name;
  return b.kind === 'namespace' && c.type === 'MemberExpression' ? c.property.name : null;
}

// recordsItsFailures(fn, true) marks fn's binding (a query, recordsItsFailures(fn), marks nothing);
// the first argument of `new Promise(fn)` is an executor; each function keeps the lexical chain of its
// declaration, so that a named handler or helper resolves its names where it is written, not where it is called
function prepass(ast, env) {
  walkScoped(ast, [], env, (n, chain) => {
    if (isFunction(n)) env.chains.set(n, chain);
    if (n.type === 'NewExpression' && n.callee.type === 'Identifier' && n.callee.name === 'Promise' && isFunction(n.arguments[0])) env.executors.add(n.arguments[0]);
    if (n.type !== 'CallExpression' || recorderName(n, chain) !== 'recordsItsFailures') return;
    const [fn, mark] = n.arguments;
    if (!fn || fn.type !== 'Identifier' || !mark || mark.type !== 'Literal' || mark.value !== true) return;
    const b = lookup(fn.name, chain);
    if (b) env.marked.add(b);
  });
}

// ---- classifying a failure path -----------------------------------------------------------------------

const isLiteralText = (n) => Boolean(n) && ((n.type === 'Literal' && typeof n.value === 'string')
  || (n.type === 'TemplateLiteral' && n.expressions.length === 0));
const literalText = (n) => (n.type === 'Literal' ? n.value : n.quasis[0].value.cooked);

// a literal code and a non-empty literal reason that nothing can override (no spread, no computed key)
function expectedKind(call) {
  const options = call.arguments[1];
  if (!options || options.type !== 'ObjectExpression') return 'refused';
  if (options.properties.some((p) => p.type !== 'Property' || p.computed)) return 'refused';
  const prop = (name) => options.properties.findLast((p) => p.key.name === name || p.key.value === name);
  const code = prop('code');
  const reason = prop('reason');
  if (!code || !isLiteralText(code.value) || !literalText(code.value)) return 'refused';
  if (!reason || !isLiteralText(reason.value) || !literalText(reason.value).trim()) return 'refused';
  return 'expected';
}

function mentions(node, name) {
  if (!name) return false;
  if (node.type === 'Identifier') return node.name === name;
  for (const [key, child] of children(node)) {
    if (!node.computed && (key === 'property' || key === 'key')) continue;
    if (mentions(child, name)) return true;
  }
  return false;
}
const isReject = (n) => Boolean(n) && n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed
  && n.callee.object.type === 'Identifier' && n.callee.object.name === 'Promise' && n.callee.property.name === 'reject';
const worst = (a, b) => ((RANK[b] ?? 9) < (RANK[a] ?? 9) ? b : a);
const chainIn = (node, ctx) => (node.type === 'BlockStatement' ? [scopeOf(node, ctx.env), ...ctx.chain] : ctx.chain);

// a parameter the error is given to: an executor's reject or a callback passes it on; resolve or any
// other parameter cannot be proven
function paramKind(b, env) {
  if (env.executors.has(b.fn)) return b.index === 1 ? 'passed_on' : 'undecided';
  return CALLBACK_PARAM.test(b.name) ? 'passed_on' : 'undecided';
}

// the chain a function's body resolves its names in: its declaration's, not its caller's
const chainOf = (fn, ctx) => ctx.env.chains.get(fn) || [scopeOf(fn, ctx.env), ...ctx.chain];

// a function of the file called with the error as its `index`th argument: its own body decides, in its own
// scope; a helper that only returns a rejected promise (or an async one that throws) is `rejected`, which
// passes the failure on only where the caller returns or awaits the call
function localKind(fn, index, ctx) {
  if (ctx.depth >= MAX_DEPTH) return 'undecided';
  const err = fn.params[index] && fn.params[index].type === 'Identifier' ? fn.params[index].name : null;
  const kind = classifyBody(bodyOf(fn), { ...ctx, chain: chainOf(fn, ctx), depth: ctx.depth + 1, err, helper: true });
  return fn.async && kind === 'passed_on' ? 'rejected' : kind;
}

function boundKind(call, ctx) {
  const c = call.callee;
  const index = call.arguments.findIndex((a) => a.type === 'Identifier' && a.name === ctx.err);
  if (c.type === 'MemberExpression' && c.computed) return call.arguments.some((a) => mentions(a, ctx.err)) ? 'undecided' : null;
  const b = c.type === 'Identifier' ? lookup(c.name, ctx.chain) : null;
  if (b && ctx.env.marked.has(b)) return call.arguments.some((a) => mentions(a, ctx.err)) ? 'recorded' : null;
  if (!b || index < 0) return null;
  if (b.kind === 'param') return index === 0 ? paramKind(b, ctx.env) : null;
  return b.kind === 'function' ? localKind(b.fn, index, ctx) : null;
}

// `returned`: the call's value is returned or awaited, so a rejected promise it gives goes on; a recorder
// decides only for the failure it is given (its first argument mentions it: `e`, `new Error(…, { cause: e })`):
// `catch (f) { recordFailure(e, EV) }` records the outer error and loses f
function callKind(call, ctx, returned) {
  const name = recorderName(call, ctx.chain);
  if (name && !(call.arguments[0] && mentions(call.arguments[0], ctx.err))) return null;
  if (name === 'recordFailure' || name === 'recordAtBoundary') return 'recorded';
  if (name === 'expectedFailure') return expectedKind(call);
  const kind = name ? null : boundKind(call, ctx);
  if (kind !== 'rejected') return kind;
  if (!returned) return null;
  return ctx.helper ? 'rejected' : 'passed_on';
}

const LOOPS = new Set(['ForInStatement', 'ForOfStatement', 'ForStatement', 'WhileStatement']);

// the best class a statement (or expression) decides, or null when it decides nothing; only what always
// runs counts: not a nested function, not the right of `&&`/`||`/`??`, a `?:` or an `if` only when both
// branches decide, not a loop's body (it may run zero times), a switch's cases or a try's catch clause
function decision(node, ctx, returned = false) {
  const found = new Set();
  const both = (a, b, ret) => {
    const [x, y] = [a && decision(a, ctx, ret), b && decision(b, ctx, ret)];
    if (x && y) found.add(worst(x, y));
  };
  const visit = (n, ret = false) => {
    if (isFunction(n)) return undefined;
    if (n.type === 'ReturnStatement') {
      if (isReject(n.argument)) found.add(ctx.helper ? 'rejected' : 'passed_on');
      return n.argument ? visit(n.argument, true) : undefined;
    }
    if (n.type === 'AwaitExpression') return visit(n.argument, true);
    if (LOOPS.has(n.type)) return [n.init, n.test, n.right].filter(Boolean).forEach((x) => visit(x));
    if (n.type === 'SwitchStatement') return visit(n.discriminant);
    if (n.type === 'TryStatement') return [n.block, n.finalizer].filter(Boolean).forEach((x) => visit(x));
    if (n.type === 'LogicalExpression') return visit(n.left);
    if (n.type === 'IfStatement' || n.type === 'ConditionalExpression') {
      visit(n.test);
      return both(n.consequent, n.alternate, ret);
    }
    if (n.type === 'CallExpression' && !n.optional) found.add(callKind(n, ctx, ret));
    for (const [, child] of children(n)) visit(child);
    return undefined;
  };
  visit(node, returned);
  return DECISIONS.find((k) => found.has(k)) || null;
}

const asList = (node) => (node.type === 'BlockStatement' ? node.body : [node]);
function ends(node) {
  const list = asList(node);
  const last = list[list.length - 1];
  return Boolean(last) && (last.type === 'ReturnStatement' || last.type === 'ThrowStatement');
}

// the statements after a block, kept in the chain outside it: a `const` of the block never resolves them
const outside = (rest, ctx) => (rest.length ? [{ type: 'Scoped', body: rest, chain: ctx.chain }] : []);

function classifyIf(stmt, rest, ctx) {
  const decided = decision(stmt.test, ctx);
  if (decided) return decided;
  const branch = (b) => classifyBody([...asList(b), ...(ends(b) ? [] : outside(rest, ctx))], { ...ctx, chain: chainIn(b, ctx) });
  return worst(branch(stmt.consequent), stmt.alternate ? branch(stmt.alternate) : classifyBody(rest, ctx));
}

// the parts of a statement classifyBody does not walk in order (a loop's body, a switch's cases, a try's
// blocks): a `return` or `throw` there ends the path where nothing decided may have run, so it counts on its
// own: what it decides, else passed_on for a throw and undecided for a return (`case 'ENOENT': return null`)
function escapes(stmt, ctx) {
  let kind = null;
  const visit = (n, inside, chain, parent) => {
    if (isFunction(n)) return;
    if (inside && (n.type === 'ReturnStatement' || n.type === 'ThrowStatement')) {
      const exit = decision(n, { ...ctx, chain }) || (n.type === 'ThrowStatement' ? 'passed_on' : 'undecided');
      kind = kind ? worst(kind, exit) : exit;
    }
    const nested = inside || LOOPS.has(n.type) || n.type === 'SwitchStatement' || n.type === 'TryStatement';
    const inner = enter(n, parent, chain, ctx.env);
    for (const [key, child] of children(n)) visit(child, nested, key === 'discriminant' ? chain : inner, n);
  };
  visit(stmt, false, ctx.chain, null);
  return kind;
}

// every statement of a failure path in order: the first one that decides, else missing; an exit inside a
// loop, a switch or a nested try (escapes) counts too, the worst of both wins
function classifyBody(stmts, ctx) {
  let escaped = null;
  const done = (kind) => (escaped ? worst(escaped, kind) : kind);
  for (let i = 0; i < stmts.length; i++) {
    const s = stmts[i];
    if (s.type === 'Scoped') return done(classifyBody(s.body, { ...ctx, chain: s.chain }));
    if (s.type === 'IfStatement') return done(classifyIf(s, stmts.slice(i + 1), ctx));
    if (s.type === 'BlockStatement') return done(classifyBody([...s.body, ...outside(stmts.slice(i + 1), ctx)], { ...ctx, chain: chainIn(s, ctx) }));
    const exit = escapes(s, ctx);
    if (exit) escaped = done(exit);
    const decided = decision(s, ctx);
    if (decided) return done(decided);
    if (s.type === 'ThrowStatement') return done('passed_on');
    if (s.type === 'ReturnStatement') return done('missing');
  }
  return done('missing');
}

// an arrow's expression body is what it returns
const bodyOf = (fn) => (fn.body.type === 'BlockStatement' ? fn.body.body : [{ type: 'ReturnStatement', argument: fn.body }]);
const paramName = (fn, i = 0) => (fn.params[i] && fn.params[i].type === 'Identifier' ? fn.params[i].name : null);

const isName = (n, name) => Boolean(n) && n.type === 'Identifier' && n.name === name;
const nothing = (n) => (n.type === 'Literal' && (n.value === 0 || n.value === null)) || (n.type === 'Identifier' && n.name === 'undefined');
const against = (t, name) => (isName(t.left, name) && nothing(t.right)) || (isName(t.right, name) && nothing(t.left));

// a test true whenever the failure is there: `err`, `code !== 0`, `err != null`, `err || x`
function failing(t, name) {
  if (isName(t, name)) return true;
  if (t.type === 'BinaryExpression' && ['!=', '!=='].includes(t.operator)) return against(t, name);
  return t.type === 'LogicalExpression' && t.operator === '||' && (failing(t.left, name) || failing(t.right, name));
}

// a test false whenever the failure is there: `!err`, `code === 0`, `err == null`, `!err && x`
function succeeding(t, name) {
  if (t.type === 'UnaryExpression' && t.operator === '!') return isName(t.argument, name);
  if (t.type === 'BinaryExpression' && ['==', '==='].includes(t.operator)) return against(t, name);
  return t.type === 'LogicalExpression' && t.operator === '&&' && (succeeding(t.left, name) || succeeding(t.right, name));
}

// a callback's or an exit handler's failure branch: the `if` whose test separates the failure from success,
// else the whole body (an `if (err.code === 'ENOENT')` keeps its other branch); the statements before that
// `if` run on the failure path too, so they stay (an earlier `if (err?.code === 'X') return cb(null)` loses it);
// the branch stays a block, so that its own declarations resolve its calls (classifyBody)
function failureBranch(stmts, name) {
  const at = stmts.findIndex((s) => s.type === 'IfStatement' && (failing(s.test, name) || succeeding(s.test, name)));
  if (at < 0) return stmts;
  const s = stmts[at];
  const before = stmts.slice(0, at);
  const rest = stmts.slice(at + 1);
  const branch = failing(s.test, name) ? s.consequent : s.alternate;
  if (!branch) return [...before, ...rest];
  return [...before, branch, ...(ends(branch) ? [] : rest)];
}

// a handler given as a name: its declaration in the file, a marked function, or a parameter
function namedHandler(fn, ctx, opts) {
  const b = fn.type === 'Identifier' ? lookup(fn.name, ctx.chain) : null;
  if (!b) return 'undecided';
  if (ctx.env.marked.has(b)) return 'recorded';
  if (b.kind === 'param') return paramKind(b, ctx.env);
  if (b.kind !== 'function' || ctx.depth >= MAX_DEPTH) return 'undecided';
  return classifyHandler(b.fn, { ...ctx, depth: ctx.depth + 1 }, opts);
}

function classifyHandler(fn, ctx, opts = {}) {
  if (!isFunction(fn)) return namedHandler(fn, ctx, opts);
  const err = paramName(fn);
  const inner = { ...ctx, chain: chainOf(fn, ctx), err };
  if (opts.tested && !mentions(fn.body, err)) return 'missing';
  const stmts = bodyOf(fn);
  return classifyBody(opts.tested ? failureBranch(stmts, err) : stmts, inner);
}

// ---- finding the failure paths ------------------------------------------------------------------------

const LISTENED = { close: 'exit', error: 'error', exit: 'exit' };

// the handler a call hands a failure to: [construct, handler, tested] or null
function handlerOf(call) {
  const c = call.callee;
  if (c.type !== 'MemberExpression' || c.computed) return null;
  const [a, b] = call.arguments;
  if (c.property.name === 'catch' && a) return ['.catch()', a, false];
  if (c.property.name === 'then' && b) return ['.then() rejection', b, false];
  if (!LISTENERS.has(c.property.name) || !a || a.type !== 'Literal' || !b) return null;
  if (LISTENED[a.value] === 'error') return ["'error' event", b, false];
  if (LISTENED[a.value] === 'exit') return [`'${a.value}' event`, b, true];
  return null;
}

// the NODE_APIS entry a call resolves to through its binding (`fs.readFile` with `fs = require('fs')`,
// `exec` from `require('child_process')`), or null: never by the method's name alone (RegExp#exec,
// fs.promises.readFile)
function nodeApi(call, chain) {
  const c = call.callee;
  let api = null;
  if (c.type === 'Identifier') {
    const b = lookup(c.name, chain);
    api = b && b.kind === 'nodeApi' ? b : null;
  } else if (c.type === 'MemberExpression' && !c.computed) {
    const b = c.object.type === 'Identifier' ? lookup(c.object.name, chain) : { kind: 'nodeModule', module: nodeModuleOf(c.object) };
    api = b && b.kind === 'nodeModule' && b.module ? { module: b.module, name: c.property.name } : null;
  }
  const spec = api && NODE_APIS[api.module];
  return spec && spec.names.has(api.name) ? spec : null;
}

// the callbacks of a call that get an error first: a function argument whose first parameter is named
// after an error, and the last argument of a Node callback API (after at least one other) when it is a
// function (one with no parameters ignores the error: missing), a function of the file, or a parameter
// (any one where the API requires its callback, a cb/callback/done/next one where it is optional); where the
// API requires it, any other last argument but a literal value is the callback too, and one the analyser
// cannot follow (`handlers[kind]`, an imported name) is undecided (classifyHandler)
const VALUES = new Set(['ArrayExpression', 'Literal', 'ObjectExpression', 'TemplateLiteral']);
function errorCallbacks(call, chain) {
  const last = call.arguments[call.arguments.length - 1];
  const out = call.arguments.filter((a) => isFunction(a) && CALLBACK_ERROR.test(paramName(a) || ''));
  const spec = call.arguments.length >= 2 && !out.includes(last) ? nodeApi(call, chain) : null;
  if (!spec) return out;
  if (isFunction(last)) return [...out, last];
  if (spec.required && !VALUES.has(last.type)) return [...out, last];
  const b = last.type === 'Identifier' ? lookup(last.name, chain) : null;
  const callback = b && (b.kind === 'function' || (b.kind === 'param' && (spec.required || CALLBACK_PARAM.test(b.name))));
  return callback ? [...out, last] : out;
}

function finallyReturns(finalizer) {
  const out = [];
  const visit = (node) => {
    if (isFunction(node)) return;
    if (node.type === 'ReturnStatement') out.push(node);
    for (const [, child] of children(node)) visit(child);
  };
  visit(finalizer);
  return out;
}

function tryPaths(node, ctx, add) {
  if (node.handler) {
    const err = paramName({ params: [node.handler.param].filter(Boolean) });
    const chain = [scopeOf(node.handler.body, ctx.env), scopeOf(node.handler, ctx.env), ...ctx.chain];
    add(node.handler, 'catch', classifyBody(node.handler.body.body, { ...ctx, chain, err }));
  }
  if (node.finalizer) for (const ret of finallyReturns(node.finalizer)) add(ret, 'return in finally', 'missing');
}

function callPaths(node, ctx, add, seen) {
  const handler = handlerOf(node);
  if (handler) {
    const [construct, fn, tested] = handler;
    seen.add(fn);
    add(node, construct, classifyHandler(fn, ctx, { tested }));
  }
  for (const arg of errorCallbacks(node, ctx.chain)) {
    if (seen.has(arg)) continue;
    seen.add(arg);
    add(arg, 'callback error', classifyHandler(arg, ctx, { tested: true }));
  }
}

function collectPaths(ast, env) {
  const paths = [];
  const seen = new Set();
  walkScoped(ast, [], env, (node, chain) => {
    const ctx = { chain, depth: 0, env, err: null };
    const add = (at, construct, kind) => paths.push({ file: env.file, line: at.loc.start.line, construct, kind });
    if (node.type === 'TryStatement') tryPaths(node, ctx, add);
    if (node.type === 'CallExpression') callPaths(node, ctx, add, seen);
  });
  return paths.sort((a, b) => a.line - b.line);
}

// one file's failure paths, or the problem that it cannot be read or parsed
function classifyFile(root, file) {
  try {
    const ast = parse(fs.readFileSync(path.join(root, file), 'utf8'), file);
    const env = { chains: new Map(), executors: new WeakSet(), file, marked: new WeakSet(), root, scopes: new Map() };
    prepass(ast, env);
    return { paths: collectPaths(ast, env), problem: null };
  } catch (err) {
    const message = `${file}:1 file: cannot read or parse the file (${err && err.message})`;
    return { paths: [], problem: { file, line: 1, construct: 'file', kind: 'unreadable', message } };
  }
}

// ---- modules ------------------------------------------------------------------------------------------

function readModules(root) {
  const file = path.join(root, MANIFEST);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8')).modules || {};
}

// module → its source files (the longest path of modules.json wins, as in the module map); a file path
// is kept even when it does not exist, so that reading it reports it (R26)
function moduleFiles(root, modules) {
  const lookupModule = moduleLookup(modules);
  const out = Object.fromEntries(Object.keys(modules).map((m) => [m, []]));
  if (!lookupModule) return out;
  const files = new Set();
  for (const m of Object.values(modules)) {
    for (const p of Array.isArray(m && m.paths) ? m.paths : []) {
      const rel = path.posix.normalize(path.posix.join(ENGINE, String(p).replace(/\\/g, '/'))).replace(/\/$/, '');
      if (String(p).endsWith('/')) listFiles(root, rel, SOURCE).forEach((f) => files.add(f));
      else files.add(rel);
    }
  }
  for (const f of [...files].sort()) {
    const m = lookupModule(f);
    if (m && out[m]) out[m].push(f);
  }
  return out;
}

function contractMode(root, module) {
  const file = path.join(root, CONTRACTS, `${module}.json`);
  if (!fs.existsSync(file)) return { mode: 'report', problem: null };
  try {
    const mode = JSON.parse(fs.readFileSync(file, 'utf8')).mode;
    if (MODES.has(mode)) return { mode, problem: null };
    return { mode: 'report', problem: `${CONTRACTS}/${module}.json: mode "${mode}" is neither "report" nor "audited"` };
  } catch (err) {
    return { mode: 'report', problem: `${CONTRACTS}/${module}.json: cannot read the contract (${err.message})` };
  }
}

function countOf(paths) {
  const counts = Object.fromEntries([...CLASSES, 'total'].map((k) => [k, 0]));
  for (const p of paths) {
    counts[p.kind === 'refused' ? 'missing' : p.kind] += 1;
    counts.total += 1;
  }
  return counts;
}

function moduleEntry(root, module, files) {
  const results = files.map((f) => classifyFile(root, f));
  const paths = results.flatMap((r) => r.paths);
  const boundaries = files.map((f) => ({ boundary: f, counts: countOf(paths.filter((p) => p.file === f)) }));
  const { mode, problem } = contractMode(root, module);
  return {
    boundaries,
    contractProblem: problem,
    counts: countOf(paths),
    mode,
    module,
    paths,
    unreadable: results.map((r) => r.problem).filter(Boolean),
  };
}

// { modules: [...] }; an unknown `module` throws, naming it
function coverageReport(root = ROOT, { module = null } = {}) {
  const modules = readModules(root);
  if (!modules) return { modules: [] };
  if (module && !Object.hasOwn(modules, module)) throw new Error(`"${module}" is not a module of ${MANIFEST}`);
  const files = moduleFiles(root, modules);
  const names = Object.keys(modules).filter((m) => !module || m === module).sort();
  return { modules: names.map((m) => moduleEntry(root, m, files[m])) };
}

const problemsOf = (report) => report.modules.flatMap((m) => [
  ...m.unreadable,
  ...m.paths.filter((p) => PROBLEMS.has(p.kind))
    .map((p) => ({ ...p, message: `${p.file}:${p.line} ${p.construct}: ${p.kind}: ${HINTS[p.kind]}` })),
]);

function checkEventCoverage(root = ROOT, { module = null } = {}) {
  return problemsOf(coverageReport(root, { module }));
}

function catalogFindings(root, modules) {
  const file = path.join(root, CATALOG);
  if (!fs.existsSync(file)) return [];
  delete require.cache[require.resolve(file)];
  const { EVENT_CATALOG } = require(file);
  return catalogProblems(EVENT_CATALOG || {}, Object.keys(modules)).map((p) => `${CATALOG}: ${p}`);
}

// the findings of a report already computed: invalid contracts, unreadable files (R26) and every missing,
// undecided or refused path of an audited module (R24)
const reportFindings = (report) => report.modules.flatMap((m) => [
  ...(m.contractProblem ? [m.contractProblem] : []),
  ...m.unreadable.map((p) => p.message),
  ...(m.mode === 'audited' ? m.paths.filter((p) => PROBLEMS.has(p.kind)).map((p) => `${p.file}:${p.line} ${p.construct}: ${p.kind} in audited module ${m.module}: ${HINTS[p.kind]}`) : []),
]);

// the check's findings: the catalog's unknown modules (R19, the whole run only) and the report's findings;
// `module` limits them to that module
function eventCoverageRule(root = ROOT, { module = null } = {}) {
  const modules = readModules(root);
  if (!modules) return [];
  const report = coverageReport(root, { module });
  return [...(module ? [] : catalogFindings(root, modules)), ...reportFindings(report)];
}

// ---- the command --------------------------------------------------------------------------------------

const countsText = (c) => `recorded ${c.recorded}, passed on ${c.passed_on}, expected ${c.expected}, undecided ${c.undecided}, missing ${c.missing}, total ${c.total}`;

function reportText(report) {
  const lines = [];
  for (const m of report.modules) {
    lines.push(`${m.module} (${m.mode}): ${countsText(m.counts)}`);
    for (const b of m.boundaries.filter((x) => x.counts.total)) {
      lines.push(`  ${b.boundary}: ${countsText(b.counts)}`);
      for (const p of m.paths.filter((x) => x.file === b.boundary)) lines.push(`    ${p.file}:${p.line} ${p.construct} ${p.kind}`);
    }
    for (const p of m.unreadable) lines.push(`  ${p.message}`);
  }
  return lines.join('\n');
}

const option = (argv, name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);

// the report and its findings, from one analysis; a module filter applies to both
function runReport(root, argv, module) {
  const report = coverageReport(root, { module });
  const json = argv.includes('--json');
  console.log(json ? JSON.stringify({ modules: report.modules.map(({ contractProblem, ...m }) => m) }, null, 2) : reportText(report));
  const modules = readModules(root);
  const findings = modules ? [...(module ? [] : catalogFindings(root, modules)), ...reportFindings(report)] : [];
  for (const f of findings) console.error(`event-coverage: ${f}`);
  return findings.length ? 1 : 0;
}

function runProblems(root, module) {
  const problems = checkEventCoverage(root, { module });
  for (const p of problems) console.log(p.message);
  console.log(problems.length ? `event-coverage: ${problems.length} problem(s)` : 'event-coverage: pass');
  return problems.length ? 1 : 0;
}

function main(argv = process.argv.slice(2)) {
  const at = argv.indexOf('--root');
  const root = at >= 0 ? path.resolve(argv[at + 1]) : ROOT;
  const only = option(argv, '--module');
  try {
    return argv.includes('--report') || only ? runReport(root, argv, only) : runProblems(root, null);
  } catch (err) {
    console.error(`event-coverage: ${err.message}`);
    return 1;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = {
  checkEventCoverage,
  classifyFile,
  coverageReport,
  eventCoverageRule,
  main,
};

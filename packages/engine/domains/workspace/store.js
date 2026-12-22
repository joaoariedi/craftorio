// The workspace's SQLite index (<workspace>/index.db, #76), next to the files and never instead of
// them: node:sqlite (built into Node 24 / Electron 44, no dependency), WAL mode, a busy timeout and a
// schema versioned with migrations (PRAGMA user_version). Only the service opens it (one handle per
// workspace; the engine emits, the service writes); the renderer and the browser UI reach it through
// the service's channels. What lives here and why: docs/agents/storage.md.
//
// Tables:
//   runs           a rebuildable cache of runs/<id>/ (packages/engine/domains/run/runs.js listRuns/indexRun): one row per run
//                  with its list fields, the readRun object (`info`), its summary.json and the file
//                  signature it was read at; a row whose signature no longer matches is read again.
//                  Deleting index.db loses nothing: the next listing rebuilds it.
//   run_files      the files each run's own commits changed (packages/engine/domains/project/repo-performance.js, Analytics'
//                  Repository performance and the Product Owner's conflict map), keyed by the commit
//                  range they were read from (commits never change); rebuilt from git when missing.
//   run_artifacts, artifact_paths
//                  each run's artifact list (packages/engine/domains/run/run-artifacts.js, #200) with the size + mtime it was
//                  read at and how far its events.jsonl was read; artifact_paths maps a project copy's
//                  path to the runs that saved it. Rebuilt from runs/ when missing.
//   queues, queue_items, queue_claims
//                  the retired Backlog queues (#446): never written any more; the items an older
//                  version left are read (leftoverQueues), planned in the roadmap (packages/engine/
//                  domains/roadmap/roadmap.js moveLeftoverQueues) and only then dropped
//                  (dropLeftoverQueue). Migrations only grow, so the tables stay.
//   gates          a row per approval.requested, closed on approval.resolved or the run's end; the
//                  open gates of runs that did not survive a restart become `interrupted`.
//   notifications  every notice (run started/finished/failed, gate waiting, CLI session waiting, push
//                  merge conflict...),
//                  for the notification center; kept notificationRetentionDays days (settings).
//   usage_files    the local-usage scan's state of each CLI transcript (#389, packages/engine/domains/local/local-usage.js): its
//                  size + mtime key, how far it was read, its records (as rows) and its sessions'
//                  folded times and recent ids (encodeEntry). Written in small batches by the scan's
//                  worker thread (packages/engine/domains/local/local-usage-worker.js) through its own connection; rebuildable.
//   guard_events   the memory guard's events (#1033: memory.hold, process.killed), a row per run, time and type, recorded as
//                  they happen: what the suggestion of fewer concurrent runs reads, never the runs' logs. Those an
//                  older version left in the logs are imported once (packages/engine/domains/workspace/guard-history.js);
//                  rebuilding the runs cache keeps them, deleting the run removes them.
//
// `openStore(ws)` opens (or reopens) the store of a workspace layout; `storeFor(dir)` finds the open
// store whose runs or backlog folder is `dir`, so packages/engine/domains/run/runs.js and packages/engine/domains/backlog/backlog.js use it when the
// service has one and fall back to the plain files otherwise (scripts/run.js, unit tests).

const path = require('path');
const { pathKey } = require('../machine/platform-paths');
const { forget, once } = require('../../engine/read-once');

// loaded on first use: a process that never opens a store (scripts/run.js, unit tests) never loads it
let sqlite = null;
const databaseClass = () => (sqlite ??= require('node:sqlite')).DatabaseSync;

// Bump when the readRun object (`runs.info`) changes shape: the runs cache is emptied at the next
// start and rebuilt from runs/.
const RUNS_CACHE = 4;
const BUSY_TIMEOUT_MS = 5000;

// One entry per schema version, applied in order inside a transaction.
const MIGRATIONS = [
  `CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
   CREATE TABLE runs (
     run_id TEXT PRIMARY KEY, workflow TEXT, version TEXT, project_id TEXT, issues TEXT, status TEXT,
     mock INTEGER NOT NULL DEFAULT 0, started_at TEXT, finished_at TEXT, duration_ms INTEGER,
     tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL DEFAULT 0, pr_url TEXT, resumed_from TEXT,
     sig TEXT, info TEXT NOT NULL, summary TEXT, indexed_at TEXT NOT NULL);
   CREATE INDEX runs_started ON runs(started_at);
   CREATE INDEX runs_project ON runs(project_id);
   CREATE TABLE queues (
     project_id TEXT PRIMARY KEY, paused INTEGER NOT NULL DEFAULT 0, error TEXT,
     inputs TEXT NOT NULL DEFAULT '{}', skipped TEXT NOT NULL DEFAULT '[]');
   CREATE TABLE queue_items (
     project_id TEXT NOT NULL, position INTEGER NOT NULL, number INTEGER, added_at TEXT, item TEXT NOT NULL,
     PRIMARY KEY (project_id, position));
   CREATE TABLE queue_claims (
     project_id TEXT NOT NULL, number INTEGER NOT NULL, owner TEXT, claimed_at TEXT NOT NULL,
     PRIMARY KEY (project_id, number));
   CREATE TABLE gates (
     run_id TEXT NOT NULL, approval_id TEXT NOT NULL, step_id TEXT, message TEXT, choices TEXT, gate TEXT,
     requested_at TEXT, state TEXT NOT NULL DEFAULT 'open', closed_at TEXT,
     PRIMARY KEY (run_id, approval_id));
   CREATE INDEX gates_state ON gates(state);
   CREATE TABLE notifications (
     id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, kind TEXT, run_id TEXT, project_id TEXT,
     issue TEXT, title TEXT NOT NULL, body TEXT, target TEXT, created_at TEXT NOT NULL, read_at TEXT);
   CREATE INDEX notifications_created ON notifications(created_at);`,
  `CREATE TABLE run_files (run_id TEXT PRIMARY KEY, range_key TEXT NOT NULL, files TEXT NOT NULL);`,
  `CREATE TABLE run_artifacts (
     run_id TEXT PRIMARY KEY, quick TEXT NOT NULL, finished INTEGER NOT NULL DEFAULT 0, events_offset INTEGER NOT NULL DEFAULT 0,
     saved TEXT NOT NULL, files TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, images INTEGER NOT NULL DEFAULT 0);
   CREATE TABLE artifact_paths (path TEXT NOT NULL, run_id TEXT NOT NULL, PRIMARY KEY (path, run_id));
   CREATE INDEX artifact_paths_run ON artifact_paths(run_id);`,
  `CREATE TABLE run_figures (run_id TEXT PRIMARY KEY, sig TEXT NOT NULL, figures TEXT NOT NULL);`,
  `CREATE TABLE usage_files (file TEXT PRIMARY KEY, key TEXT NOT NULL, state TEXT NOT NULL);`,
  `CREATE TABLE guard_events (run_id TEXT NOT NULL, ts TEXT NOT NULL, type TEXT NOT NULL, PRIMARY KEY (run_id, ts, type));
   CREATE INDEX guard_events_ts ON guard_events(ts);`,
];

const open = new Map(); // workspace root → store
const norm = (p) => pathKey(String(p));
const json = (v) => (v === undefined ? null : JSON.stringify(v));
const parse = (s, fallback = null) => {
  if (s == null) return fallback;
  try { return JSON.parse(s); } catch { return fallback; }
};
const now = () => new Date().toISOString();

/**
 * The open store whose workspace has `dir` as its runs or backlog folder, or null.
 * @param {string | null | undefined} dir
 * @returns {Record<string, any> | null} the store (openStore), its methods
 */
function storeFor(dir) {
  if (!dir) return null;
  const key = norm(dir);
  for (const s of open.values()) if (norm(s.ws.runs) === key || norm(s.ws.backlog) === key) return s;
  return null;
}

/** Opens the index of a workspace layout (packages/engine/domains/workspace/workspace.js layout), migrating it to the current schema. */
function openStore(ws) {
  const prev = open.get(norm(ws.root));
  // two services of one process on the same workspace share the handle; the last close() closes it
  if (prev) { prev.refs++; return prev; }
  const Database = databaseClass();
  const db = new Database(ws.index || path.join(ws.root, 'index.db'));
  db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');

  let depth = 0;
  // fn inside one IMMEDIATE transaction (the write lock is taken at BEGIN, so two processes never
  // read the same state and both write); nested calls join the outer transaction
  function transaction(fn) {
    if (depth) return fn();
    db.exec('BEGIN IMMEDIATE');
    depth++;
    try {
      const out = fn();
      depth--;
      db.exec('COMMIT');
      return out;
    } catch (e) {
      depth--;
      try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
      throw e;
    }
  }

  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version > MIGRATIONS.length) {
    db.close();
    throw new Error(`index.db is from a newer version of the app (schema ${version}, this one knows ${MIGRATIONS.length}). Delete it to rebuild it.`);
  }
  for (let v = version; v < MIGRATIONS.length; v++) {
    transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }

  const getMeta = (key) => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
  const setMeta = (key, value) => db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
  // the runs cache from another readRun shape: emptied, rebuilt by the next listing
  if (getMeta('runs_cache') !== String(RUNS_CACHE)) {
    transaction(() => {
      db.exec('DELETE FROM runs');
      setMeta('runs_cache', RUNS_CACHE);
    });
  }

  // ---- runs (a cache of runs/<id>/) ------------------------------------------------------------
  // #975: each row's `info` parsed once while its text stays the same (a listing reads every row); its reader gets
  // a copy of the object, whose lists it never changes
  let parsedRows = new Map(); // run id → { text, info }
  function runRow(r) {
    let hit = parsedRows.get(r.run_id);
    if (hit?.text !== r.info) parsedRows.set(r.run_id, hit = { text: r.info, info: parse(r.info) });
    return { runId: r.run_id, sig: r.sig, info: hit.info && { ...hit.info }, summary: r.summary };
  }
  const resumersKey = `resumed runs of ${ws.root}`;
  let spend = 0; // #983: see spendRevision
  const store = {
    ws,
    path: ws.index || path.join(ws.root, 'index.db'),
    transaction,

    /** run id → { sig, info } of every indexed run. */
    runEntries() {
      const rows = new Map(db.prepare('SELECT run_id, sig, info FROM runs').all().map((r) => [r.run_id, runRow(r)]));
      if (parsedRows.size > rows.size) parsedRows = new Map([...parsedRows].filter(([id]) => rows.has(id))); // deleted runs
      return rows;
    },
    /** Indexes one run: `info` is runs.readRun's object, `summary` the text of its summary.json (or null). */
    putRun(info, sig, summary = null) {
      forget(resumersKey);
      if (!info.mock && (db.prepare('SELECT summary FROM runs WHERE run_id = ?').get(info.runId)?.summary ?? null) !== summary) spend++;
      db.prepare(`INSERT INTO runs (run_id, workflow, version, project_id, issues, status, mock, started_at, finished_at,
          duration_ms, tokens, cost_usd, pr_url, resumed_from, sig, info, summary, indexed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET workflow = excluded.workflow, version = excluded.version, project_id = excluded.project_id,
          issues = excluded.issues, status = excluded.status, mock = excluded.mock, started_at = excluded.started_at,
          finished_at = excluded.finished_at, duration_ms = excluded.duration_ms, tokens = excluded.tokens, cost_usd = excluded.cost_usd,
          pr_url = excluded.pr_url, resumed_from = excluded.resumed_from, sig = excluded.sig, info = excluded.info,
          summary = excluded.summary, indexed_at = excluded.indexed_at`).run(
        info.runId, info.workflow ?? null, info.version ?? null, info.projectId ?? null, json(info.issues ?? null), info.status ?? null,
        info.mock ? 1 : 0, info.startedAt ?? null, info.finishedAt ?? null, Math.round(info.durationMs || 0), info.tokens?.total || 0,
        info.costUsd || 0, info.pr?.url ?? null, info.resumedFrom ?? null, sig ?? null, JSON.stringify(info), summary, now());
    },
    /** { sig, info } of one indexed run, or null. */
    runEntry(runId) {
      const r = db.prepare('SELECT run_id, sig, info FROM runs WHERE run_id = ?').get(String(runId));
      return r ? runRow(r) : null;
    },
    /** The ids of every indexed run (no `info` parsed). */
    runIds() {
      return new Set(db.prepare('SELECT run_id FROM runs').all().map((r) => r.run_id));
    },
    /** The latest indexed run that resumed `runId` (its workflow.started resumed_from, #384), or null. */
    runResumedBy(runId) {
      // #975: the column has no index, so one answer that asks it for many runs reads the resumed runs once
      const resumers = once(resumersKey, () => new Map(db.prepare('SELECT run_id, resumed_from FROM runs WHERE resumed_from IS NOT NULL ORDER BY started_at').all()
        .map((r) => [r.resumed_from, r.run_id])));
      return resumers.get(String(runId)) ?? null;
    },
    deleteRuns(ids) {
      if (ids.length) spend++;
      const del = db.prepare('DELETE FROM runs WHERE run_id = ?');
      const delArts = db.prepare('DELETE FROM run_artifacts WHERE run_id = ?');
      const delPaths = db.prepare('DELETE FROM artifact_paths WHERE run_id = ?');
      const delFigures = db.prepare('DELETE FROM run_figures WHERE run_id = ?');
      const delGuard = db.prepare('DELETE FROM guard_events WHERE run_id = ?');
      transaction(() => { for (const id of ids) { del.run(id); delArts.run(id); delPaths.run(id); delFigures.run(id); delGuard.run(id); } });
    },
    clearRuns() { spend++; db.exec('DELETE FROM runs; DELETE FROM run_artifacts; DELETE FROM artifact_paths; DELETE FROM run_figures;'); },
    /** The indexed list rows (no `info`), newest first: what Analytics and lists can query without the files. */
    runRows({ projectId } = {}) {
      const rows = projectId ? db.prepare('SELECT * FROM runs WHERE project_id = ? ORDER BY started_at DESC').all(projectId)
        : db.prepare('SELECT * FROM runs ORDER BY started_at DESC').all();
      return rows.map((r) => ({
        runId: r.run_id, workflow: r.workflow, version: r.version, projectId: r.project_id, issues: parse(r.issues),
        status: r.status, mock: !!r.mock, startedAt: r.started_at, finishedAt: r.finished_at, durationMs: r.duration_ms,
        tokens: r.tokens, costUsd: r.cost_usd, prUrl: r.pr_url, resumedFrom: r.resumed_from,
      }));
    },
    /** The summary.json of every indexed finished run (the shape packages/engine/domains/usage/usage.js reads), `mock: false` = real runs only. */
    runSummaries({ mock } = {}) {
      const rows = db.prepare('SELECT summary, mock FROM runs WHERE summary IS NOT NULL').all();
      return rows.filter((r) => mock === undefined || !!r.mock === mock).map((r) => parse(r.summary)).filter(Boolean);
    },
    /** #983: grows when what the finished runs spent may have changed: a real run's summary is new or another one, a run is gone. */
    spendRevision: () => spend,
    /** The files a run's commits changed ({ key, files }, packages/engine/domains/project/repo-performance.js), or null. */
    runFiles(runId) {
      const r = db.prepare('SELECT range_key, files FROM run_files WHERE run_id = ?').get(String(runId));
      return r ? { key: r.range_key, files: parse(r.files, []) } : null;
    },
    putRunFiles(runId, key, files) {
      db.prepare(`INSERT INTO run_files (run_id, range_key, files) VALUES (?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET range_key = excluded.range_key, files = excluded.files`).run(String(runId), String(key), JSON.stringify(files || []));
    },
    /** A run's figures (packages/engine/domains/run/run-analysis.js runFigures, #228) for its events file's `sig`, or null. */
    runFigures(runId, sig) {
      const r = db.prepare('SELECT sig, figures FROM run_figures WHERE run_id = ?').get(String(runId));
      return r && r.sig === String(sig) ? parse(r.figures) : null;
    },
    putRunFigures(runId, sig, figures) {
      db.prepare(`INSERT INTO run_figures (run_id, sig, figures) VALUES (?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET sig = excluded.sig, figures = excluded.figures`).run(String(runId), String(sig), JSON.stringify(figures));
    },
    /** A run's cached artifact index (packages/engine/domains/run/run-artifacts.js): { quick, finished, offset, saved, files, count, images }, or null. */
    runArtifacts(runId) {
      const r = db.prepare('SELECT * FROM run_artifacts WHERE run_id = ?').get(String(runId));
      return r ? { quick: r.quick, finished: !!r.finished, offset: r.events_offset, saved: parse(r.saved, []), files: parse(r.files, []), count: r.count, images: r.images } : null;
    },
    /** Stores a run's artifact index and the paths of its project copies (`norm` paths, for artifactRunIds). */
    putRunArtifacts(runId, e) {
      const id = String(runId);
      transaction(() => {
        db.prepare(`INSERT INTO run_artifacts (run_id, quick, finished, events_offset, saved, files, count, images) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(run_id) DO UPDATE SET quick = excluded.quick, finished = excluded.finished, events_offset = excluded.events_offset,
            saved = excluded.saved, files = excluded.files, count = excluded.count, images = excluded.images`).run(
          id, String(e.quick), e.finished ? 1 : 0, Math.max(0, Math.floor(e.offset || 0)), JSON.stringify(e.saved || []), JSON.stringify(e.files || []), e.count || 0, e.images || 0);
        db.prepare('DELETE FROM artifact_paths WHERE run_id = ?').run(id);
        const add = db.prepare('INSERT OR IGNORE INTO artifact_paths (path, run_id) VALUES (?, ?)');
        for (const f of e.files || []) if (f.location === 'external') add.run(norm(f.path), id);
      });
    },
    /** The runs whose artifact index lists `file` as a project copy. */
    artifactRunIds(file) {
      return db.prepare('SELECT run_id FROM artifact_paths WHERE path = ? ORDER BY run_id DESC').all(norm(file)).map((r) => r.run_id);
    },

    // ---- the memory guard's events (#1033) -----------------------------------------------------
    /** Records an event of the memory guard; the same one twice, or one without a valid time, adds nothing. */
    putGuardEvent(runId, { ts, type }) {
      const at = Date.parse(ts);
      if (!Number.isFinite(at)) return;
      db.prepare('INSERT OR IGNORE INTO guard_events (run_id, ts, type) VALUES (?, ?, ?)').run(String(runId), new Date(at).toISOString(), String(type));
    },
    /** The memory guard's events since `from` (epoch ms), oldest first: { run_id, ts, type }. */
    guardEvents(from) {
      return db.prepare('SELECT run_id, ts, type FROM guard_events WHERE ts >= ? ORDER BY ts').all(new Date(from).toISOString()).map((r) => ({ ...r }));
    },
    /** Whether the events an older version left only in the runs' logs were all imported. */
    guardEventsImported: () => getMeta('guard_events_imported') !== null,
    markGuardEventsImported() { setMeta('guard_events_imported', now()); },

    // ---- the retired Backlog queues (#446) -----------------------------------------------------
    /**
     * The items an older version left in the queue tables, per project ({ <projectId>: items }), in
     * the queue's order. Read only: the one-time move drops a project's rows once it is planned.
     */
    leftoverQueues() {
      const out = {};
      for (const r of db.prepare('SELECT project_id, item FROM queue_items ORDER BY project_id, position').all()) {
        const item = parse(r.item);
        if (item) (out[r.project_id] ||= []).push(item);
      }
      return out;
    },
    /** Empties one project's rows of the retired queue tables, once its items are in the roadmap. */
    dropLeftoverQueue(projectId) {
      transaction(() => {
        for (const table of ['queue_items', 'queues', 'queue_claims']) db.prepare(`DELETE FROM ${table} WHERE project_id = ?`).run(String(projectId));
      });
    },

    // ---- pending gates -------------------------------------------------------------------------
    /** Records a gate a run waits at (the engine's gate object: approval_id, step_id, message, choices, requested_at...). */
    openGate(runId, gate) {
      db.prepare(`INSERT INTO gates (run_id, approval_id, step_id, message, choices, gate, requested_at, state, closed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'open', NULL)
        ON CONFLICT(run_id, approval_id) DO UPDATE SET step_id = excluded.step_id, message = excluded.message, choices = excluded.choices,
          gate = excluded.gate, requested_at = excluded.requested_at, state = 'open', closed_at = NULL`).run(
        String(runId), String(gate.approval_id), gate.step_id ?? null, gate.message ?? null, json(gate.choices ?? null),
        JSON.stringify(gate), gate.requested_at ?? now());
    },
    closeGate(runId, approvalId, state = 'resolved') {
      db.prepare("UPDATE gates SET state = ?, closed_at = ? WHERE run_id = ? AND approval_id = ? AND state = 'open'").run(state, now(), String(runId), String(approvalId));
    },
    closeRunGates(runId, state = 'closed') {
      db.prepare("UPDATE gates SET state = ?, closed_at = ? WHERE run_id = ? AND state = 'open'").run(state, now(), String(runId));
    },
    /** The gates a run waits at, as the engine described them, oldest first. */
    openGates(runId) {
      return db.prepare("SELECT gate FROM gates WHERE run_id = ? AND state = 'open' ORDER BY requested_at").all(String(runId)).map((r) => parse(r.gate)).filter(Boolean);
    },
    /**
     * Marks `interrupted` the open gates of every run not in `liveRunIds` (at startup: their runs did
     * not survive, so nobody can answer them). Returns them ({ runId, approvalId, stepId, message,
     * headline, requestedAt }); headline: the gate's "What happened" line (#213), null before it.
     */
    interruptGates(liveRunIds = []) {
      const live = new Set([...liveRunIds].map(String));
      return transaction(() => {
        const rows = db.prepare("SELECT run_id, approval_id, step_id, message, gate, requested_at FROM gates WHERE state = 'open'").all().filter((r) => !live.has(r.run_id));
        const upd = db.prepare("UPDATE gates SET state = 'interrupted', closed_at = ? WHERE run_id = ? AND approval_id = ?");
        for (const r of rows) upd.run(now(), r.run_id, r.approval_id);
        return rows.map((r) => ({
          runId: r.run_id, approvalId: r.approval_id, stepId: r.step_id, message: r.message, headline: parse(r.gate)?.brief?.headline || null, requestedAt: r.requested_at,
        }));
      });
    },
    /** Gates by state ('open' | 'resolved' | 'closed' | 'interrupted'), newest first. */
    gates({ state, limit = 100 } = {}) {
      const rows = state ? db.prepare('SELECT * FROM gates WHERE state = ? ORDER BY requested_at DESC LIMIT ?').all(state, limit)
        : db.prepare('SELECT * FROM gates ORDER BY requested_at DESC LIMIT ?').all(limit);
      return rows.map((r) => ({
        runId: r.run_id, approvalId: r.approval_id, stepId: r.step_id, message: r.message, choices: parse(r.choices),
        requestedAt: r.requested_at, state: r.state, closedAt: r.closed_at,
      }));
    },

    // ---- notifications -------------------------------------------------------------------------
    /** Records a notice ({ kind, event, title, body, target } of packages/engine/domains/workspace/notifications.js) plus its run/project/issue. */
    addNotification({ type, kind = null, runId = null, projectId = null, issue = null, title, body = '', target = null }) {
      const createdAt = now();
      const r = db.prepare(`INSERT INTO notifications (type, kind, run_id, project_id, issue, title, body, target, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(String(type), kind, runId, projectId, issue == null ? null : String(issue), String(title || ''), String(body || ''), json(target), createdAt);
      return { id: Number(r.lastInsertRowid), type: String(type), kind, runId, projectId, issue: issue == null ? null : String(issue), title: String(title || ''), body: String(body || ''), target, createdAt, readAt: null };
    },
    /**
     * #417: one item per run. Updates in place (same id, so the same place in the list, unread again) the
     * run's item: the latest row of `n.runId` marked as its item (`target.runItem`, set here) whose type is
     * one of `types` (the run's lifecycle notices), or adds that row when the run has none. The mark, not
     * the type, finds it: a chain's paused notice is a run.failed too, yet a row of its own. A notice
     * without a runId is always a new row.
     */
    putRunNotification(n, types = []) {
      if (!n.runId || !types.length) return store.addNotification(n);
      n = { ...n, target: { ...(n.target || {}), runItem: true } };
      return transaction(() => {
        const found = db.prepare(`SELECT id FROM notifications WHERE run_id = ? AND json_extract(target, '$.runItem') = 1
            AND type IN (${types.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT 1`)
          .get(String(n.runId), ...types.map(String));
        if (!found) return store.addNotification(n);
        const createdAt = now();
        const issue = n.issue == null ? null : String(n.issue);
        db.prepare(`UPDATE notifications SET type = ?, kind = ?, project_id = COALESCE(?, project_id), issue = COALESCE(?, issue), title = ?, body = ?,
            target = ?, created_at = ?, read_at = NULL WHERE id = ?`).run(
          String(n.type), n.kind ?? null, n.projectId ?? null, issue, String(n.title || ''), String(n.body || ''), json(n.target ?? null), createdAt, found.id);
        const r = db.prepare('SELECT * FROM notifications WHERE id = ?').get(found.id);
        return {
          id: r.id, type: r.type, kind: r.kind, runId: r.run_id, projectId: r.project_id, issue: r.issue, title: r.title,
          body: r.body, target: parse(r.target), createdAt: r.created_at, readAt: r.read_at,
        };
      });
    },
    notifications({ limit = 100, unread = false } = {}) {
      const rows = db.prepare(`SELECT * FROM notifications ${unread ? 'WHERE read_at IS NULL' : ''} ORDER BY id DESC LIMIT ?`).all(Math.max(1, Math.floor(+limit) || 100));
      return rows.map((r) => ({
        id: r.id, type: r.type, kind: r.kind, runId: r.run_id, projectId: r.project_id, issue: r.issue, title: r.title,
        body: r.body, target: parse(r.target), createdAt: r.created_at, readAt: r.read_at,
      }));
    },
    unreadCount() {
      return db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL').get().n;
    },
    /** Marks notifications as read: the given ids, or every unread one when `ids` is empty or absent. */
    markRead(ids) {
      const at = now();
      if (!ids?.length) return Number(db.prepare('UPDATE notifications SET read_at = ? WHERE read_at IS NULL').run(at).changes);
      const upd = db.prepare('UPDATE notifications SET read_at = ? WHERE id = ? AND read_at IS NULL');
      return transaction(() => ids.reduce((n, id) => n + Number(upd.run(at, +id).changes), 0));
    },
    /**
     * Deletes the notifications older than `days` days (0 or less: keeps everything). #600: an unread notice whose
     * target has `keepUntilSeen` (the deep analysis's) stays whatever its age, until it is read.
     */
    pruneNotifications(days) {
      if (!(+days > 0)) return 0;
      const before = new Date(Date.now() - +days * 86400000).toISOString();
      return Number(db.prepare(`DELETE FROM notifications WHERE created_at < ?
          AND NOT (read_at IS NULL AND COALESCE(json_extract(target, '$.keepUntilSeen'), 0) = 1)`).run(before).changes);
    },

    refs: 1,
    close() {
      if (--store.refs > 0) return;
      open.delete(norm(ws.root));
      try { db.close(); } catch { /* already closed */ }
    },
  };

  open.set(norm(ws.root), store);
  return store;
}

module.exports = {
  MIGRATIONS,
  openStore,
  RUNS_CACHE,
  storeFor,
};

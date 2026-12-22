// @ts-check
// The stable private identity of an engine installation (#1001), known before a workspace opens. An installation is its
// data folder: CRAFTORIO_USER_DATA, else the app's one in the user's home.
// - <data>/instance-id: the id, made on the first start and never from a process id. It is written whole under another
//   name, then linked: starts at the same moment keep the first one.
// - CRAFTORIO_INSTANCE_ID replaces it (a plain name); the made one stays, and tells this installation from the others.
// - <data>/instances/<id>/: the identity's own folder, readable by its owner only.
// - ~/.craftorio/instances/<id>/: one claim (a heartbeat record, domains/run/run-owner.js) per live process that has the
//   id. A live claim of another installation refuses it: the same override twice, or a copied data folder.
// Never throws: with no safe identity, id and folder are null and `cause` says why, with no local path and no value.
// Docs: docs/agents/engine/served-engine.md.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { hold, ownerAlive } = require('../run');
const { appDataBase, pathKey } = require('./platform-paths');

/** @typedef {{ id: string | null, folder: string | null, cause: string | null }} Identity */

const OVERRIDE = 'CRAFTORIO_INSTANCE_ID';
// no dot and no separator: the id names folders
const PLAIN_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

// a refusal whose message is safe to show; any other error is told by its code only (its message has paths)
class Refused extends Error {}

const dataFolder = () => path.resolve(process.env.CRAFTORIO_USER_DATA
  || path.join(appDataBase({ platform: process.platform, env: process.env, home: os.homedir() }), 'craftorio'));

/** @param {string} dir */
function privateFolder(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') return; // no modes: the user's profile folder is private
  fs.chmodSync(dir, 0o700); // one that was already there
  if (fs.statSync(dir).mode & 0o077) throw new Refused('its folder cannot be made private on this file system.');
}

/** The id kept in the data folder, made when there is none. @param {string} data */
function keptId(data) {
  const file = path.join(data, 'instance-id');
  if (!fs.existsSync(file)) {
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, crypto.randomUUID(), { flag: 'wx', mode: 0o600, flush: true });
      fs.linkSync(tmp, file);
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'EEXIST') throw e; // another start was first: its id is the one
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }
  const id = fs.readFileSync(file, 'utf8').trim();
  if (!PLAIN_NAME.test(id)) throw new Refused('the instance-id file in its data folder is damaged. Delete it to get a new identity.');
  return id;
}

// Whether a claim's process is alive. One being written cannot be read: its time decides. A dead one is removed.
/** @param {string} file */
function claimAlive(file) {
  let owner;
  try { owner = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat) return false;
    owner = { heartbeat_at: stat.mtime.toISOString() };
  }
  if (ownerAlive(owner)) return true;
  fs.rmSync(file, { force: true });
  return false;
}

// Claims the id for this process until it ends. Looked at before writing, so a refused start never shows up to the
// others; and after, so that of two installations at the same moment at least one sees the other.
/** @param {string} id @param {string} installation @param {string} taken the refusal */
function claim(id, installation, taken) {
  const dir = path.join(os.homedir(), '.craftorio', 'instances', id);
  privateFolder(dir);
  const refuseTaken = () => {
    const alive = fs.readdirSync(dir).filter((name) => claimAlive(path.join(dir, name)));
    if (alive.some((name) => !name.startsWith(`${installation}.`))) throw new Refused(taken);
  };
  refuseTaken();
  const file = path.join(dir, `${installation}.${crypto.randomUUID()}.json`);
  const held = hold(file);
  try {
    JSON.parse(fs.readFileSync(file, 'utf8')); // hold() does not say when it could not write
    refuseTaken();
  } catch (e) {
    held.release();
    throw e;
  }
  process.once('exit', held.release);
}

/** This installation's identity, claimed for this process until it ends. @returns {Identity} */
function claimIdentity() {
  try {
    const override = process.env[OVERRIDE];
    if (override && !PLAIN_NAME.test(override)) {
      throw new Refused(`${OVERRIDE} must be a plain name: letters, digits, - and _, 64 at most, starting with a letter or a digit.`);
    }
    const data = dataFolder();
    fs.mkdirSync(data, { recursive: true, mode: 0o700 });
    const kept = keptId(data);
    // the folder counts too: a copied data folder has the same kept id
    const installation = crypto.createHash('sha256').update(`${kept}\n${pathKey(fs.realpathSync.native(data))}`).digest('hex').slice(0, 32);
    const id = override || kept;
    const folder = path.join(data, 'instances', id);
    privateFolder(folder);
    claim(id, installation, override
      ? `another running engine has the identity ${OVERRIDE} gives. Set another name for this one.`
      : `another running engine has the same identity (a copied data folder?). Set ${OVERRIDE} to a name of its own.`);
    return { id, folder, cause: null };
  } catch (e) {
    const { code } = /** @type {NodeJS.ErrnoException} */ (e);
    const why = e instanceof Refused ? e.message : `its private folder cannot be used${code ? ` (${code})` : ''}.`;
    return { id: null, folder: null, cause: `This engine has no identity: ${why}` };
  }
}

module.exports = { claimIdentity };

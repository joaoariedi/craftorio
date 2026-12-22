// #1001: one start of an engine installation, as the craftorio-engine bin does it but with no engine: says on stdout, one
// JSON line per process, the identity it got from engine-guard's instanceIdentity(): { role, pid, id, folder, cause }.
//   --guard     starts itself again as the guarded engine, which says its identity too
//   --agent <data folder>   with --guard: the engine then starts an installation of its own there, as a run's agent may
//   --hold      stays alive after saying it, until it is killed
//   --at <ms>   asks for the identity at that time, so several starts ask at the same moment
const { spawnSync } = require('child_process');
const { guard, instanceIdentity, isGuarded } = require('../../domains/machine/engine-guard');

const guarded = isGuarded();
const at = process.argv.indexOf('--at');
const agent = process.argv.indexOf('--agent');

async function main() {
  if (at !== -1) while (Date.now() < Number(process.argv[at + 1])) { /* the same moment for all */ }
  const { id, folder, cause } = await instanceIdentity();
  console.log(JSON.stringify({ role: guarded ? 'engine' : 'guard', pid: process.pid, id, folder, cause }));
  if (process.argv.includes('--guard') && !guarded) guard(__filename);
  else if (guarded && agent !== -1) {
    spawnSync(process.execPath, [__filename], { env: { ...process.env, CRAFTORIO_USER_DATA: process.argv[agent + 1] }, stdio: 'inherit', windowsHide: true });
  } else if (process.argv.includes('--hold')) setInterval(() => {}, 1000);
}

main().catch((e) => { console.error(e); process.exit(1); });

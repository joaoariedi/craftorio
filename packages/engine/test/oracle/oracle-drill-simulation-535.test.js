// #535: an Oracle drill (simulation-only with CRAFTORIO_ORACLE_DRILL=1) lets the Oracle's own turns call its model and
// keeps everything else simulated. Seams: engine/simulation.js and providers.runTurn's last guard; no CLI is started.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DRILL_ENV,
  ENV,
  oracleDrill,
  oracleSimulated,
  refuseReal,
  refuseRealOracle,
} = require('../../engine/simulation');
const { runTurn } = require('../../engine/providers');

// process.env with exactly these two variables for the test
function withEnv(t, simulationOnly, drill) {
  const saved = { [ENV]: process.env[ENV], [DRILL_ENV]: process.env[DRILL_ENV] };
  const set = (name, value) => { if (value === undefined) delete process.env[name]; else process.env[name] = value; };
  t.after(() => Object.entries(saved).forEach(([name, value]) => set(name, value)));
  set(ENV, simulationOnly);
  set(DRILL_ENV, drill);
}

test('#535 a drill needs both variables; only then is the Oracle not simulated under simulation-only', () => {
  const on = { [ENV]: '1', [DRILL_ENV]: '1' };
  assert.deepEqual([oracleDrill(on), oracleSimulated(on)], [true, false]);
  assert.deepEqual([oracleDrill({ [ENV]: '1' }), oracleSimulated({ [ENV]: '1' })], [false, true]);
  assert.deepEqual([oracleDrill({ [DRILL_ENV]: '1' }), oracleSimulated({ [DRILL_ENV]: '1' })], [false, false]);
});

test('#535 in a drill only the Oracle passes the guards: a real run and any other turn are refused', async (t) => {
  withEnv(t, '1', '1');
  assert.doesNotThrow(() => refuseRealOracle('the Oracle'));
  assert.throws(() => refuseReal('a real run'), /Simulation only/);
  await assert.rejects(runTurn({ provider: { type: 'claude-code' } }), /Simulation only/);
});

test('#535 outside a drill the Oracle is refused like everything else under simulation-only', async (t) => {
  withEnv(t, '1', undefined);
  assert.throws(() => refuseRealOracle('the Oracle'), /Simulation only/);
  await assert.rejects(runTurn({ provider: { type: 'claude-code' }, oracleTurn: true }), /Simulation only/);
});

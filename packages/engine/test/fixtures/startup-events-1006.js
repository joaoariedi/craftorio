// Preloaded (node --require) into a served engine by test/transport/engine-startup-events-1006.test.js, only in the
// engine itself, not in its guard:
// - EVENTS_1006_BREAK=<request>: the engine server's own require of that module throws, as a broken install would;
// - EVENTS_1006_ON_STOP=1: one failure is recorded when the guard asks the engine to stop.
const Module = require('module');

if (process.env.CRAFTORIO_ENGINE_GUARD === String(process.ppid)) {
  const broken = process.env.EVENTS_1006_BREAK;
  if (broken) {
    const load = Module._load;
    Module._load = function (request, parent, ...rest) {
      if (request === broken && /engine-server\.js$/.test(parent?.filename || '')) throw new Error('this module is broken 1006');
      return load.call(this, request, parent, ...rest);
    };
  }
  if (process.env.EVENTS_1006_ON_STOP === '1') {
    process.on('message', (m) => {
      if (m !== 'stop') return;
      require('@craftorio/shared/event-record').recordEvent({ kind: 'failure', name: 'project.clone.failed', module: 'project', cause: 'recorded at the stop' });
    });
  }
}

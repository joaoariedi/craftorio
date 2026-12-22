// @ts-check
// Service area: the owner is told, once, of each time the served engine answered nothing for 30 s or more (#975): a notice
// in the notification center and one in the Oracle's panel (written by the code, no model call). The watchdog's thread
// records the stall (packages/engine/domains/machine/engine-watchdog.js); it is said here when the engine answers again,
// or at the next start when the engine was ended meanwhile. The runs, gates and the engine itself are left alone.
// #1008: an engine ended without stopping is recorded at the next start as engine.process.interrupted (bin/engine-server.js);
// when it was held then, the record names its stall (endedStallOf) and this stall notice stays the only one.

const watchdog = require('../../domains/machine/engine-watchdog');
const { engineStallNotice, readSettings } = require('../../domains/workspace');
const TimeZone = require('../../domains/analytics/time-zone');

// "45 s", "5 min 40 s", "1 h 2 min": the same in every language
function lengthText(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const [h, m] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60)];
  return h ? `${h} h ${m} min` : `${m} min ${s % 60} s`;
}

// the kind of callback around a piece of work says nothing once the work has a name
function workText(work = []) {
  const known = work.filter((name) => !name.startsWith('callback '));
  return (known.length ? known : work).join(', ');
}

module.exports = (ctx) => {
  function reportStall(stall) {
    try {
      const { timeZone } = readSettings(ctx.ws);
      const notice = engineStallNotice({
        at: TimeZone.formatDateTime(stall.startedAt, timeZone), length: lengthText(stall.lastedMs), work: workText(stall.work), ended: !stall.endedAt,
      });
      // marked first: a notice that fails is not tried again at every start
      watchdog.markReported(ctx.ws.engineStalls, stall);
      ctx.notify(notice);
      Promise.resolve(ctx.oracleService?.().wake({ notices: [{ text: `${notice.title}. ${notice.body}` }] }))
        .catch((e) => console.error('engine stall:', e.message));
    } catch (e) { console.error('engine stall:', e.message); }
  }
  return {
    reportStall,
    reportEarlierStalls: () => { for (const stall of watchdog.unreportedStalls(ctx.ws.engineStalls)) reportStall(stall); },
  };
};

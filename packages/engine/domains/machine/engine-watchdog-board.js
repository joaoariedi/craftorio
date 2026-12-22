// @ts-check
// The board of a served engine's watchdog (#975): the places of the shared Int32Array the engine's thread writes
// (engine-watchdog.js) and the watchdog's thread reads (engine-watchdog-worker.js). `work` and `waiting` hold a count,
// then that many ids of names. `heart` guards the heartbeat file (#1008): 0 free, 1 the watchdog's thread writes it,
// 2 the engine stopped in order and the file is its (HEART).

const SLOTS = { work: 8, waiting: 32 };
const AT = { beat: 0, ready: 1, work: 2, waiting: 2 + 1 + SLOTS.work, heart: 2 + 1 + SLOTS.work + 1 + SLOTS.waiting };
const SIZE = AT.heart + 1;
const HEART = { free: 0, writing: 1, stopped: 2 };

module.exports = {
  AT,
  HEART,
  SIZE,
  SLOTS,
};

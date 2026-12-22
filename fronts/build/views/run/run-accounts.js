// @ts-check
// #926: the accounts of the Run screen (window.RunAccounts). The run's events keep each account's name of that moment
// (Accounts v2: with its id); this module keeps the workspace's account list (api.listAccounts) to show the current name
// of an id, or the recorded name marked as removed when the list no longer has it. The list is read once when a run
// with an account id is shown and again after each accounts:changed; never on a run event or a tick. A refused
// (accounts-v2-off) or failed list leaves the recorded names, unmarked: not knowing is not the same as removed.
// It also gives the words of a reason code (run.account_reason.*, run.account_wait.*; an unknown code: .other).
// Settings has its own list (settings-accounts-v2.js): it is another layer-4 module, so nothing is shared with it.
window.RunAccounts = (() => {
  /** @type {Map<string, any> | null} the listed accounts by id; null while not known */
  let accounts = null;
  let readFor = null; // the run whose showing read the list
  let current = null; // the view last shown
  let listening = false;
  let asked = 0; // the number of the last read: an older answer arriving late is dropped

  /** Whether the run recorded an account id (Accounts v2): only then are the names worth a read. */
  const hasIds = (view) => Array.from(view?.sessions?.values?.() || []).some((s) => s?.account_id);

  async function read() {
    const mine = ++asked;
    let answer = null;
    try {
      answer = await window.api.listAccounts();
    } catch {
      answer = null; // a failed read: the recorded names stay
    }
    if (mine !== asked) return;
    accounts = answer?.ok && Array.isArray(answer.accounts) ? new Map(answer.accounts.map((a) => [a.id, a])) : null;
    if (typeof scheduleRender === 'function') scheduleRender();
  }

  /** Called on each render of the Run screen: reads the list the first time a run with an account id shows. */
  function ensure(view) {
    current = view;
    if (!listening && typeof window.api?.onAccountsChanged === 'function') {
      listening = true;
      window.api.onAccountsChanged(() => {
        if (current?.run?.id && hasIds(current)) {
          readFor = current.run.id;
          read();
        } else {
          readFor = null; // the list changed unseen: the next run with an id shown reads it again
        }
      });
    }
    const id = view?.run?.id;
    if (!id || id === readFor || !hasIds(view) || typeof window.api?.listAccounts !== 'function') return;
    readFor = id;
    read();
  }

  /** The name to show for an account: { name, removed }. No id or no list: the recorded name. */
  function name(id, recorded) {
    const kept = String(recorded || '');
    if (!id || !accounts) return { name: kept, removed: false };
    const found = accounts.get(id);
    return found ? { name: String(found.name || kept), removed: false } : { name: kept, removed: true };
  }

  /** The name with its removed mark, as one text. */
  function label(id, recorded) {
    const n = name(id, recorded);
    return n.removed ? `${n.name} (${t('run.account_removed')})` : n.name;
  }

  /** A session with its account by the current name (marked when removed), for the session badges' tooltips. */
  const session = (s) => (s?.account_id ? { ...s, account: label(s.account_id, s.account) } : s);

  /** The words of a reason code: `group` account_reason (why an account was chosen) or account_wait (why a run waits). */
  const words = (group, code) => window.I18n.coded(`run.${group}`, code);

  /** When a wait for an account tries again, in the workspace's time zone (dateOf), or that it is not known. */
  function nextAttempt(iso) {
    const at = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(at) ? t('run.account_next_attempt', { time: dateOf(at) }) : t('run.account_next_attempt_unknown');
  }

  return { ensure, label, name, nextAttempt, session, words };
})();

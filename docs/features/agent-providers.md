---
order: 152.5
---

<!-- section:engine -->
### Agent providers per run, fallbacks and limits per model

**Any agent's provider and model, for one run** (#262). The Start drawer (under Advanced
parameters), the Backlog's Assign dialog and a roadmap item's Edit list each agent of the workflow
under **Agents**: its provider, model and effort, with the workflow's values as defaults. A change
applies to that run only. It is recorded in the run (`workflow.started` `agents`), and a resume
applies it again. The workflow file and the next runs keep their own values. A workflow no longer
needs its own `*_model` inputs for this. AI Development's `developer_model` is one case of it.

**Fallbacks when a provider runs out of credits** (#262). There are two places to declare an
ordered list of entries:
- a workflow, per agent or in `defaults`: `fallbacks: [claude:claude-opus-5-5, codex:gpt-6-luna]`;
- Settings › Agents & CLIs › Fallbacks, one list per provider, for the agents whose workflow
  declares none.

A turn can fail with the provider's quota, credit or usage-limit message. Claude, Codex and Grok are
recognized, e.g. "You've hit your usage limit" or "Credit balance is too low". Then the engine reruns
that turn on the next entry, in a fresh session started from the agent's handoff note, and keeps that
choice for the rest of the run. It tells you three ways:
- a "fell back" line in Activity, with the reason;
- a mark in the run's agents table;
- a notification, since the provider may be out of credits.

Each turn in Activity shows the provider and model that answered it. Other errors keep the
normal retries. With no entry left, the run fails with the provider's message. A fallback never
skips a step or a gate.

**Turn Accounts v2 on or off** (#931). Settings › Advanced › Experimental features has three switches,
all off at first: **Accounts v2**, and the two strategies it offers, **Alternating** and **Smart** (Beta,
disabled while Accounts v2 is off).

Turning Accounts v2 on brings the accounts you already had into Agents and accounts, with no restart.
Turning it off brings Agents & CLIs back; the accounts and the distribution you set stay saved for the
next time.

Accounts v2 cannot be turned off while an account is in exclusive use: end the exclusive use first. A run
already in progress keeps the value it started with.

**Add an account and sign in** (#920). With Accounts v2 on, Settings › Agents and accounts has **Add
account**: choose the provider and the connection type, give it a name, then **Add and sign in**. The
app opens the provider's own sign-in in the built-in terminal, on a folder of that account only, so
two accounts of one provider never share a session. You sign in at the provider; the app never asks
for a key and never keeps one. Close the terminal when you finish: the account becomes Connected, or
stays as Session expired with **Sign in** to try again. No work goes to it before that. Only
subscriptions can be added today; Grok has one account only, and so does Claude on macOS.

**Pause, rename or remove an account** (#921). With Accounts v2 on, each row of Settings › Agents and
accounts has **Pause** or **Resume**, and a ⋯ menu with **Rename** and **Remove**. A paused account
gets no new run; the runs already on it finish, and a quota that renews does not resume it. Resume
first checks the sign-in, the quota and the balance: when one of them holds the account back it stays
paused, and a notice says why, with **Sign in** when it is signed out. A new name changes nothing else:
the limits and the use of the day stay. Remove asks first and takes the account off the list, never its
folder or its history; it is refused while a run or an exclusive use is on the account.

**See what used up a subscription** (#922). With Accounts v2 on, the arrow button on a subscription's row in
Settings › Agents and accounts opens its details, on the week; **5 hours** switches to the shorter window.
They show the quota left and where that figure comes from (official, estimate or unknown), when the window
started and when it ends, the total tokens, and each model from most to least used. The tokens are what the
factory used, not the provider's quota, and they count from the day Accounts v2 was first turned on.

**See what an API account spent and update its balance** (#923). The same arrow button on an API account's row opens its
dollars: the balance and the minimum to keep (prepaid), each cap that is set with the amount spent, what is left and when
it starts again, then today's dollars and tokens, model by model. "Estimate" marks dollars calculated from tokens, such as
every Codex amount, and every balance. When the cost of a call is not known, the figures say "at least" for what was
spent and "at most" for what is left. They are what the factory recorded, not the provider's bill. **Update balance**, on a
prepaid account, takes the amount the provider shows; each call recorded after it lowers it. An account with no known
balance gets no new call. The caps and the minimum are read-only there.

**Choose the order and the limits new work follows** (#924). With Accounts v2 on, the **Distribution** tab of Settings ›
Agents and accounts says which account comes first, when to stop using it and when API may be used; the next run follows it.
**Priority** uses the first available account in your order: drag a row of **Limits per account**, or use its arrows. The
Accounts tab keeps its own order. **Switch accounts at** (50% to 95%, 90% at first) is the share of the 5-hour or weekly
window at which work goes to another account; a subscription can have its own. **Use the subscriptions' reserve** allows use
up to 100% once all of them reached that share. **API use** is **Subscriptions only**, **API as reserve** or
**Subscriptions and API**. An API account's button opens its limits: the minimum to keep (prepaid) or the daily, weekly and
monthly caps, at least one (postpaid). A new cap never clears what was already spent. If another window changed the
accounts meanwhile, the change is refused and the current values are shown.

**Try another strategy and see where the next run goes** (#925). Two more strategies, in Beta, are offered when their flags
are on in `settings.json`: **Alternating** (`accountsAlternating`) gives each run to the account after the last one used,
and **Smart** (`accountsSmart`) uses first the quota that would be lost soonest. The order of the accounts changes only
under Priority. With a run in the queue, a card under the strategies shows that run, its model, the account it should use
and why: under Smart, the quota left and the time until renewal of each subscription. When an account lacks that data,
Priority decides and the card names the account. The card also says when the run would wait, and when no forecast can be
made. The row of the expected account is marked **Next run** in **Limits per account**. It is a forecast: the start checks
again and may use another account.

**Limits that follow the model** (#262). Declare them once per model, in a workflow
(`models: { claude-fable-5-2: { timeout_factor: 3 } }`) or in Settings › Agents & CLIs › Limits per
model. An agent on that model gets its turn timeout multiplied by the factor. A run with an agent on
it may spend up to the model's `max_total_cost_usd` when that is above the workflow's cost limit.

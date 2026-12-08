// What an approved repair actually did to the shared Todoist list, shown in place of the proposal it
// came from: the proposal is no longer a proposal, and nothing here is retried, so there is no
// control that could re-issue a write. It states only what the result it is given says. Titles come
// from Todoist, so every one is set as text and never as markup. No state of its own.
const list = (v) => (Array.isArray(v) ? v : []);
// A dish with no readable title still has to be reported; Array#join would render it as an empty
// gap in the sentence, which reads as though nothing was named at all.
const names = (entries) => entries.map((e) => (e && typeof e.title === 'string' && e.title ? e.title : 'an unnamed dinner')).join(', ');
// Reasons that mean this app refused the entry itself, so Todoist never saw it: 'bad-entry' from
// applyRepair, 'invalid' from write.js. Telling the owner to go and check one of these in Todoist
// describes a write that was never sent.
const NEVER_SENT = new Set(['bad-entry', 'invalid']);

export function renderApplied(container, opts) {
  const { said, result, onBack } = opts && typeof opts === 'object' ? opts : {};
  const r = result && typeof result === 'object' ? result : {};
  const applied = list(r.applied);
  const failed = list(r.failed);
  const collisions = list(r.collisions);
  // Sent, never answered for. Neither "changed" nor "could not be changed" is a true thing to say
  // about one of these, so they get their own sentence and are kept out of both counts.
  const unknown = list(r.unknown);

  const el = document.createElement('div');
  el.className = 'replan replan-result';
  const heading = document.createElement('h1');
  heading.className = 'replan-said';
  heading.setAttribute('data-said', '');
  heading.textContent = said == null ? '' : String(said);
  el.append(heading);

  const say = (cls, attr, role, text) => {
    const p = document.createElement('p');
    p.className = cls;
    p.setAttribute(attr, '');
    if (role) p.setAttribute('role', role);
    p.textContent = text;
    el.append(p);
  };

  if (r.blocked || r.refused) {
    // Nothing was attempted, so the screen states only that, and names no failure of the repair.
    say('banner banner-warn', 'data-nothing-changed', 'status', r.blocked
      ? 'This app is not allowed to change your Todoist plan, so nothing was changed. Turn on “Allow this app to change my Todoist plan” in Settings, then approve this again.'
      : 'This plan cannot be applied, so nothing was changed.');
  } else {
    // "Nothing was changed in Todoist" is only sayable when nothing is in doubt. With a write we
    // did not hear back about, it may be false, and the sentence below it says which ones.
    say('replan-reason', 'data-applied-list', null, applied.length
      ? `Changed in Todoist: ${names(applied)}.`
      : (unknown.length ? 'Nothing is confirmed changed in Todoist.' : 'Nothing was changed in Todoist.'));
    if (collisions.length) {
      say('banner banner-warn', 'data-collisions', 'status',
        `Already moved in Todoist since this preview, so left alone: ${names(collisions)}.`);
    }
  }

  // Outside the branch above: an entry can be refused locally, before any request, so a run the
  // guard stopped may still have something of its own to report.
  if (failed.length) {
    // Two different failures, two different sentences. A write Todoist refused is worth checking
    // there; one this app refused never arrived, so there is nothing in Todoist to look at.
    const sent = failed.filter((f) => !(f && NEVER_SENT.has(f.reason)));
    const refusedHere = failed.filter((f) => f && NEVER_SENT.has(f.reason));
    const parts = [];
    if (sent.length) parts.push(`Could not be changed: ${names(sent)}. Nothing was tried again; check these in Todoist.`);
    if (refusedHere.length) {
      parts.push(`This app refused ${refusedHere.length === 1 ? 'a change' : 'some changes'} before sending, so nothing about ${refusedHere.length === 1 ? 'it' : 'them'} reached Todoist: ${names(refusedHere)}.`);
    }
    say('banner banner-error', 'data-failed', 'alert', parts.join(' '));
  }
  if (unknown.length) {
    // The one outcome with no verb: it was sent, and no answer came back in time. Nothing is
    // retried, and the planner is never told about a write that is not known to have landed.
    say('banner banner-warn', 'data-unknown', 'alert',
      `We did not hear back about ${unknown.length === 1 ? 'this one' : 'these'}, so ${unknown.length === 1 ? 'its date' : 'their dates'} in Todoist may or may not have changed: ${names(unknown)}. Nothing was tried again, and the planner has not been told. Check ${unknown.length === 1 ? 'it' : 'them'} in Todoist.`);
  }
  // Only when something actually landed. With no change in Todoist there is nothing for the planner
  // to be told, no second write was attempted, and no Todoist change stands.
  if (applied.length && !r.planPublished) {
    say('banner banner-warn', 'data-plan-unpublished', 'status', r.planReason === 'timeout'
      // The second write was sent too, so the same rule applies to it: we do not know.
      ? 'We did not hear back from the planner, so it may or may not know about this yet. The Todoist change stands.'
      // No endpoint carries the change to the planner. The Mac's /meal-change sync reads it back out
      // of Todoist and writes it up as a revision of the week's plan; until then the plan files do
      // not know about it, and the Friday run will stop and ask for that sync first.
      : 'The Todoist change stands. To record it in the week’s plan, run /meal-change sync on the Mac. Until then next week’s plan does not know about it.');
  }

  const back = document.createElement('button');
  back.type = 'button';
  // Styled like every other control in this app: base.css has no generic `button` rule, so without
  // a class this renders at the browser default, well under the --tap target. It is the only
  // control on the screen that reports a real write to a shared list.
  back.className = 'replan-back';
  back.setAttribute('data-back', '');
  back.textContent = 'Back to the week';
  back.addEventListener('click', () => { if (typeof onBack === 'function') onBack(); });
  el.append(back);
  container.replaceChildren(el);
}

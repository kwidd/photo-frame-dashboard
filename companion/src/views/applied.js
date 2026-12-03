// What an approved repair actually did to the shared Todoist list, shown in place of the proposal it
// came from: the proposal is no longer a proposal, and nothing here is retried, so there is no
// control that could re-issue a write. It states only what the result it is given says. Titles come
// from Todoist, so every one is set as text and never as markup. No state of its own.
const list = (v) => (Array.isArray(v) ? v : []);
// A dish with no readable title still has to be reported; Array#join would render it as an empty
// gap in the sentence, which reads as though nothing was named at all.
const names = (entries) => entries.map((e) => (e && typeof e.title === 'string' && e.title ? e.title : 'an unnamed dinner')).join(', ');

export function renderApplied(container, opts) {
  const { said, result, onBack } = opts && typeof opts === 'object' ? opts : {};
  const r = result && typeof result === 'object' ? result : {};
  const applied = list(r.applied);
  const failed = list(r.failed);
  const collisions = list(r.collisions);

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
    say('replan-reason', 'data-applied-list', null, applied.length
      ? `Changed in Todoist: ${names(applied)}.`
      : 'Nothing was changed in Todoist.');
    if (collisions.length) {
      say('banner banner-warn', 'data-collisions', 'status',
        `Already moved in Todoist since this preview, so left alone: ${names(collisions)}.`);
    }
  }

  // Outside the branch above: an entry can be refused locally, before any request, so a run the
  // guard stopped may still have something of its own to report.
  if (failed.length) {
    say('banner banner-error', 'data-failed', 'alert',
      `Could not be changed: ${names(failed)}. Nothing was tried again; check these in Todoist.`);
  }
  // Only when something actually landed. With no change in Todoist there is nothing for the planner
  // to be told, no second write was attempted, and no Todoist change stands.
  if (applied.length && !r.planPublished) {
    say('banner banner-warn', 'data-plan-unpublished', 'status',
      'The planner has not been updated, so next week’s plan does not know about this yet. The Todoist change stands.');
  }

  const back = document.createElement('button');
  back.type = 'button';
  back.setAttribute('data-back', '');
  back.textContent = 'Back to the week';
  back.addEventListener('click', () => { if (typeof onBack === 'function') onBack(); });
  el.append(back);
  container.replaceChildren(el);
}

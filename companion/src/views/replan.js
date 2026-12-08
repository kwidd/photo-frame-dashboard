// Replan preview: the screen a person reads before any date in the shared project is changed. It
// states only what the repair it was given says, shows every change as before and after, and offers
// discard even when the repair cannot be approved. `result` is accepted and ignored: the outcome of
// an applied repair is rendered elsewhere. All Todoist-sourced text (titles, item names, reasons) is escaped.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DAY = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const list = (v) => (Array.isArray(v) ? v : []);
const when = (d) => (d instanceof Date && !Number.isNaN(d.getTime()) ? DAY.format(d) : 'an unknown day');

const BUCKETS = [
  ['now', 'stillNeeded', 'Still to buy', 'These are still cooked this week.'],
  ['stranded', 'strandedBought', 'Already bought, no longer needed this week', 'Their dinner loses its night.'],
  ['later', 'movedLater', 'Can wait for a later week', 'Not bought yet, and their dinner loses its night.'],
];

function bucket([id, field, heading, note], delta) {
  const items = list(delta && delta[field]).filter((i) => i && typeof i === 'object');
  const rows = items.length
    ? `<ul class="replan-items">${items.map((i) => `<li>${esc(i.name)}${i.mealTitle ? ` <span class="replan-for">for ${esc(i.mealTitle)}</span>` : ''}</li>`).join('')}</ul>`
    : '<p class="replan-none">None.</p>';
  return `<section class="replan-bucket" data-bucket="${id}"><h3>${heading}</h3>${items.length ? `<p class="replan-note">${note}</p>` : ''}${rows}</section>`;
}

export function renderReplan(container, opts) {
  const { repair, delta, said, onApprove, onDiscard, applying = false, unresolved } = opts && typeof opts === 'object' ? opts : {};
  const r = repair && typeof repair === 'object' ? repair : {};
  const ok = r.ok === true;
  const moves = list(r.moves).filter((m) => m && typeof m === 'object');
  const holds = list(r.holds).filter((h) => h && typeof h === 'object');
  const checks = list(r.checks).filter((c) => c && typeof c === 'object');
  const problems = list(r.problems);
  const warnings = list(r.warnings).filter((w) => typeof w === 'string' && w);
  const out = r.out && typeof r.out === 'object' ? r.out : null;

  // Each sentence is only said when it is true of this repair. A repair that cannot be applied changes
  // nothing, so it states no outcome; the shift sentence needs an emptied night AND something on the
  // move (a source week with two dinners on one night leaves `out` null).
  let reason;
  if (!ok) reason = 'This plan cannot be applied, so nothing will change.';
  else if (out && moves.length) reason = 'That night\u2019s dinner did not happen, so every dinner from that night on moves to the next cooking night, in the same order.';
  else if (out) reason = 'That night\u2019s dinner did not happen, so it is taken off that night.';
  else reason = 'Only the changes below are proposed.';

  const changes = moves.map((m) => `<li class="replan-change" data-change><span class="replan-title">${esc(m.title)}</span><span class="replan-dates"><span class="replan-from">${esc(when(m.from))}</span> <span aria-hidden="true">→</span><span class="visually-hidden"> moves to </span> <span class="replan-to">${esc(when(m.to))}</span></span></li>`).join('');
  const held = holds.map((h) => `<li class="replan-change replan-hold" data-hold><span class="replan-title">${esc(h.title)}</span><span class="replan-dates">${esc(when(h.from))}: loses its night</span>${h.reason ? `<span class="replan-why">${esc(h.reason)}</span>` : ''}</li>`).join('');
  const emptied = out
    ? `<p class="replan-out" data-out>${esc(when(out.date))} will have no dinner${out.wasTitle ? ` (${esc(out.wasTitle)} is no longer on it)` : ''}. Nothing is added in its place.</p>`
    : '';

  // Two sections, because "Checked by the app" is a claim about where a check came from and not
  // every check has. `verified` is stamped by the caller from which function produced the repair --
  // the in-process engine re-derives each guarantee from the computed result, a repair arriving
  // through the proposeRepair seam does not -- and is never read off the repair's own data, so a
  // repair cannot assert its own verification. The spec: the preview "states plainly which rules
  // were machine-verified and which are the model's judgment; it must not imply the latter were
  // checked."
  // A tick is this app saying so. An unverified check that claims to have passed gets a neutral
  // mark instead, because the heading above it would otherwise be arguing with the glyph beside it.
  // A claimed FAILURE keeps its cross: repeating that is not an overclaim.
  const rows = (items, own) => `<ul>${items.map((c) => `<li data-passed="${c.passed === true}"><span aria-hidden="true">${c.passed === true ? (own ? '✓' : '–') : '✗'}</span> ${esc(c.label)}${c.passed === true ? '' : ' <strong>(failed)</strong>'}</li>`).join('')}</ul>`;
  const verified = checks.filter((c) => c.verified === true);
  const claimed = checks.filter((c) => c.verified !== true);
  const checksPanel = (verified.length
    ? `<section class="replan-checks" data-checks><h2>Checked by the app</h2>${rows(verified, true)}</section>`
    : '')
    + (claimed.length
      ? `<section class="replan-checks replan-checks-claimed" data-checks-unverified><h2>Not checked by the app</h2><p class="replan-note">These came with the plan. The app did not work them out itself, so it cannot say they hold.</p>${rows(claimed, false)}</section>`
      : '');
  const problemBox = problems.length
    ? `<div class="banner banner-error replan-problems" data-problems role="alert"><p>This cannot be applied.</p><ul>${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>`
    : (ok ? '' : '<div class="banner banner-error replan-problems" data-problems role="alert"><p>This cannot be applied.</p></div>');

  // Chain lines the app could not place. One of these contributes no edge at all, so the repair
  // never follows it, nothing is slid for it, and "Every chain still has its source cooked first"
  // ticks because it has no edge to look at. Saying nothing here would let the preview imply it
  // understood a chain it did not -- the spec's named anti-goal, "leaving a recipe pointing at food
  // that was never cooked". Shown whether or not the repair can be applied: it is a fact about the
  // week's recipes, not about this proposal.
  const unfollowed = list(unresolved).filter((u) => u && typeof u === 'object');
  const unresolvedPanel = unfollowed.length
    ? `<section class="banner banner-warn replan-unresolved" data-unresolved role="status"><h2>Chain lines the app could not follow</h2><p>Dinners keep their order, so a dish that depends on one of these still comes after it, but the app could not check how many days its leftovers wait. Check these nights by hand.</p><ul>${unfollowed.map((u) => `<li>${esc(u.title)} says it ${u.kind === 'remix' ? 'uses leftovers from an earlier night' : 'cooks double'}${u.line ? ` (\u201c${esc(u.line)}\u201d)` : ''}, but the app could not tell which night that means, so it was not followed.</li>`).join('')}</ul></section>`
    : '';

  const approve = ok
    ? `<button type="button" class="replan-approve" data-approve${applying ? ' disabled' : ''}>${applying ? 'Applying…' : 'Apply these changes'}</button>`
    : '';

  // A repair that cannot be applied changes nothing, so it states no outcome at all: no changes, holds,
  // emptied night or groceries. Only the reason, the problems, the checks and discard remain.
  // Reminders, not checks: the app cannot know when the meat was bought, so it only says what to look
  // at. Part of the outcome, so a repair that cannot be applied says nothing about the fridge.
  const reminders = warnings.length
    ? `<section class="banner banner-warn replan-warnings" data-warnings role="status"><h2>Check the fridge</h2><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></section>`
    : '';
  const outcome = ok
    ? `<section class="replan-changes"><h2>Proposed changes</h2><ul class="replan-list">${changes}${held}</ul>${emptied}${!changes && !held && !out ? '<p class="replan-none">No dates would change.</p>' : ''}</section>${reminders}<section class="replan-groceries"><h2>Groceries</h2>${BUCKETS.map((b) => bucket(b, delta)).join('')}</section>`
    : '';

  // Discard mirrors approve exactly: both are dead while a run is in flight. "Discard, change
  // nothing" is a promise, and once the writes are issued it is one this screen cannot keep -- a tap
  // mid-run would leave the owner told nothing changed while the shared list is edited anyway. The
  // run reports itself when it finishes, so the only thing lost here is a false claim.
  container.innerHTML = `<div class="replan"><h1 class="replan-said" data-said>${esc(said)}</h1><p class="replan-reason" data-reason>${reason}</p>${problemBox}${outcome}${checksPanel}${unresolvedPanel}<div class="replan-actions">${approve}<button type="button" class="replan-discard" data-discard${applying ? ' disabled' : ''}>Discard, change nothing</button></div></div>`;

  const approveEl = container.querySelector('[data-approve]');
  if (approveEl) approveEl.addEventListener('click', () => { if (!applying && typeof onApprove === 'function') onApprove(); });
  container.querySelector('[data-discard]').addEventListener('click', () => { if (!applying && typeof onDiscard === 'function') onDiscard(); });
}

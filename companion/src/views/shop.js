// Shop view: the grocery list split into "buy now" and "buy closer to the day". Rows tick off instantly
// from a local queue (never the network). All Todoist-sourced text (item names, labels, categories) is escaped.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FILTERS = [['all', 'All'], ['costco', 'Costco'], ['market', 'Market']];

// How long the oldest unsynced tick has been waiting. The clock can run backwards (DST, a manual change,
// NTP) and a stored timestamp can be corrupt, so a negative, NaN or non-number age is clamped here, where the
// string is built: it is never shown as such. Returns '' when there is nothing sensible to say.
function ageText(queue, now) {
  let ms;
  try { ms = queue.ageMs(now); } catch { return ''; }
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
  const min = Math.floor(Math.max(0, ms) / 60000);
  if (min < 1) return ' Oldest: just now.';
  if (min < 60) return ` Oldest: ${min} min ago.`;
  const h = Math.floor(min / 60);
  return h < 48 ? ` Oldest: ${h} h ago.` : ` Oldest: ${Math.floor(h / 24)} days ago.`;
}

function pendingCount(queue) {
  try { const l = queue.list(); return Array.isArray(l) ? l.length : 0; } catch { return 0; }
}

// onToggle(id) must record the tick and return true if it was persisted, false if storage refused.
// `state` is view state the caller keeps for the life of the screen: it holds the last refused write so the
// notice survives redraws (a filter change, another tick) until a write succeeds. `mealsMissing` says the week
// failed to load, so day tags are unavailable. `groceryMissing` says the Grocery List project was not found,
// which is not the same as an empty list.
export function renderShop(container, { list, queue, store = 'all', stale = false, fromCache = false, mealsMissing = false, groceryMissing = false, state = {}, onToggle, onStoreChange } = {}) {
  draw(container, { list, queue, store, stale, fromCache, mealsMissing, groceryMissing, state, onToggle, onStoreChange });
}

function draw(container, opts) {
  const { list, queue, store, state, onToggle, onStoreChange } = opts;
  const now = Date.now(); // read at every draw: the age of the oldest unsynced tick must not freeze at first paint
  const notice = state.refusal || '';
  const buyNow = Array.isArray(list && list.buyNow) ? list.buyNow : [];
  const buyLater = Array.isArray(list && list.buyLater) ? list.buyLater : [];
  const ticked = (id) => { try { return queue.has(id) === true; } catch { return false; } };

  // Fresh items carry "Day · Meal"; pantry and household items have no label and show none.
  const row = (item) => {
    const badge = store === 'all' && item.store === 'costco' ? '<span class="shop-store" data-store>Costco</span>' : '';
    const label = item.label ? `<span class="shop-label" data-label>${esc(item.label)}</span>` : '';
    return `<li><button type="button" class="shop-row" data-item="${esc(item.id)}" aria-pressed="${ticked(item.id)}"><span class="tick" aria-hidden="true"></span><span class="shop-text"><span class="shop-name">${esc(item.name)}</span>${label}</span>${badge}</button></li>`;
  };
  const cats = buyNow.map((c) => `<section class="shop-cat" data-category="${esc(c.category)}"><h2>${esc(c.category)}</h2><ul class="shop-list">${(c.items || []).map(row).join('')}</ul></section>`).join('');
  const later = buyLater.length
    ? `<section class="shop-later" data-later><h2>Buy closer to the day</h2><p class="shop-later-note">Fresh items for later in the week. Pick them up nearer the day.</p><ul class="shop-list">${buyLater.map(row).join('')}</ul></section>`
    : '';
  const empty = !opts.groceryMissing && !buyNow.length && !buyLater.length ? '<p class="empty" data-empty>Nothing left to buy.</p>' : '';
  const filters = FILTERS.map(([id, name]) => `<button type="button" class="shop-filter" data-filter="${id}" aria-pressed="${store === id}">${name}</button>`).join('');

  const n = pendingCount(queue);
  const unsynced = n > 0
    ? `<p class="banner banner-warn shop-unsynced" data-unsynced role="status">${n} ${n === 1 ? 'check is' : 'checks are'} not synced to Todoist. They live only on this phone.${ageText(queue, now)}</p>`
    : '';

  // `stale` is a failure we recovered from; `fromCache` on its own is the first paint of a request
  // that has not failed. Saying "could not reach Todoist" for the latter cried wolf on every visit.
  const age = opts.stale
    ? '<p class="banner banner-warn" data-stale role="status">Showing the saved list. Could not reach Todoist.</p>'
    : opts.fromCache
      ? '<p class="banner banner-info" data-refreshing role="status">Saved list \u00b7 refreshing\u2026</p>'
      : '';

  container.innerHTML = `<div class="shop"><div class="shop-filters" role="group" aria-label="Store">${filters}</div>${age}${
    opts.mealsMissing ? '<p class="banner banner-warn" data-no-tags role="status">This week\u2019s meals could not be loaded, so day tags are unavailable. Fresh items are listed under buy now.</p>' : ''}${
    unsynced}${opts.groceryMissing ? '<p class="banner banner-error" data-no-grocery role="alert">The Grocery List project could not be found in Todoist, so the list cannot be shown. This does not mean there is nothing to buy.</p>' : ''}${notice ? `<p class="banner banner-error" role="alert">${notice}</p>` : ''}${empty}${cats}${later}</div>`;

  container.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
    if (typeof onStoreChange === 'function') onStoreChange(b.dataset.filter);
  }));
  container.querySelectorAll('[data-item]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.item;
    const wasTicked = ticked(id);
    const name = esc(b.querySelector('.shop-name').textContent);
    // Only an explicit success counts as saved. A refused write is said out loud, never drawn as done.
    const ok = typeof onToggle === 'function' ? onToggle(id) : false;
    if (ok !== true) {
      state.refusal = wasTicked
        ? `Could not un-tick ${name}: this phone refused to save the change (private window or blocked site data). It still shows as ticked, so check whether you still need it.`
        : `Could not save the tick for ${name}: this phone refused to store it (private window or blocked site data). It is not ticked and will not be remembered.`;
    } else {
      state.refusal = '';
    }
    draw(container, opts);
    const again = [...container.querySelectorAll('[data-item]')].find((x) => x.dataset.item === id);
    if (again) again.focus();
  }));
}

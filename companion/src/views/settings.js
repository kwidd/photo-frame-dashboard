// The one switch that lets this app change anything in Todoist. It is off until someone turns it
// on, and it is the only screen in the app that can turn it on.
//
// No state of its own: it is given the stored value and reports a change, and the shell is what
// writes it. So the checkbox on screen is always the stored setting -- never a local copy that could
// drift from what the writer will actually be given. `saveFailed` exists because browser storage can
// refuse a write (a private window, blocked site data); a checkbox that sprang back with no
// explanation would read as a broken control rather than as an unsaved setting.
export function renderSettings(container, opts) {
  const { allowWrites = false, saveFailed = false, onAllowWrites } = opts && typeof opts === 'object' ? opts : {};

  const el = document.createElement('div');
  el.className = 'settings';
  const heading = document.createElement('h1');
  heading.textContent = 'Settings';
  el.append(heading);

  if (saveFailed) {
    const p = document.createElement('p');
    p.className = 'banner banner-error';
    p.setAttribute('role', 'alert');
    p.setAttribute('data-save-failed', '');
    p.textContent = 'That setting could not be saved: browser storage is unavailable (a private window or blocked site data). This app still cannot change your Todoist plan.';
    el.append(p);
  }

  const row = document.createElement('label');
  row.className = 'settings-toggle';
  row.setAttribute('for', 'allow-writes');
  row.textContent = 'Allow this app to change my Todoist plan';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = 'allow-writes';
  input.setAttribute('data-allow-writes', '');
  // Only an exact `true` is on. Anything else in storage -- a string, a number, a half-written
  // object -- is not permission to write, so it reads as off.
  input.checked = allowWrites === true;
  input.addEventListener('change', () => {
    if (typeof onAllowWrites === 'function') onAllowWrites(input.checked === true);
  });
  row.insertBefore(input, row.firstChild);
  el.append(row);

  const note = document.createElement('p');
  note.className = 'settings-note';
  note.textContent = 'Off by default. Every change is shown for approval first.';
  el.append(note);

  container.replaceChildren(el);
}

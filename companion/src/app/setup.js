// The only place a token is entered. The value goes straight to onSubmit and is never logged.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// `onRetry`, when given, offers a retry with the token already on the device. A 401 can be
// transient (a rate limit, a flaky proxy), and without this the only way out is retyping a token
// the field will not show you and you may never have kept.
export function renderSetup(container, { message = '', onSubmit, onRetry } = {}) {
  const retry = typeof onRetry === 'function'
    ? '<button type="button" class="setup-retry" data-retry>Try again with the saved token</button>'
    : '';
  container.innerHTML = `<form class="setup" autocomplete="off">
    <h1>Connect Todoist</h1>
    ${message ? `<p class="banner banner-error" role="alert">${esc(message)}</p>` : ''}
    ${retry}
    <p>Paste your Todoist API token. It stays on this device.</p>
    <label for="token">API token</label>
    <input id="token" name="token" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" required>
    <button type="submit">Connect</button>
  </form>`;
  container.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const value = container.querySelector('input').value.trim();
    if (value && onSubmit) onSubmit(value);
  });
  const again = container.querySelector('[data-retry]');
  // The stored token, never the field: the field may hold a half-typed paste.
  if (again) again.addEventListener('click', () => onRetry());
}

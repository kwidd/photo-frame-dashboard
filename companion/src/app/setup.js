// The only place a token is entered. The value goes straight to onSubmit and is never logged.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function renderSetup(container, { message = '', onSubmit } = {}) {
  container.innerHTML = `<form class="setup" autocomplete="off">
    <h1>Connect Todoist</h1>
    ${message ? `<p class="banner banner-error" role="alert">${esc(message)}</p>` : ''}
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
}

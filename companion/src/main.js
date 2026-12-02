import './css/fonts.css';
import './css/tokens.css';
import './css/base.css';
import './css/week.css';
import './css/meal.css';
import './css/install.css';
import { mountShell } from './app/shell.js';
import { mountInstallPrompt } from './app/install.js';

const shell = mountShell(document.getElementById('app'), {});
const go = () => shell.go(location.hash);
window.addEventListener('hashchange', go);
// Sync on foreground and explicit action only, never in the background.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') go(); });
go();

mountInstallPrompt(document.body);
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  // Root scope so the worker covers the whole shell. Registration failure is not fatal.
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

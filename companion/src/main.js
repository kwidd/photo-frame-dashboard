import './css/tokens.css';
import './css/base.css';
import './css/week.css';
import './css/meal.css';
import { mountShell } from './app/shell.js';

const shell = mountShell(document.getElementById('app'), {});
const go = () => shell.go(location.hash);
window.addEventListener('hashchange', go);
// Sync on foreground and explicit action only, never in the background.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') go(); });
go();

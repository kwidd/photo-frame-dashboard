// One-time Add-to-Home-Screen instruction. iOS Safari fires no beforeinstallprompt, so this is
// static text, shown only in iOS Safari outside standalone mode, and dismissal is remembered.
import * as cache from '../store/cache.js';

const DISMISS_KEY = 'companion:install-dismissed';

export function currentEnv() {
  return {
    userAgent: navigator.userAgent,
    standalone: navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true,
  };
}

function isIosSafari(ua) {
  return /iPhone|iPad|iPod/.test(ua) && /Safari\//.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);
}

export function shouldShowInstallPrompt(env = currentEnv()) {
  if (env.standalone) return false;
  if (!isIosSafari(env.userAgent)) return false;
  return cache.read(DISMISS_KEY) === null;
}

export function mountInstallPrompt(host, env = currentEnv()) {
  if (!shouldShowInstallPrompt(env)) return false;
  const box = document.createElement('div');
  box.className = 'install-prompt';
  box.setAttribute('role', 'note');
  const text = document.createElement('p');
  text.textContent = 'Install this app: tap the Share button, then Add to Home Screen.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Got it';
  btn.addEventListener('click', () => {
    cache.write(DISMISS_KEY, true);
    box.remove();
  });
  box.append(text, btn);
  host.prepend(box);
  return true;
}

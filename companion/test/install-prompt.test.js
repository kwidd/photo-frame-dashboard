import { test, expect, beforeEach } from 'vitest';
import { shouldShowInstallPrompt, mountInstallPrompt } from '../src/app/install.js';

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const IOS_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/123.0 Mobile Safari/537.36';

beforeEach(() => { localStorage.clear(); document.body.innerHTML = '<div id="host"></div>'; });

test('shows on iOS Safari when not standalone and not dismissed', () => {
  expect(shouldShowInstallPrompt({ userAgent: IOS, standalone: false })).toBe(true);
});
test('does not show when already standalone', () => {
  expect(shouldShowInstallPrompt({ userAgent: IOS, standalone: true })).toBe(false);
});
test('does not show on non-Safari iOS browsers or non-iOS', () => {
  expect(shouldShowInstallPrompt({ userAgent: IOS_CHROME, standalone: false })).toBe(false);
  expect(shouldShowInstallPrompt({ userAgent: ANDROID, standalone: false })).toBe(false);
});
test('dismissing hides it and is remembered', () => {
  const host = document.getElementById('host');
  const env = { userAgent: IOS, standalone: false };
  expect(mountInstallPrompt(host, env)).toBe(true);
  host.querySelector('button').click();
  expect(host.querySelector('.install-prompt')).toBeNull();
  expect(shouldShowInstallPrompt(env)).toBe(false);
  expect(mountInstallPrompt(host, env)).toBe(false);
});

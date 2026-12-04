import { defineConfig } from 'vite';
import { createHash } from 'node:crypto';

// Emits src/sw.js as /sw.js (unhashed, root scope) and fills in its build id and precache list,
// so each deploy gets a new cache name and the whole shell is cached on first install.
function serviceWorker() {
  return {
    name: 'companion-sw',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_, bundle) {
        const sw = Object.values(bundle).find((f) => f.type === 'chunk' && f.fileName === 'sw.js');
        if (!sw) return;
        const others = Object.values(bundle).filter((f) => f !== sw);
        const files = others.map((f) => f.fileName).sort();
        const hash = createHash('sha1');
        for (const f of others.sort((a, b) => a.fileName.localeCompare(b.fileName))) {
          hash.update(f.fileName);
          if (f.type === 'asset' && f.fileName.endsWith('.html')) hash.update(String(f.source));
        }
        const critical = ['/', ...files.filter((n) => !n.endsWith('.html')).map((n) => '/' + n)];
        const optional = ['/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'];
        sw.code = sw.code
          .replace(/__BUILD_ID__/g, hash.digest('hex').slice(0, 12))
          .replace(/(["'`])__PRECACHE__\1/, JSON.stringify({ critical: [...new Set(critical)], optional }));
      },
    },
  };
}

export default defineConfig({
  plugins: [serviceWorker()],
  build: {
    // iOS Safari is this app's floor (the dashboard targets chrome106).
    target: 'safari15',
    rollupOptions: {
      input: { main: 'index.html', sw: 'src/sw.js' },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  test: {
    environment: 'jsdom',
  },
});

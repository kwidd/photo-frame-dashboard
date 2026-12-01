import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    // iOS Safari is this app's floor (the dashboard targets chrome106).
    target: 'safari15',
  },
  test: {
    environment: 'jsdom',
  },
});

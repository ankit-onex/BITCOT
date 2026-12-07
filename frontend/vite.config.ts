import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: {
    sourcemap: false,
    // Content-hashed file names => assets cached for 1 year at CloudFront;
    // only index.html is served with no-cache (see .github/workflows/_deploy.yml).
    assetsDir: 'assets',
  },
  server: {
    // Local dev: emulate the Lambda gateway by injecting the internal API key.
    proxy: {
      '/graphql': {
        target: 'http://localhost:4000',
        headers: { 'x-internal-api-key': 'local-dev-key' },
      },
    },
  },
  test: { environment: 'jsdom' },
});

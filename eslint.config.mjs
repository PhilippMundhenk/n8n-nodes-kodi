import { config } from '@n8n/node-cli/eslint';

// The n8n rules (no timers, no dependencies, …) apply to what is published: nodes and credentials.
// Tests and the Kodi simulator run outside n8n.
export default [{ ignores: ['test/**', '.n8n-e2e/**', 'vitest.config.mts'] }, ...config];

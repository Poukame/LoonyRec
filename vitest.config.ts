import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // Les tests existants vérifient les messages en français (voir tests/setup-locale.ts).
    setupFiles: ['tests/setup-locale.ts'],
  },
});

import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@focusreels/core': path.resolve(__dirname, 'packages/core/src/index.ts'),
      '@focusreels/ui': path.resolve(__dirname, 'packages/ui/src/index.ts')
    }
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    include: [
      'packages/*/tests/**/*.test.{ts,tsx}',
      'apps/*/tests/**/*.test.{ts,tsx}'
    ]
  }
});

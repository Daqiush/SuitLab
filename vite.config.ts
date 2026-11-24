import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true
  },
  worker: {
    format: 'es'
  },
  test: {
    // Project worktrees live inside the repo; running their test copies twice
    // would double every suite (and hide which tree actually failed).
    exclude: ['**/node_modules/**', '**/dist/**', '.worktrees/**']
  }
});

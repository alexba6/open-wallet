import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // The API's JSON logs would drown the test output.
    env: { LOG_LEVEL: 'silent' },
    include: ['src/**/*.spec.ts', 'test/**/*.spec.ts'],
    // Integration tests share one database: running them in parallel across processes
    // would have them step on each other.
    fileParallelism: false,
  },
  // esbuild, which Vitest uses by default, ignores `emitDecoratorMetadata` — without
  // this transformer, Nest's dependency injection is empty.
  plugins: [swc.vite({ module: { type: 'es6' } })],
});

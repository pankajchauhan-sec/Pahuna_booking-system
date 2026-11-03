import { defineConfig } from 'vitest/config';

// Each test file starts its own PostgreSQL; give it time on a cold laptop.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 180_000, fileParallelism: false } });

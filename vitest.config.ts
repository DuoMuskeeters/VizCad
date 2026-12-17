import { defineConfig } from 'vitest/config'

// Unit tests run in Node with in-memory Effect layers; they never touch D1/R2. legacy/ is not tested.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    // Component tests (*.test.tsx) opt into jsdom with a `// @vitest-environment jsdom` docblock.
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    environment: 'node',
    // Unexpected console.error / Effect ERROR logs fail the test (src/test/logs.ts).
    setupFiles: ['src/test/setup.ts'],
  },
})

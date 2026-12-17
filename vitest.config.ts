import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts', 'packages/*/**/*.spec.ts'],
    exclude: ['dist/**', 'node_modules/**'],
  },
})

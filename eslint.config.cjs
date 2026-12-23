const { defineConfig } = require('eslint/config')
const expo = require('eslint-config-expo/flat')

// Keep routing, rendering and transport separate as new screens are added.
module.exports = defineConfig([
  expo,
  {
    files: ['src/app/**/*.{ts,tsx}', 'src/shared/ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: ['@/api', '@/api/*', '**/api/*'] }],
    },
  },
  {
    files: ['src/api/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: ['@/features/*', '@/shared/*', '@/app/*', 'expo-router', 'react'] },
      ],
    },
  },
  {
    files: ['src/features/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: ['@/api/http', '@/api/paths', '@/api/client', '@/app/*'] },
      ],
    },
  },
])

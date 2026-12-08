import js from '@eslint/js';
import globals from 'globals';
import security from 'eslint-plugin-security';

export default [
  { ignores: ['**/node_modules/**', 'docs/**', '**/coverage/**', 'prototype-src/**'] },
  js.configs.recommended,
  security.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'always'],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      // Object-key lookups on validated enums are intentional and common here.
      'security/detect-object-injection': 'off',
    },
  },
  {
    files: ['**/*.test.js', '**/__tests__/**/*.js', '**/test/**/*.js'],
    languageOptions: { globals: { ...globals.node, ...globals.vitest } },
  },
  { files: ['server/scripts/**/*.js'], rules: { 'no-console': 'off' } },
];

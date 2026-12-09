import js from '@eslint/js';
import globals from 'globals';
import security from 'eslint-plugin-security';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    ignores: [
      '**/node_modules/**',
      'docs/**',
      '**/coverage/**',
      'prototype-src/**',
      'mobile/**',
      'web/dist/**',
      'web/test-results/**',
      'web/playwright-report/**',
    ],
  },
  js.configs.recommended,
  security.configs.recommended,
  {
    files: ['**/*.{js,mjs}'],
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
  {
    files: ['server/scripts/**/*.js', 'scripts/**/*.mjs', 'web/scripts/**/*.mjs'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['web/**/*.{js,jsx}'],
    plugins: { react, 'react-hooks': reactHooks },
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser },
    },
    settings: { react: { version: '18.3' } },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs['jsx-runtime'].rules,
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react/prop-types': 'off',
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'always'],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      'security/detect-object-injection': 'off',
    },
  },
  {
    files: [
      'web/vite.config.js',
      'web/playwright.config.js',
      'web/security-headers.js',
      'web/e2e/**/*.js',
      'web/scripts/**/*.mjs',
    ],
    languageOptions: { globals: { ...globals.node } },
    // Test harness: reads captured mail from the temp directory it created itself.
    rules: { 'security/detect-non-literal-fs-filename': 'off' },
  },
  {
    files: ['web/src/**/*.test.{js,jsx}', 'web/src/test/**/*.js'],
    languageOptions: { globals: { ...globals.browser, ...globals.vitest } },
  },
];

// Flat ESLint config for Next.js 15 apps: base TypeScript rules + core-web-vitals + react-hooks.
import { FlatCompat } from '@eslint/eslintrc';
import globals from 'globals';
import { baseConfig } from './index.mjs';

/** @param {string} baseDirectory directory of the Next app (used by FlatCompat to resolve plugins) */
export function nextConfig(baseDirectory) {
  const compat = new FlatCompat({ baseDirectory });
  return [
    ...baseConfig,
    ...compat.extends('next/core-web-vitals', 'next/typescript'),
    {
      languageOptions: { globals: { ...globals.browser, ...globals.node } },
      rules: {
        '@typescript-eslint/no-explicit-any': 'error',
        '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      },
    },
    {
      files: ['**/*.{js,cjs,mjs}'],
      rules: { '@typescript-eslint/no-require-imports': 'off' },
    },
  ];
}

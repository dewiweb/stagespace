import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': [
        'warn',
        { allowConstantExport: true },
      ],
      // Le préfixe `_` marque un paramètre/variable intentionnellement inutilisé
      // (signature imposée par une interface, mock de test, etc.)
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
        },
      ],
      // Ratchet post-migration (C2) : la production est à zéro `any` explicite
      // — la règle est bloquante pour le garder ainsi. Les fixtures de test
      // gardent le warn (override ci-dessous) : un mock partiel y est souvent
      // légitime.
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // Fixtures de test — `as any` y est le prix honnête des mocks partiels
    // (un tiers du type suffit à tester le comportement visé).
    files: ['**/__tests__/**', '**/*.test.ts', '**/*.test.tsx', '**/test/**'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
)

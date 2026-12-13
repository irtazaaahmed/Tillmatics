import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypeScript from 'eslint-config-next/typescript';

// React Compiler is NOT enabled for this app (no `reactCompiler` in
// next.config). Its optimization advisories flag valid, working legacy patterns
// as errors even though no compilation runs, so keep them visible as warnings
// rather than forcing risky rewrites of the till. Genuine correctness rules
// (rules-of-hooks, no-explicit-any, etc.) stay as errors.
const compilerAdvisories = {
  'react-hooks/purity': 'warn',
  'react-hooks/immutability': 'warn',
  'react-hooks/refs': 'warn',
  'react-hooks/set-state-in-effect': 'warn',
  'react-hooks/preserve-manual-memoization': 'warn',
  'react-hooks/static-components': 'warn',
};

// Merge the overrides into the same config object that registers the
// react-hooks plugin (flat config scopes plugins per object).
const vitals = nextVitals.map((cfg) =>
  cfg.plugins && cfg.plugins['react-hooks']
    ? { ...cfg, rules: { ...cfg.rules, ...compilerAdvisories } }
    : cfg,
);

export default [
  ...vitals,
  ...nextTypeScript,
  {
    files: ['electron/**/*.cjs'],
    // Electron's main process and sandbox preload use native CommonJS.
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    ignores: [
      '.next/**',
      '.qoder-backups/**',
      'out/**',
      'node_modules/**',
      'next-env.d.ts',
    ],
  },
];

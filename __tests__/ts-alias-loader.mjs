// Lets a plain `node` run load the app's modules, which all import each other
// through the "@/..." alias that only the bundler knows. Node has no
// tsconfig-paths, so this is the smallest thing that works.
//
// Used by __tests__/payroll-run.check.mjs via module.register().

import { fileURLToPath } from 'node:url';

// `../` keeps the trailing slash a directory URL needs to be concatenated with.
const root = new URL('../', import.meta.url).href;

export function resolve(specifier, context, next) {
  if (specifier.startsWith('@/')) {
    let target = root + specifier.slice(2);
    // Extensionless specifiers are how the app writes them; node needs the file.
    if (!/\.(?:ts|tsx|js|mjs|json)$/.test(target)) target += '.ts';
    return next(context.conditions?.includes('require') ? fileURLToPath(target) : target, context);
  }
  return next(specifier, context);
}

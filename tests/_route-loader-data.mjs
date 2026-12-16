// Resolves what the route modules import so a route handler can be called in plain Node:
//   '@/'          -> the repository root (the Next tsconfig path alias), with the .ts /
//                    .tsx extension Next's bundler adds and Node does not
//   'next/server' -> 'next/server.js' (Node needs the extension, Next's bundler does not)
//   'server-only' -> an empty module (it exists to fail a *client* bundle, not a test)
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ROOT = new URL('../', import.meta.url);

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'server-only') {
    return { url: new URL('./_empty.mjs', import.meta.url).href, shortCircuit: true, format: 'module' };
  }
  if (specifier === '@/lib/supabaseServer' || specifier === './supabaseServer') {
    return { url: new URL('./_stub-supabase-data.mjs', import.meta.url).href, shortCircuit: true, format: 'module' };
  }
  if (specifier.startsWith('@/')) {
    const base = new URL(specifier.slice(2), ROOT).pathname;
    for (const candidate of [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx']) {
      if (existsSync(candidate) && !candidate.endsWith('/')) {
        return nextResolve(pathToFileURL(candidate).href, context);
      }
    }
    return nextResolve(pathToFileURL(base).href, context);
  }
  if (specifier.startsWith('.') && context.parentURL && !/\.[a-z]+$/i.test(specifier)) {
    // extensionless relative import, the way Next/tsconfig allow it (lib/a imports './b')
    const base = new URL(specifier, context.parentURL);
    for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
      if (existsSync(base.pathname + ext)) return nextResolve(pathToFileURL(base.pathname + ext).href, context);
    }
  }
  if (specifier === 'next/server') {
    return nextResolve('next/server.js', context);
  }
  return nextResolve(specifier, context);
}

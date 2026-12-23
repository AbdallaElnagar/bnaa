// Shared helpers for the security regression tests (audit 2026-12-22).
// Not a test file itself: the `node --test tests/*.test.ts` glob skips it.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_ROOT = fileURLToPath(new URL('..', import.meta.url));
export const MIGRATIONS_DIR = join(APP_ROOT, 'supabase', 'migrations');

// Import an app module under plain `node --test`, resolving the Next.js
// '@/…' path alias (src/*) that Node does not understand on its own.
let aliasLoaderRegistered = false;
export async function importAppModule(relPath: string): Promise<any> {
  if (!aliasLoaderRegistered) {
    aliasLoaderRegistered = true;
    const { register } = await import('node:module');
    const srcBase = new URL('../src/', import.meta.url).href;
    const hooks = 'export async function resolve(specifier, context, next) {'
      + ' if (specifier.startsWith("@/")) return { shortCircuit: true,'
      + ` url: new URL(specifier.slice(2) + ".ts", ${JSON.stringify(srcBase)}).href };`
      + ' return next(specifier, context); }';
    register(`data:text/javascript,${encodeURIComponent(hooks)}`,
      import.meta.url);
  }
  return import(new URL(`../${relPath}`, import.meta.url).href);
}

export function readAppFile(relPath: string): string {
  return readFileSync(join(APP_ROOT, relPath), 'utf8');
}

export function appFileExists(relPath: string): boolean {
  return existsSync(join(APP_ROOT, relPath));
}

export type Migration = { name: string; sql: string; code: string };

// Strip `--` line comments so explanatory comments (e.g. "never USING(true)")
// cannot trip the static scans, and commented-out code cannot satisfy them.
export function stripSqlComments(sql: string): string {
  return sql
    .split('\n')
    .map(line => {
      // Keep `--` inside single-quoted strings on the same line intact enough
      // for our scans: only cut when the comment starts outside quotes.
      let inQuote = false;
      for (let i = 0; i < line.length - 1; i++) {
        if (line[i] === "'") inQuote = !inQuote;
        if (!inQuote && line[i] === '-' && line[i + 1] === '-') {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join('\n');
}

export function loadMigrations(): Migration[] {
  if (!existsSync(MIGRATIONS_DIR)) return [];
  return readdirSync(MIGRATIONS_DIR)
    .filter(name => name.endsWith('.sql'))
    .sort()
    .map(name => {
      const sql = readFileSync(join(MIGRATIONS_DIR, name), 'utf8');
      return { name, sql, code: stripSqlComments(sql) };
    });
}

const SKIP_DIRS = new Set(['node_modules', '.next', '.git', '.vercel', 'target', 'dist']);
const BINARY_EXT = /\.(png|jpe?g|webp|gif|ico|pdf|woff2?|ttf|eot|zip|gz|mp4|mp3)$/i;

// Every text file that would be committed, relative to the app root.
// tests/ is excluded: fixtures legitimately contain fake secrets and the
// scanner patterns themselves.
export function listRepoTextFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (SKIP_DIRS.has(entry)) continue;
      const full = join(dir, entry);
      const rel = relative(APP_ROOT, full);
      if (rel === 'tests' || rel.startsWith(`tests/`)) continue;
      // Untracked local env files hold real secrets by design; only the
      // committed template is scanned (a separate test checks .gitignore).
      if (/^\.env(\..+)?$/.test(entry) && entry !== '.env.example') continue;
      if (statSync(full).isDirectory()) walk(full);
      else if (!BINARY_EXT.test(entry) && entry !== 'package-lock.json') {
        out.push(rel);
      }
    }
  };
  walk(APP_ROOT);
  return out.sort();
}

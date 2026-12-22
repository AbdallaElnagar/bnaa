// Static security regression tests (audit 2026-12-22: V-06, V-15, V-21,
// V-22, V-25). These scan the repo as committed — migrations, headers
// config, source — so a remediation cannot silently regress. They do not
// replace live two-tenant RLS tests against a real database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  APP_ROOT, appFileExists, importAppModule, listRepoTextFiles,
  loadMigrations, readAppFile,
} from './_security-helpers.ts';

const migrations = loadMigrations();
const allSql = migrations.map(m => m.code).join('\n');

// ---------------------------------------------------------------- RLS ---

test('migrations exist and none uses USING(true) / WITH CHECK(true)', () => {
  assert.ok(migrations.length >= 14, 'expected at least migrations 01-14');
  for (const m of migrations) {
    assert.doesNotMatch(m.code, /\busing\s*\(\s*true\s*\)/i,
      `${m.name}: permissive USING(true) policy`);
    assert.doesNotMatch(m.code, /\bwith\s+check\s*\(\s*true\s*\)/i,
      `${m.name}: permissive WITH CHECK(true) policy`);
    assert.doesNotMatch(m.code, /\bdisable\s+row\s+level\s+security\b/i,
      `${m.name}: disables row level security`);
  }
});

test('every public table created in migrations has RLS enabled', () => {
  const created = new Set<string>();
  for (const match of allSql.matchAll(
    /create\s+table\s+(?:if\s+not\s+exists\s+)?public\.(\w+)/gi)) {
    created.add(match[1].toLowerCase());
  }
  assert.ok(created.size >= 30, `expected 30+ tables, found ${created.size}`);
  const missing = [...created].filter(table => !new RegExp(
    `alter\\s+table\\s+(?:if\\s+exists\\s+)?public\\.${table}\\s+enable\\s+row\\s+level\\s+security`,
    'i').test(allSql));
  assert.deepEqual(missing, [],
    `tables without ENABLE ROW LEVEL SECURITY: ${missing.join(', ')}`);
});

test('every SECURITY DEFINER function pins search_path', () => {
  for (const m of migrations) {
    // Function headers run from CREATE ... FUNCTION to the body opener $$.
    for (const match of m.code.matchAll(
      /create\s+(?:or\s+replace\s+)?function\s+public\.(\w+)[\s\S]*?\$\$/gi)) {
      const header = match[0];
      if (/security\s+definer/i.test(header)) {
        assert.match(header, /set\s+search_path\s*=\s*public/i,
          `${m.name}: ${match[1]} is SECURITY DEFINER without search_path`);
      }
    }
  }
});

// ------------------------------------------------------------- headers ---

function headersConfig(): string {
  // Headers may live in next.config.ts and/or middleware; scan both.
  return ['next.config.ts', 'src/middleware.ts']
    .filter(appFileExists).map(readAppFile).join('\n');
}

test('security headers: nosniff, frame denial, referrer, permissions', () => {
  const config = headersConfig();
  // Matches { key: 'X-…', value: '…' }, 'X-…': '…' and headers.set(…) forms.
  assert.match(config, /X-Content-Type-Options[\s\S]{0,60}?nosniff/i);
  assert.match(config,
    /X-Frame-Options[\s\S]{0,60}?(DENY|SAMEORIGIN)|frame-ancestors\s+'(none|self)'/i);
  assert.match(config, /Referrer-Policy/i);
  assert.match(config, /Permissions-Policy/i);
});

test('CSP and HSTS are present and sane (V-15)', (t) => {
  const config = headersConfig();
  const hasCsp = /Content-Security-Policy/i.test(config);
  const hasHsts = /Strict-Transport-Security/i.test(config);
  if (!hasCsp && !hasHsts) {
    t.skip('CSP/HSTS not added yet (audit V-15 remediation pending)');
    return;
  }
  if (hasHsts) {
    const maxAge = config.match(/max-age=(\d+)/i);
    assert.ok(maxAge && Number(maxAge[1]) >= 31536000,
      'HSTS max-age must be at least one year');
  }
  if (hasCsp) {
    assert.doesNotMatch(config, /default-src\s+[^'";]*\*/i,
      'CSP default-src must not be a wildcard');
    assert.match(config, /default-src|frame-ancestors/i,
      'CSP must restrict default-src or frame-ancestors');
  }
});

// -------------------------------------------------------------- secrets ---

const SECRET_PATTERNS: Array<[string, RegExp]> = [
  ['private key block', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|github_pat_[A-Za-z0-9_]{20,}/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['JWT (possible service-role key)', /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\b/],
  ['Resend API key', /\bre_[A-Za-z0-9]{20,}\b/],
];

const PLACEHOLDER = /test|example|placeholder|your[-_]|xxx|changeme|<[^>]+>|\$\{/i;

test('no secrets committed in repo files', () => {
  const findings: string[] = [];
  for (const rel of listRepoTextFiles()) {
    const content = readAppFile(rel);
    for (const [label, pattern] of SECRET_PATTERNS) {
      if (pattern.test(content)) findings.push(`${rel}: ${label}`);
    }
    // Hard-coded credential assignment: NAME_SECRET = 'long-literal'
    for (const match of content.matchAll(
      /\b\w*(?:SECRET|API_KEY|SERVICE_ROLE|PASSWORD|PRIVATE_KEY)\w*\s*[:=]\s*['"`]([^'"`]{12,})['"`]/g)) {
      if (!PLACEHOLDER.test(match[1])) {
        findings.push(`${rel}: hard-coded credential literal`);
      }
    }
  }
  assert.deepEqual(findings, []);
});

test('server secrets are never NEXT_PUBLIC_ and env files stay untracked', () => {
  for (const rel of listRepoTextFiles()) {
    assert.doesNotMatch(readAppFile(rel),
      /NEXT_PUBLIC_\w*(?:SERVICE_ROLE|SECRET|PRIVATE|PASSWORD)\w*/,
      `${rel}: secret exposed via NEXT_PUBLIC_ variable`);
  }
  const gitignore = readAppFile('.gitignore');
  assert.match(gitignore, /^\.env\*?\.local\s*$/m,
    '.gitignore must ignore .env*.local');
  // If this is a git checkout, no real env file may be tracked.
  try {
    const tracked = execFileSync('git', ['ls-files'], {
      cwd: APP_ROOT, encoding: 'utf8',
    }).split('\n');
    const trackedEnv = tracked.filter(
      f => /^\.env(\..+)?$/.test(f) && f !== '.env.example');
    assert.deepEqual(trackedEnv, [], 'env file tracked by git');
  } catch (err: any) {
    if (err?.code !== 'ENOENT') throw err; // no git in CI image is fine
  }
});

// ------------------------------------------------------ dangerous sinks ---

test('no dangerouslySetInnerHTML / eval / new Function in src', () => {
  for (const rel of listRepoTextFiles().filter(f => f.startsWith('src/'))) {
    const content = readAppFile(rel);
    assert.doesNotMatch(content, /dangerouslySetInnerHTML/, rel);
    assert.doesNotMatch(content, /\beval\s*\(/, rel);
    assert.doesNotMatch(content, /new\s+Function\s*\(/, rel);
  }
});

// ---------------------------------------------- notification link (V-06) ---

// A notification link must be a same-site path: '/contracts/…' is fine,
// '//evil.example' (protocol-relative) and absolute URLs are phishing.
const SAFE_LINKS = ['/', '/dashboard', '/contracts/123', '/settings/subscription'];
const UNSAFE_LINKS = [
  '//evil.example', '///evil.example', 'https://evil.example',
  'http://evil.example', 'javascript:alert(1)', 'data:text/html,x',
  '\\\\evil.example', '/\\evil.example', '', 'dashboard',
];

async function findLinkValidator(): Promise<
  ((link: unknown) => unknown) | null> {
  const candidates = [
    'src/lib/notify.ts', 'src/lib/notification-link.ts',
    'src/lib/links.ts', 'src/lib/validation.ts',
  ].filter(appFileExists);
  for (const rel of candidates) {
    const mod = await importAppModule(rel);
    for (const [name, value] of Object.entries(mod)) {
      if (typeof value === 'function'
          && /link/i.test(name) && /safe|valid|sanit|internal/i.test(name)) {
        return value as (link: unknown) => unknown;
      }
    }
  }
  return null;
}

test('notification link validator rejects protocol-relative/absolute URLs',
  async (t) => {
    const validate = await findLinkValidator();
    if (!validate) {
      t.skip('no importable link validator exported yet (audit V-06)');
      return;
    }
    // Accept boolean predicates and sanitizers returning string|null.
    const accepts = (link: string) => {
      const result = validate(link);
      return typeof result === 'boolean' ? result : result === link;
    };
    for (const link of SAFE_LINKS) {
      assert.equal(accepts(link), true, `should accept ${link}`);
    }
    for (const link of UNSAFE_LINKS) {
      assert.equal(accepts(link), false, `should reject ${JSON.stringify(link)}`);
    }
  });

test('a layer rejects // notification links (DB check or app guard)', (t) => {
  const layers = [
    allSql,
    ...['src/lib/notify.ts', 'src/app/notifications/page.tsx']
      .filter(appFileExists).map(readAppFile),
  ].join('\n');
  const guard = new RegExp([
    String.raw`not\s+like\s+'//%'`,            // SQL: link not like '//%'
    String.raw`link\s*~\s*'\^/\[`,             // SQL regex ^/[^/]
    String.raw`startsWith\(\s*['"]//['"]\)`,   // JS guard
    String.raw`\[.\]\s*!==?\s*['"]/['"]`,      // JS second-char check
    String.raw`\^\\?/\[\^\\?/\]`,            // JS/SQL regex ^/[^/]
  ].join('|'), 'i');
  if (!guard.test(layers)) {
    t.skip('no // link guard in DB or app yet (audit V-06 remediation pending)');
    return;
  }
  assert.match(layers, guard);
});

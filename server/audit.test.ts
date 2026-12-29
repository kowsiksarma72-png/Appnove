import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  verifyDownloadToken,
  signDownloadToken,
  resolveSafePath,
  hashPassword,
  verifyPassword,
  timingSafeEquals,
  safeExternalUrl,
  generateTotpSecret,
  generateTotpCode,
  verifyTotpCode,
} from './security.ts';

const BASE_URL = process.env.AUDIT_BASE_URL || 'http://127.0.0.1:3000';

test('Audit: storage path traversal & direct private package exposure blocked', () => {
  const baseDir = path.resolve(process.cwd(), 'storage', 'packages');
  assert.throws(() => resolveSafePath(baseDir, '../../etc/passwd'));
  assert.throws(() => resolveSafePath(baseDir, '../evidence/secret.pdf'));
  assert.throws(() => resolveSafePath(baseDir, '/etc/shadow'));
  const safe = resolveSafePath(baseDir, 'sample.apk');
  assert.ok(safe.startsWith(baseDir));
});

test('Audit: external URL sanitizer rejects javascript/data protocols', () => {
  assert.equal(safeExternalUrl('javascript:alert(1)'), '');
  assert.equal(safeExternalUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(safeExternalUrl('https://example.com/app'), 'https://example.com/app');
});

test('Audit: HMAC download tickets reject expired and tampered tokens', () => {
  const futureExp = Math.floor(Date.now() / 1000) + 300;
  const pastExp = Math.floor(Date.now() / 1000) - 60;
  const validSig = signDownloadToken('ver_audit_1', futureExp, 'origin');
  const expiredSig = signDownloadToken('ver_audit_1', pastExp, 'origin');

  assert.equal(verifyDownloadToken('ver_audit_1', futureExp, validSig, 'origin'), true);
  assert.equal(verifyDownloadToken('ver_audit_1', pastExp, expiredSig, 'origin'), false);
  assert.equal(verifyDownloadToken('ver_audit_1', futureExp, '0'.repeat(64), 'origin'), false);
  assert.equal(verifyDownloadToken('ver_other', futureExp, validSig, 'origin'), false);
});

test('Audit: password hashing, constant-time compare, and TOTP 2FA integrity', () => {
  const hash = hashPassword('AuditStrongPass!2026');
  assert.equal(verifyPassword('AuditStrongPass!2026', hash), true);
  assert.equal(verifyPassword('WrongPassword', hash), false);
  assert.equal(timingSafeEquals('abc123', 'abc123'), true);
  assert.equal(timingSafeEquals('abc123', 'abc124'), false);

  const secret = generateTotpSecret();
  const code = generateTotpCode(secret, 0);
  assert.equal(verifyTotpCode(secret, code), true);
  assert.equal(verifyTotpCode(secret, '000000'), false);
});

test('Audit: unauthorized admin endpoints strictly return 401', async () => {
  const protectedPaths = [
    '/api/admin/overview',
    '/api/admin/analytics',
    '/api/admin/ads',
    '/api/admin/billing',
    '/api/admin/cms',
    '/api/admin/dmca',
    '/api/admin/traceability',
    '/api/admin/languages',
  ];
  for (const p of protectedPaths) {
    const res = await fetch(`${BASE_URL}${p}`);
    assert.equal(res.status, 401, `Expected 401 for unauthenticated ${p}, got ${res.status}`);
  }
  const createAdminRes = await fetch(`${BASE_URL}/api/admin/accounts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'attacker@example.com', name: 'Attacker', password: 'password123' }),
  });
  assert.equal(createAdminRes.status, 401);
  const bulkRes = await fetch(`${BASE_URL}/api/admin/bulk-approval/execute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmed: true }),
  });
  assert.equal(bulkRes.status, 401);
});

test('Audit: direct static access to private APK / evidence / DB files is blocked', async () => {
  const privatePaths = [
    '/storage/appnova.db',
    '/storage/packages/upl_eb22b12ce1634a6a-BlockP-1.0.apk',
    '/storage/evidence/test.pdf',
    '/api/admin/dmca/../../etc/passwd/evidence',
  ];
  for (const p of privatePaths) {
    const res = await fetch(`${BASE_URL}${p}`);
    assert.ok([400, 401, 403, 404].includes(res.status), `Expected blocked status for ${p}, got ${res.status}`);
  }
});

test('Audit: SQLi payload on catalog search returns safely without errors or leaks', async () => {
  const payload = encodeURIComponent("' OR 1=1--");
  const res = await fetch(`${BASE_URL}/api/apps?q=${payload}`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { items?: unknown[]; apps?: unknown[]; total?: number };
  const rows = body.items ?? body.apps ?? [];
  assert.equal(Array.isArray(rows), true);
  assert.equal(rows.length, 0);
});

test('Audit: public homepage has zero fake seeded apps, games, developers, or ads', async () => {
  const res = await fetch(`${BASE_URL}/api/marketplace/home`);
  assert.equal(res.status, 200);
  const home = (await res.json()) as {
    stats: { publishedApps: number; publishedGames: number; totalDownloads: number; verifiedDevelopers: number };
    featured: unknown[];
    trending: unknown[];
  };
  assert.equal(home.stats.publishedApps, 0);
  assert.equal(home.stats.publishedGames, 0);
  assert.equal(home.stats.totalDownloads, 0);
  assert.equal(home.stats.verifiedDevelopers, 0);
  assert.equal(home.featured.length, 0);
  assert.equal(home.trending.length, 0);
});

test('Audit: i18n public-config includes en, hi, as, bn, es and leaks zero secrets', async () => {
  const res = await fetch(`${BASE_URL}/api/i18n/public-config`);
  assert.equal(res.status, 200);
  const raw = await res.text();
  assert.ok(!/ADMIN_PASSCODE|GEMINI_API_KEY|VIRUSTOTAL_API_KEY|password_hash|SESSION_SECRET/i.test(raw));
  const data = JSON.parse(raw) as { languages: Array<{ code: string }> };
  const codes = new Set(data.languages.map((l) => l.code));
  for (const required of ['en', 'hi', 'as', 'bn', 'es']) {
    assert.ok(codes.has(required), `Missing required language: ${required}`);
  }
});

test('Audit: setup-status reports consistent admin initialization invariant', async () => {
  const res = await fetch(`${BASE_URL}/api/auth/setup-status`);
  assert.equal(res.status, 200);
  const data = (await res.json()) as { adminExists: boolean; needsFirstRunClaim: boolean; envPasscodeSet: boolean };
  assert.equal(typeof data.adminExists, 'boolean');
  assert.equal(typeof data.needsFirstRunClaim, 'boolean');
  assert.equal(data.needsFirstRunClaim, !data.adminExists);
  assert.equal(typeof data.envPasscodeSet, 'boolean');
});

test('Audit: confined package storage directory exists and cannot be listed over HTTP', async () => {
  const packagesDir = path.resolve(process.cwd(), 'storage', 'packages');
  assert.ok(fs.existsSync(packagesDir), 'Expected storage/packages directory to exist');
  assert.ok(fs.statSync(packagesDir).isDirectory(), 'Expected storage/packages to be a directory');
  const res = await fetch(`${BASE_URL}/storage/packages/`);
  assert.ok([403, 404].includes(res.status), `Expected blocked directory listing status, got ${res.status}`);
});

test('Audit: admin-unlock rejects unauthorized emails with 403 and invalid owner credentials with 401', async () => {
  const badEmailRes = await fetch(`${BASE_URL}/api/auth/admin-unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'unauthorized@example.com', credential: 'wrong-passcode' }),
  });
  assert.equal(badEmailRes.status, 403);

  const ownerEmail = (process.env.SUPER_ADMIN_EMAIL || 'sh7052968@gmail.com').trim().toLowerCase();
  const badCredRes = await fetch(`${BASE_URL}/api/auth/admin-unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ownerEmail, credential: 'definitely-wrong-credential' }),
  });
  assert.ok([401, 403].includes(badCredRes.status), `Expected 401 (or 403 if SUPER_ADMIN_EMAIL differs), got ${badCredRes.status}`);
});

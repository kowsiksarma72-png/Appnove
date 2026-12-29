import assert from 'node:assert/strict';
import test from 'node:test';
import {
  generateApiKey,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  hashToken,
  signDownloadToken,
  verifyDownloadToken,
  verifyPassword,
  verifyTotpCode,
} from './security.ts';

test('scrypt password hashing verifies valid password and rejects wrong one', () => {
  const hash = hashPassword('AppNova!StrongPass2026');
  assert.equal(verifyPassword('AppNova!StrongPass2026', hash), true);
  assert.equal(verifyPassword('WrongPassword!', hash), false);
});

test('RFC 6238 TOTP secret generation and code verification work with time window', () => {
  const secret = generateTotpSecret(20);
  assert.ok(secret.length >= 24);
  const code = generateTotpCode(secret, 0);
  assert.match(code, /^\d{6}$/);
  assert.equal(verifyTotpCode(secret, code, 1), true);
  assert.equal(verifyTotpCode(secret, generateTotpCode(secret, 1), 1), true);
  assert.equal(verifyTotpCode(secret, generateTotpCode(secret, 5), 1), false);
});

test('HMAC signed download tokens verify valid signature and reject expired or tampered tokens', () => {
  const versionId = 'ver_test_123';
  const futureExp = Math.floor(Date.now() / 1000) + 600;
  const sig = signDownloadToken(versionId, futureExp, 'origin');
  assert.equal(verifyDownloadToken(versionId, futureExp, sig, 'origin'), true);
  assert.equal(verifyDownloadToken(versionId, futureExp, sig, 'mirror-eu'), false);
  assert.equal(verifyDownloadToken('ver_other', futureExp, sig, 'origin'), false);
  assert.equal(verifyDownloadToken(versionId, futureExp + 1, sig, 'origin'), false);

  const pastExp = Math.floor(Date.now() / 1000) - 10;
  const expiredSig = signDownloadToken(versionId, pastExp, 'origin');
  assert.equal(verifyDownloadToken(versionId, pastExp, expiredSig, 'origin'), false);
});

test('API key generation returns prefixed plaintext, visible prefix, and deterministic SHA-256 hash', () => {
  const apiKey = generateApiKey();
  assert.ok(apiKey.rawKey.startsWith('apnv_'));
  assert.equal(apiKey.prefix, apiKey.rawKey.slice(0, 12));
  assert.equal(apiKey.keyHash, hashToken(apiKey.rawKey));
  assert.notEqual(apiKey.rawKey, apiKey.keyHash);
});

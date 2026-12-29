import crypto from 'node:crypto';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';

const SESSION_KEY_MATERIAL =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length > 0
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const DOWNLOAD_SIGN_KEY =
  process.env.DOWNLOAD_SIGNING_SECRET && process.env.DOWNLOAD_SIGNING_SECRET.trim().length > 0
    ? process.env.DOWNLOAD_SIGNING_SECRET.trim()
    : SESSION_KEY_MATERIAL;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(rawToken: string): string {
  return crypto.createHmac('sha256', SESSION_KEY_MATERIAL).update(rawToken).digest('hex');
}

export function generateApiKey(): { rawKey: string; prefix: string; keyHash: string } {
  const secretPart = crypto.randomBytes(24).toString('base64url');
  const rawKey = `apnv_${secretPart}`;
  return {
    rawKey,
    prefix: rawKey.slice(0, 12),
    keyHash: hashToken(rawKey),
  };
}

export function signDownloadToken(versionId: string, expiresAtEpochSec: number, mirror = 'origin'): string {
  const payload = `${versionId}:${expiresAtEpochSec}:${mirror}`;
  return crypto.createHmac('sha256', DOWNLOAD_SIGN_KEY).update(payload).digest('base64url');
}

export function verifyDownloadToken(
  versionId: string,
  expiresAtEpochSec: number,
  signature: string,
  mirror = 'origin',
): boolean {
  if (!Number.isFinite(expiresAtEpochSec) || expiresAtEpochSec < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = signDownloadToken(versionId, expiresAtEpochSec, mirror);
  return timingSafeEquals(expected, signature);
}

// RFC 6238 TOTP (Base32 secret + HMAC-SHA1 6-digit code)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(bytes = 20): string {
  const raw = crypto.randomBytes(bytes);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < raw.length; i++) {
    value = (value << 8) | raw[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(secret: string): Buffer {
  const clean = secret.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function buildOtpAuthUri(email: string, secret: string, issuer = 'APPNOVA'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function generateTotpCode(secret: string, counterOffset = 0): string {
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / 30) + counterOffset;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter), 0);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, inputCode: string, window = 1): boolean {
  const clean = inputCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secret) return false;
  for (let offset = -window; offset <= window; offset++) {
    const candidate = generateTotpCode(secret, offset);
    if (timingSafeEquals(candidate, clean)) return true;
  }
  return false;
}

export function resolveSafePath(baseDir: string, unsafeRelativePath: string): string {
  if (!unsafeRelativePath || unsafeRelativePath.includes('\0')) {
    throw new Error('Invalid file path.');
  }
  if (path.isAbsolute(unsafeRelativePath) || unsafeRelativePath.startsWith('/') || unsafeRelativePath.startsWith('\\') || /^[a-zA-Z]:/.test(unsafeRelativePath)) {
    throw new Error('Absolute file paths are forbidden.');
  }
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, unsafeRelativePath);
  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid file path outside storage boundary.');
  }
  return resolvedTarget;
}

export function sanitizeFilename(name: string): string {
  const base = path.basename(name);
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'package.apk';
}

export function safeExternalUrl(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

export function isValidSlug(value: string): boolean {
  return /^[a-z0-9][a-z0-9-]{1,95}$/.test(value);
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: { windowMs: number; max: number; message?: string }) {
  const buckets = new Map<string, RateBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = getClientIp(req);
    const key = `${ip}:${req.path}`;
    const now = Date.now();
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      if (buckets.size > 5000) {
        for (const [k, v] of buckets.entries()) {
          if (v.resetAt <= now) buckets.delete(k);
        }
      }
      next();
      return;
    }
    if (existing.count >= options.max) {
      res.status(429).json({ error: options.message || 'Too many requests. Please try again shortly.' });
      return;
    }
    existing.count += 1;
    next();
  };
}

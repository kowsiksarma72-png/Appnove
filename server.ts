import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import QRCode from 'qrcode';
import { z } from 'zod';
import {
  db,
  DB_PATH,
  PACKAGES_DIR,
  QUARANTINE_DIR,
  UPLOADS_TMP_DIR,
  BACKUPS_DIR,
  newId,
  logAudit,
  getSetting,
  setSetting,
  DEFAULT_MARKETPLACE_SETTINGS,
  DEFAULT_AUTO_APPROVAL_SETTINGS,
  DEFAULT_AUTOMATION_SETTINGS,
  type MarketplaceSettings,
  type AutoApprovalSettings,
  type AutomationSettings,
} from './server/db.ts';
import {
  hashPassword,
  verifyPassword,
  generateOpaqueToken,
  hashToken,
  generateApiKey,
  signDownloadToken,
  verifyDownloadToken,
  generateTotpSecret,
  buildOtpAuthUri,
  verifyTotpCode,
  resolveSafePath,
  sanitizeFilename,
  safeExternalUrl,
  slugify,
  timingSafeEquals,
  getClientIp,
  createRateLimiter,
} from './server/security.ts';
import { inspectPackageFile } from './server/apk-inspector.ts';
import { runFullSecurityScan } from './server/apk-scanner.ts';
import { previewBulkApproval, executeBulkApproval } from './server/approval-engine.ts';
import {
  generateListingDraft,
  generateAiRecommendations,
  getIntegrationsStatus,
} from './server/integrations.ts';
import { enqueueJob, processNextQueuedJob, startAutomationWorker } from './server/jobs.ts';
import { registerAdvancedRoutes } from './server/advanced-routes.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

interface FirebaseAppletConfig {
  projectId?: string;
  oAuthClientId?: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    return JSON.parse(raw) as FirebaseAppletConfig;
  } catch {
    return {};
  }
}

const firebaseAppletConfig = loadFirebaseAppletConfig();
const FIREBASE_PROJECT_ID = (firebaseAppletConfig.projectId || process.env.FIREBASE_PROJECT_ID || '').trim();
const FIREBASE_OAUTH_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || firebaseAppletConfig.oAuthClientId || '').trim();

let firebaseCertCache: { certs: Record<string, string>; expiresAt: number } = { certs: {}, expiresAt: 0 };

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  if (!forceRefresh && Date.now() < firebaseCertCache.expiresAt && Object.keys(firebaseCertCache.certs).length > 0) {
    return firebaseCertCache.certs;
  }
  const resp = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com', {
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    throw new Error('Unable to fetch Firebase public verification certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
  const certs = (await resp.json()) as Record<string, string>;
  firebaseCertCache = { certs, expiresAt: Date.now() + maxAgeMs };
  return certs;
}

async function verifyFirebaseIdToken(
  idToken: string,
  expectedProjectId: string,
): Promise<{ email: string; name: string; picture: string; uid: string }> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }
  const [encodedHeader, encodedPayload, encodedSig] = parts;
  const header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8')) as { alg?: string; kid?: string };
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Firebase token header.');
  }
  let certs = await getFirebasePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await getFirebasePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) {
    throw new Error('Firebase signing certificate not found.');
  }
  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${encodedHeader}.${encodedPayload}`);
  verifier.end();
  const signatureOk = verifier.verify(cert, Buffer.from(encodedSig, 'base64url'));
  if (!signatureOk) {
    throw new Error('Firebase ID token signature verification failed.');
  }
  const claims = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };
  const nowSec = Math.floor(Date.now() / 1000);
  if (claims.aud !== expectedProjectId || claims.iss !== `https://securetoken.google.com/${expectedProjectId}`) {
    throw new Error('Firebase token project or issuer mismatch.');
  }
  if (!claims.sub || claims.sub.length > 128) {
    throw new Error('Invalid Firebase subject claim.');
  }
  if (!claims.exp || claims.exp <= nowSec || (claims.iat && claims.iat > nowSec + 300)) {
    throw new Error('Firebase session token is expired or not yet valid.');
  }
  if (!claims.email || claims.email_verified !== true) {
    throw new Error('Verified Google email address is required.');
  }
  return {
    uid: claims.sub,
    email: claims.email.trim().toLowerCase(),
    name: claims.name || claims.email.split('@')[0] || 'User',
    picture: claims.picture || '',
  };
}

interface AuthUser {
  id: string;
  email: string;
  name: string;
  avatar_url: string;
  role: 'user' | 'developer' | 'admin';
  admin_role: string;
  email_verified: number;
  two_factor_enabled: number;
  two_factor_secret: string;
  company_name: string;
  website: string;
  kyc_status: string;
  kyc_notes: string;
  bio: string;
  suspended: number;
  banned: number;
  created_at: string;
}

interface AuthedRequest extends Request {
  authUser?: AuthUser;
  sessionTokenHash?: string;
}

function getPublicUser(u: AuthUser) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    avatarUrl: u.avatar_url,
    role: u.role,
    adminRole: u.admin_role || 'super_admin',
    emailVerified: Boolean(u.email_verified),
    twoFactorEnabled: Boolean(u.two_factor_enabled),
    companyName: u.company_name,
    website: u.website,
    kycStatus: u.kyc_status,
    kycNotes: u.kyc_notes || '',
    bio: u.bio,
    suspended: Boolean(u.suspended),
    banned: Boolean(u.banned),
    createdAt: u.created_at,
  };
}

function createSessionForUser(userId: string, req: Request): string {
  const rawToken = generateOpaqueToken(32);
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 86400000);
  const ip = getClientIp(req);
  const ua = String(req.headers['user-agent'] || '').slice(0, 240);
  db.prepare(
    `INSERT INTO sessions (token_hash, user_id, ip_address, user_agent, created_at, last_seen_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(tokenHash, userId, ip, ua, now.toISOString(), now.toISOString(), expires.toISOString());
  return rawToken;
}

function recordLoginAttempt(params: {
  userId?: string | null;
  email: string;
  success: boolean;
  reason?: string;
  req: Request;
}): void {
  db.prepare(
    `INSERT INTO login_history (id, user_id, email, success, reason, ip_address, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    newId('lgn'),
    params.userId ?? null,
    params.email,
    params.success ? 1 : 0,
    params.reason || '',
    getClientIp(params.req),
    String(params.req.headers['user-agent'] || '').slice(0, 200),
    new Date().toISOString(),
  );
}

function hydrateSession(req: AuthedRequest): AuthUser | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const rawToken = header.slice('Bearer '.length).trim();
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const row = db
    .prepare(
      `SELECT u.*, s.expires_at FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
    )
    .get(tokenHash) as (AuthUser & { expires_at: string }) | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now() || row.suspended || row.banned) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    return null;
  }
  db.prepare(`UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?`).run(new Date().toISOString(), tokenHash);
  req.authUser = row;
  req.sessionTokenHash = tokenHash;
  return row;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!hydrateSession(req)) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  next();
}

const SUPER_ADMIN_EMAIL = (process.env.SUPER_ADMIN_EMAIL || 'sh7052964@gmail.com').trim().toLowerCase();

function requireRole(...roles: Array<'user' | 'developer' | 'admin'>) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const user = hydrateSession(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required. Please sign in.' });
      return;
    }
    if (!roles.includes(user.role)) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    if (roles.length === 1 && roles[0] === 'admin' && user.email.toLowerCase() !== SUPER_ADMIN_EMAIL) {
      res.status(403).json({ error: 'Super Admin access is restricted to the authorized owner account.' });
      return;
    }
    next();
  };
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseBrowserName(ua: string): string {
  if (/Edg\//i.test(ua)) return 'Edge';
  if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) return 'Chrome';
  if (/Firefox\//i.test(ua)) return 'Firefox';
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) return 'Safari';
  return 'Other';
}

function parseDeviceType(ua: string): string {
  if (/Mobile|Android|iPhone/i.test(ua)) return 'Mobile';
  if (/iPad|Tablet/i.test(ua)) return 'Tablet';
  return 'Desktop';
}

function dirSizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  for (const name of fs.readdirSync(dirPath)) {
    try {
      const stat = fs.statSync(path.join(dirPath, name));
      if (stat.isFile()) total += stat.size;
    } catch {
      // skip unreadable
    }
  }
  return total;
}

function formatAppSummary(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    slug: String(row.slug),
    packageName: String(row.package_name),
    name: String(row.name),
    appType: row.app_type as 'app' | 'game',
    category: String(row.category),
    subcategory: String(row.subcategory || ''),
    developerId: row.developer_id ? String(row.developer_id) : null,
    developerName: String(row.developer_name),
    shortDescription: String(row.short_description),
    longDescription: String(row.long_description || ''),
    iconUrl: String(row.icon_url || ''),
    bannerUrl: String(row.banner_url || ''),
    promoVideoUrl: String(row.promo_video_url || ''),
    screenshots: safeJsonParse<string[]>(row.screenshots_json, []),
    tags: safeJsonParse<string[]>(row.tags_json, []),
    keywords: safeJsonParse<string[]>(row.keywords_json, []),
    seoTitle: String(row.seo_title || ''),
    seoDescription: String(row.seo_description || ''),
    privacyUrl: String(row.privacy_url || ''),
    supportEmail: String(row.support_email || ''),
    websiteUrl: String(row.website_url || ''),
    ageRating: String(row.age_rating || 'Everyone'),
    contentDeclaration: String(row.content_declaration || ''),
    termsAccepted: Boolean(row.terms_accepted),
    status: String(row.status),
    rejectionReason: String(row.rejection_reason || ''),
    featured: Boolean(row.featured),
    editorsChoice: Boolean(row.editors_choice),
    recommendedFlag: Boolean(row.recommended_flag),
    trendingScore: Number(row.trending_score || 0),
    ratingAvg: Number(row.rating_avg || 0),
    ratingCount: Number(row.rating_count || 0),
    downloadCount: Number(row.download_count || 0),
    uniqueDownloadCount: Number(row.unique_download_count || 0),
    viewCount: Number(row.view_count || 0),
    aiDraftFlag: Boolean(row.ai_draft_flag),
    latestVersionId: row.latest_version_id ? String(row.latest_version_id) : null,
    versionName: row.version_name ? String(row.version_name) : null,
    versionCode: row.version_code !== null && row.version_code !== undefined ? Number(row.version_code) : null,
    format: row.format ? String(row.format) : 'APK',
    fileSizeBytes: Number(row.file_size_bytes || 0),
    minSdk: row.min_sdk !== null && row.min_sdk !== undefined ? Number(row.min_sdk) : null,
    targetSdk: row.target_sdk !== null && row.target_sdk !== undefined ? Number(row.target_sdk) : null,
    supportedAndroid: row.supported_android ? String(row.supported_android) : 'Unavailable',
    scanStatus: row.scan_status ? String(row.scan_status) : 'pending',
    riskScore: Number(row.risk_score || 0),
    quarantined: Boolean(row.quarantined),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    publishedAt: row.published_at ? String(row.published_at) : null,
  };
}

function formatVersion(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    appId: String(row.app_id),
    versionName: String(row.version_name),
    versionCode: Number(row.version_code),
    format: String(row.format),
    fileSizeBytes: Number(row.file_size_bytes || 0),
    sha256: String(row.sha256 || ''),
    minSdk: row.min_sdk !== null && row.min_sdk !== undefined ? Number(row.min_sdk) : null,
    targetSdk: row.target_sdk !== null && row.target_sdk !== undefined ? Number(row.target_sdk) : null,
    supportedAndroid: String(row.supported_android || 'Unavailable'),
    abis: safeJsonParse<string[]>(row.abis_json, []),
    permissions: safeJsonParse<string[]>(row.permissions_json, []),
    launchActivity: row.launch_activity ? String(row.launch_activity) : null,
    activities: safeJsonParse<string[]>(row.activities_json, []),
    services: safeJsonParse<string[]>(row.services_json, []),
    receivers: safeJsonParse<string[]>(row.receivers_json, []),
    providers: safeJsonParse<string[]>(row.providers_json, []),
    nativeLibs: safeJsonParse<string[]>(row.native_libs_json, []),
    splitApks: safeJsonParse<Array<{ name: string; sizeBytes: number }>>(row.split_apks_json, []),
    frameworkDetected: String(row.framework_detected || 'Unavailable'),
    signingCertificate: safeJsonParse<Record<string, unknown>>(row.signing_cert_json, {}),
    certFingerprint: String(row.cert_fingerprint || ''),
    certContinuityStatus: String(row.cert_continuity_status || 'unknown'),
    duplicateOfVersionId: row.duplicate_of_version_id ? String(row.duplicate_of_version_id) : null,
    quarantined: Boolean(row.quarantined),
    releaseNotes: String(row.release_notes || ''),
    extractionMetadata: safeJsonParse<Record<string, unknown>>(row.extraction_metadata_json, {}),
    scanStatus: String(row.scan_status || 'pending'),
    riskScore: Number(row.risk_score || 0),
    scanReport: safeJsonParse<Record<string, unknown>>(row.scan_report_json, {}),
    downloadCount: Number(row.download_count || 0),
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
  };
}

function recomputeAppRating(appId: string): void {
  const agg = db
    .prepare(`SELECT COUNT(*) as cnt, COALESCE(AVG(rating), 0) as avg_rating FROM reviews WHERE app_id = ?`)
    .get(appId) as { cnt: number; avg_rating: number };
  db.prepare(`UPDATE apps SET rating_count = ?, rating_avg = ? WHERE id = ?`).run(
    agg.cnt,
    Math.round(agg.avg_rating * 10) / 10,
    appId,
  );
}

const APP_SELECT_JOIN = `
  SELECT a.*,
         v.version_name,
         v.version_code,
         v.format,
         v.file_size_bytes,
         v.min_sdk,
         v.target_sdk,
         v.supported_android,
         v.scan_status,
         v.risk_score,
         v.quarantined
  FROM apps a
  LEFT JOIN app_versions v ON v.id = a.latest_version_id
`;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));

// Security headers (no X-Frame-Options because preview runs in an iframe)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Optional CORS allowlist for split frontend deployments (e.g. Netlify -> external backend)
const allowedOrigins = new Set(
  (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean),
);
if (allowedOrigins.size > 0) {
  app.use((req, res, next) => {
    const origin = String(req.headers.origin || '').replace(/\/+$/, '');
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Expose-Headers', 'X-Checksum-SHA256, Content-Length');
    }
    if (req.method === 'OPTIONS') {
      res.status(origin && allowedOrigins.has(origin) ? 204 : 403).end();
      return;
    }
    next();
  });
}

// IP Blocklist enforcement
app.use((req, res, next) => {
  if (req.path === '/api/health') return next();
  const ip = getClientIp(req);
  const blocked = db.prepare(`SELECT 1 FROM blocked_ips WHERE ip_address = ?`).get(ip);
  if (blocked) {
    res.status(403).json({ error: 'Access denied by IP security policy.' });
    return;
  }
  next();
});

// Maintenance mode gate (allows health, auth, and admin routes)
app.use((req: AuthedRequest, res, next) => {
  if (
    !req.path.startsWith('/api/') ||
    req.path === '/api/health' ||
    req.path.startsWith('/api/auth/') ||
    req.path.startsWith('/api/admin/') ||
    req.path.startsWith('/api/automation/')
  ) {
    return next();
  }
  const settings = getSetting<MarketplaceSettings>('marketplace', DEFAULT_MARKETPLACE_SETTINGS);
  if (settings.maintenanceMode) {
    const user = hydrateSession(req);
    if (user?.role === 'admin') return next();
    res.status(503).json({ error: 'APPNOVA is temporarily in maintenance mode. Please check back soon.' });
    return;
  }
  next();
});

const authLimiter = createRateLimiter({ windowMs: 60_000, max: 30, message: 'Too many authentication attempts. Wait a minute.' });
const writeLimiter = createRateLimiter({ windowMs: 60_000, max: 120 });
const downloadLimiter = createRateLimiter({ windowMs: 60_000, max: 60, message: 'Download rate limit reached. Wait a minute.' });

// =========================================================================
// PUBLIC HEALTH & SEO
// =========================================================================
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'APPNOVA', timestamp: new Date().toISOString() });
});

app.get('/sitemap.xml', (req, res) => {
  const base = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  const apps = db.prepare(`SELECT slug, updated_at FROM apps WHERE status = 'published' ORDER BY updated_at DESC`).all() as Array<{
    slug: string;
    updated_at: string;
  }>;
  const news = db.prepare(`SELECT slug, published_at FROM news_articles ORDER BY published_at DESC`).all() as Array<{
    slug: string;
    published_at: string;
  }>;
  const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const urls = [
    `<url><loc>${escapeXml(base)}/</loc></url>`,
    ...apps.map((a) => `<url><loc>${escapeXml(base)}/#/app/${encodeURIComponent(a.slug)}</loc><lastmod>${escapeXml(a.updated_at.slice(0, 10))}</lastmod></url>`),
    ...news.map((n) => `<url><loc>${escapeXml(base)}/#/news/${encodeURIComponent(n.slug)}</loc><lastmod>${escapeXml(n.published_at.slice(0, 10))}</lastmod></url>`),
  ];
  res.setHeader('Content-Type', 'application/xml');
  res.send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`);
});

// =========================================================================
// AUTHENTICATION, FIRST-RUN ADMIN CLAIM, SESSIONS & TOTP 2FA
// =========================================================================
app.get('/api/auth/setup-status', (_req, res) => {
  const adminCount = (db.prepare(`SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'`).get() as { cnt: number }).cnt;
  const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());
  const googleClientId = FIREBASE_OAUTH_CLIENT_ID;
  const settings = getSetting<MarketplaceSettings>('marketplace', DEFAULT_MARKETPLACE_SETTINGS);
  res.json({
    adminExists: adminCount > 0,
    envPasscodeSet,
    needsFirstRunClaim: adminCount === 0,
    firebaseConfigured: Boolean(FIREBASE_PROJECT_ID),
    firebaseProjectId: FIREBASE_PROJECT_ID,
    googleAuthConfigured: Boolean(googleClientId || FIREBASE_PROJECT_ID),
    googleClientId,
    allowNewRegistrations: settings.allowNewRegistrations,
    maintenanceMode: settings.maintenanceMode,
  });
});

function completeVerifiedExternalSignIn(params: {
  email: string;
  name: string;
  picture: string;
  providerReason: 'firebase_google' | 'google_oauth';
  req: Request;
  res: Response;
}): void {
  const { email, name, picture, providerReason, req, res } = params;
  const isSuperAdmin = email === SUPER_ADMIN_EMAIL;
  const now = new Date().toISOString();
  const existing = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email) as (AuthUser & { password_hash: string }) | undefined;

  if (existing) {
    if (existing.suspended || existing.banned) {
      recordLoginAttempt({ userId: existing.id, email, success: false, reason: existing.banned ? 'banned' : 'suspended', req });
      res.status(403).json({ error: existing.banned ? 'This account has been banned.' : 'This account has been suspended.' });
      return;
    }
    if (isSuperAdmin && existing.role !== 'admin') {
      db.prepare(`UPDATE users SET role = 'admin', admin_role = 'super_admin', email_verified = 1, avatar_url = ?, updated_at = ? WHERE id = ?`).run(
        safeExternalUrl(picture) || existing.avatar_url || '',
        now,
        existing.id
      );
    } else {
      db.prepare(`UPDATE users SET email_verified = 1, avatar_url = ?, updated_at = ? WHERE id = ?`).run(
        safeExternalUrl(picture) || existing.avatar_url || '',
        now,
        existing.id
      );
    }
    const refreshed = db.prepare(`SELECT * FROM users WHERE id = ?`).get(existing.id) as unknown as AuthUser;
    const token = createSessionForUser(existing.id, req);
    recordLoginAttempt({ userId: existing.id, email, success: true, reason: providerReason, req });
    logAudit({ actorUserId: existing.id, actorEmail: email, action: 'user.google_login', resourceType: 'session', resourceId: existing.id, ipAddress: getClientIp(req) });
    res.json({ token, user: getPublicUser(refreshed) });
    return;
  }

  const settings = getSetting<MarketplaceSettings>('marketplace', DEFAULT_MARKETPLACE_SETTINGS);
  if (!settings.allowNewRegistrations && !isSuperAdmin) {
    res.status(403).json({ error: 'New user registrations are currently closed.' });
    return;
  }
  const id = newId('usr');
  const displayName = (name || email.split('@')[0] || 'User').slice(0, 80);
  const randomUnusablePass = generateOpaqueToken(32);
  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, avatar_url, role, admin_role, email_verified, kyc_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  ).run(
    id,
    email,
    hashPassword(randomUnusablePass),
    displayName,
    safeExternalUrl(picture) || '',
    isSuperAdmin ? 'admin' : 'user',
    isSuperAdmin ? 'super_admin' : '',
    isSuperAdmin ? 'verified' : 'unverified',
    now,
    now
  );
  const created = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as unknown as AuthUser;
  const token = createSessionForUser(id, req);
  recordLoginAttempt({ userId: id, email, success: true, reason: `${providerReason}_register`, req });
  logAudit({
    actorUserId: id,
    actorEmail: email,
    action: isSuperAdmin ? 'admin.google_initialized' : 'user.google_registered',
    resourceType: 'user',
    resourceId: id,
    ipAddress: getClientIp(req),
  });
  res.status(201).json({ token, user: getPublicUser(created) });
}

app.post('/api/auth/firebase', authLimiter, async (req, res) => {
  const parsed = z.object({ idToken: z.string().min(20).max(8192) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid Firebase ID token is required.' });
    return;
  }
  if (!FIREBASE_PROJECT_ID) {
    res.status(503).json({ error: 'Firebase Authentication is not configured on this server.' });
    return;
  }
  try {
    const verified = await verifyFirebaseIdToken(parsed.data.idToken, FIREBASE_PROJECT_ID);
    completeVerifiedExternalSignIn({
      email: verified.email,
      name: verified.name,
      picture: verified.picture,
      providerReason: 'firebase_google',
      req,
      res,
    });
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Firebase token verification failed.' });
  }
});

app.post('/api/auth/google', authLimiter, async (req, res) => {
  const parsed = z.object({ idToken: z.string().min(20).max(8192) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid Google ID token is required.' });
    return;
  }
  const configuredClientId = FIREBASE_OAUTH_CLIENT_ID;
  if (!configuredClientId) {
    res.status(503).json({
      error: 'Google Authentication is not yet configured. Use Firebase Google Sign-In or set GOOGLE_CLIENT_ID.',
    });
    return;
  }
  try {
    const verifyRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(parsed.data.idToken)}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!verifyRes.ok) {
      res.status(401).json({ error: 'Google token verification failed.' });
      return;
    }
    const claims = (await verifyRes.json()) as {
      aud?: string;
      email?: string;
      email_verified?: string | boolean;
      name?: string;
      picture?: string;
      exp?: string;
    };
    const isVerified = claims.email_verified === 'true' || claims.email_verified === true;
    if (!claims.email || !isVerified || claims.aud !== configuredClientId) {
      res.status(401).json({ error: 'Google token audience or email verification check failed.' });
      return;
    }
    if (claims.exp && Number(claims.exp) * 1000 < Date.now()) {
      res.status(401).json({ error: 'Google session token has expired. Please sign in again.' });
      return;
    }
    completeVerifiedExternalSignIn({
      email: claims.email.trim().toLowerCase(),
      name: claims.name || claims.email.split('@')[0] || 'User',
      picture: claims.picture || '',
      providerReason: 'google_oauth',
      req,
      res,
    });
  } catch {
    res.status(502).json({ error: 'Unable to contact Google verification service. Please try again.' });
  }
});

app.post('/api/auth/admin-unlock', authLimiter, (req, res) => {
  const parsed = z
    .object({
      email: z.string().email().max(160),
      credential: z.string().min(1).max(128),
      totpCode: z.string().max(12).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter the Super Admin Gmail and password or access code.' });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  if (email !== SUPER_ADMIN_EMAIL) {
    recordLoginAttempt({ email, success: false, reason: 'unauthorized_admin_email', req });
    res.status(403).json({ error: 'Access denied. Only the authorized Super Admin Gmail can unlock this panel.' });
    return;
  }
  const envAdminPass = process.env.ADMIN_PASSCODE?.trim() || '';
  const existing = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email) as (AuthUser & { password_hash: string }) | undefined;
  const envPassOk = Boolean(envAdminPass && timingSafeEquals(parsed.data.credential, envAdminPass));
  const dbPassOk = Boolean(existing && verifyPassword(parsed.data.credential, existing.password_hash));

  if (!envPassOk && !dbPassOk) {
    recordLoginAttempt({ userId: existing?.id, email, success: false, reason: 'invalid_admin_credential', req });
    res.status(401).json({ error: 'Invalid admin password or access code.' });
    return;
  }
  if (existing && (existing.suspended || existing.banned)) {
    res.status(403).json({ error: existing.banned ? 'This account has been banned.' : 'This account has been suspended.' });
    return;
  }
  if (existing && existing.two_factor_enabled && existing.two_factor_secret) {
    if (!parsed.data.totpCode) {
      res.json({ requiresTwoFactor: true, message: 'Enter your 6-digit authenticator code.' });
      return;
    }
    if (!verifyTotpCode(existing.two_factor_secret, parsed.data.totpCode)) {
      recordLoginAttempt({ userId: existing.id, email, success: false, reason: 'invalid_admin_2fa', req });
      res.status(401).json({ error: 'Invalid 2FA verification code.' });
      return;
    }
  }

  const now = new Date().toISOString();
  let targetId = existing?.id || '';
  if (existing) {
    if (existing.role !== 'admin') {
      db.prepare(`UPDATE users SET role = 'admin', admin_role = 'super_admin', email_verified = 1, kyc_status = 'verified', updated_at = ? WHERE id = ?`).run(now, existing.id);
    }
  } else {
    targetId = newId('usr');
    db.prepare(
      `INSERT INTO users (id, email, password_hash, name, role, admin_role, email_verified, kyc_status, created_at, updated_at)
       VALUES (?, ?, ?, 'Super Admin', 'admin', 'super_admin', 1, 'verified', ?, ?)`
    ).run(targetId, email, hashPassword(parsed.data.credential), now, now);
  }

  const adminUser = db.prepare(`SELECT * FROM users WHERE id = ?`).get(targetId) as unknown as AuthUser;
  const token = createSessionForUser(targetId, req);
  recordLoginAttempt({ userId: targetId, email, success: true, reason: 'admin_unlock', req });
  logAudit({ actorUserId: targetId, actorEmail: email, action: 'admin.unlocked', resourceType: 'session', resourceId: targetId, ipAddress: getClientIp(req) });
  res.json({ token, user: getPublicUser(adminUser), unlocked: true });
});

app.post('/api/auth/admin-claim', authLimiter, (req, res) => {
  const adminCount = (db.prepare(`SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'`).get() as { cnt: number }).cnt;
  if (adminCount > 0) {
    res.status(409).json({ error: 'A Super Admin account is already initialized.' });
    return;
  }
  const parsed = z
    .object({
      email: z.string().email().max(160),
      name: z.string().min(2).max(80),
      password: z.string().min(8).max(128),
      adminPasscode: z.string().max(128).optional().default(''),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email, name, and password (minimum 8 characters).' });
    return;
  }
  const envAdminPass = process.env.ADMIN_PASSCODE?.trim();
  if (envAdminPass && (!parsed.data.adminPasscode || !timingSafeEquals(parsed.data.adminPasscode, envAdminPass))) {
    res.status(403).json({ error: 'Valid server Admin Passcode is required to initialize the first Super Admin account.' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  if (db.prepare(`SELECT id FROM users WHERE email = ?`).get(email)) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }
  const now = new Date().toISOString();
  const id = newId('usr');
  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, role, admin_role, email_verified, kyc_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'admin', 'super_admin', 1, 'verified', ?, ?)`,
  ).run(id, email, hashPassword(parsed.data.password), parsed.data.name.trim(), now, now);

  const token = createSessionForUser(id, req);
  const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as unknown as AuthUser;
  recordLoginAttempt({ userId: id, email, success: true, reason: 'admin_claim', req });
  logAudit({ actorUserId: id, actorEmail: email, action: 'admin.claimed', resourceType: 'user', resourceId: id, ipAddress: getClientIp(req) });
  res.status(201).json({ token, user: getPublicUser(user) });
});

app.post('/api/auth/register', authLimiter, (req, res) => {
  const settings = getSetting<MarketplaceSettings>('marketplace', DEFAULT_MARKETPLACE_SETTINGS);
  if (!settings.allowNewRegistrations) {
    res.status(403).json({ error: 'New registrations are currently closed by the administrator.' });
    return;
  }
  const parsed = z
    .object({
      email: z.string().email().max(160),
      name: z.string().min(2).max(80),
      password: z.string().min(8).max(128),
      accountType: z.enum(['user', 'developer']).optional().default('user'),
      companyName: z.string().max(120).optional().default(''),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid email, name (2+ chars), and password (8+ chars).' });
    return;
  }
  if (parsed.data.accountType !== 'developer') {
    res.status(400).json({ error: 'Standard user accounts must sign in or register using Google Authentication.' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  if (db.prepare(`SELECT id FROM users WHERE email = ?`).get(email)) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }
  const now = new Date().toISOString();
  const id = newId('usr');
  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, role, email_verified, company_name, kyc_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
  ).run(
    id,
    email,
    hashPassword(parsed.data.password),
    parsed.data.name.trim(),
    parsed.data.accountType,
    parsed.data.companyName.trim(),
    parsed.data.accountType === 'developer' ? 'pending' : 'unverified',
    now,
    now,
  );
  const token = createSessionForUser(id, req);
  const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as unknown as AuthUser;
  recordLoginAttempt({ userId: id, email, success: true, reason: 'register', req });
  logAudit({ actorUserId: id, actorEmail: email, action: 'user.registered', resourceType: 'user', resourceId: id, details: { role: parsed.data.accountType }, ipAddress: getClientIp(req) });
  res.status(201).json({ token, user: getPublicUser(user) });
});

app.post('/api/auth/login', authLimiter, (req, res) => {
  const parsed = z
    .object({
      email: z.string().email().max(160),
      password: z.string().min(1).max(128),
      totpCode: z.string().max(12).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter your email and password.' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const envAdminPass = process.env.ADMIN_PASSCODE?.trim();
  const user = db.prepare(`SELECT * FROM users WHERE email = ?`).get(email) as (AuthUser & { password_hash: string }) | undefined;

  const envOverrideOk = Boolean(envAdminPass && user && user.role === 'admin' && timingSafeEquals(parsed.data.password, envAdminPass));
  if (!envOverrideOk && (!user || !verifyPassword(parsed.data.password, user.password_hash))) {
    recordLoginAttempt({ userId: user?.id, email, success: false, reason: 'invalid_credentials', req });
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  if (user!.suspended || user!.banned) {
    recordLoginAttempt({ userId: user!.id, email, success: false, reason: user!.banned ? 'banned' : 'suspended', req });
    res.status(403).json({ error: user!.banned ? 'This account has been banned.' : 'This account has been suspended.' });
    return;
  }
  if (user!.two_factor_enabled && user!.two_factor_secret) {
    if (!parsed.data.totpCode) {
      res.json({ requiresTwoFactor: true, message: 'Enter the 6-digit code from your authenticator app.' });
      return;
    }
    if (!verifyTotpCode(user!.two_factor_secret, parsed.data.totpCode)) {
      recordLoginAttempt({ userId: user!.id, email, success: false, reason: 'invalid_2fa', req });
      res.status(401).json({ error: 'Invalid 2FA verification code.' });
      return;
    }
  }
  const token = createSessionForUser(user!.id, req);
  recordLoginAttempt({ userId: user!.id, email, success: true, reason: 'login', req });
  logAudit({ actorUserId: user!.id, actorEmail: user!.email, action: 'user.login', resourceType: 'session', resourceId: user!.id, ipAddress: getClientIp(req) });
  res.json({ token, user: getPublicUser(user!) });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  if (req.sessionTokenHash) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(req.sessionTokenHash);
  }
  logAudit({ actorUserId: req.authUser?.id, actorEmail: req.authUser?.email, action: 'user.logout', resourceType: 'session', ipAddress: getClientIp(req) });
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: getPublicUser(req.authUser!) });
});

app.get('/api/auth/sessions', requireAuth, (req: AuthedRequest, res) => {
  const rows = db
    .prepare(`SELECT token_hash, ip_address, user_agent, created_at, last_seen_at, expires_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC`)
    .all(req.authUser!.id) as Record<string, unknown>[];
  res.json({
    sessions: rows.map((r) => ({
      sessionId: String(r.token_hash).slice(0, 16),
      tokenHash: String(r.token_hash),
      ipAddress: String(r.ip_address || ''),
      userAgent: String(r.user_agent || ''),
      createdAt: String(r.created_at),
      lastSeenAt: String(r.last_seen_at || r.created_at),
      expiresAt: String(r.expires_at),
      current: String(r.token_hash) === req.sessionTokenHash,
    })),
  });
});

app.delete('/api/auth/sessions/:tokenHash', requireAuth, (req: AuthedRequest, res) => {
  db.prepare(`DELETE FROM sessions WHERE token_hash = ? AND user_id = ?`).run(String(req.params.tokenHash), req.authUser!.id);
  res.json({ ok: true });
});

// TOTP 2FA setup & verification
app.post('/api/auth/2fa/setup', requireAuth, async (req: AuthedRequest, res) => {
  const secret = generateTotpSecret(20);
  const uri = buildOtpAuthUri(req.authUser!.email, secret, 'APPNOVA');
  db.prepare(`UPDATE users SET two_factor_secret = ?, updated_at = ? WHERE id = ?`).run(
    secret,
    new Date().toISOString(),
    req.authUser!.id,
  );
  const qrDataUrl = await QRCode.toDataURL(uri, { width: 200, margin: 2 });
  res.json({ secret, otpAuthUri: uri, qrDataUrl });
});

app.post('/api/auth/2fa/verify', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z.object({ code: z.string().min(6).max(12) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter the 6-digit authenticator code.' });
    return;
  }
  const user = db.prepare(`SELECT two_factor_secret FROM users WHERE id = ?`).get(req.authUser!.id) as { two_factor_secret: string };
  if (!user.two_factor_secret || !verifyTotpCode(user.two_factor_secret, parsed.data.code)) {
    res.status(400).json({ error: 'Verification code did not match. Try again.' });
    return;
  }
  db.prepare(`UPDATE users SET two_factor_enabled = 1, updated_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    req.authUser!.id,
  );
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'user.2fa_enabled', resourceType: 'user', resourceId: req.authUser!.id });
  const updated = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.authUser!.id) as unknown as AuthUser;
  res.json({ ok: true, user: getPublicUser(updated) });
});

app.post('/api/auth/2fa/disable', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z.object({ code: z.string().min(6).max(12) }).safeParse(req.body);
  const user = db.prepare(`SELECT two_factor_secret, two_factor_enabled FROM users WHERE id = ?`).get(req.authUser!.id) as {
    two_factor_secret: string;
    two_factor_enabled: number;
  };
  if (user.two_factor_enabled && (!parsed.success || !verifyTotpCode(user.two_factor_secret, parsed.data.code))) {
    res.status(400).json({ error: 'Enter a valid 2FA code to disable two-factor authentication.' });
    return;
  }
  db.prepare(`UPDATE users SET two_factor_enabled = 0, two_factor_secret = '', updated_at = ? WHERE id = ?`).run(
    new Date().toISOString(),
    req.authUser!.id,
  );
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'user.2fa_disabled', resourceType: 'user', resourceId: req.authUser!.id });
  const updated = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.authUser!.id) as unknown as AuthUser;
  res.json({ ok: true, user: getPublicUser(updated) });
});

app.post('/api/auth/forgot-password', authLimiter, (req, res) => {
  const parsed = z.object({ email: z.string().email().max(160) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const user = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email) as { id: string } | undefined;
  let previewToken: string | null = null;
  if (user) {
    const raw = generateOpaqueToken(16);
    const expires = new Date(Date.now() + 30 * 60_000).toISOString();
    db.prepare(`INSERT INTO password_resets (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)`).run(
      newId('rst'),
      user.id,
      hashToken(raw),
      expires,
    );
    if (!process.env.SMTP_HOST) previewToken = raw;
  }
  res.json({
    ok: true,
    message: 'If that account exists, a password reset code has been generated.',
    ...(previewToken ? { note: 'SMTP is not configured on this server; use this reset code directly.', resetCode: previewToken } : {}),
  });
});

app.post('/api/auth/reset-password', authLimiter, (req, res) => {
  const parsed = z
    .object({ resetCode: z.string().min(6).max(128), newPassword: z.string().min(8).max(128) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide the reset code and a new password (8+ chars).' });
    return;
  }
  const row = db
    .prepare(`SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL`)
    .get(hashToken(parsed.data.resetCode.trim())) as { id: string; user_id: string; expires_at: string } | undefined;
  if (!row || new Date(row.expires_at).getTime() <= Date.now()) {
    res.status(400).json({ error: 'Reset code is invalid or expired.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(
    hashPassword(parsed.data.newPassword),
    now,
    row.user_id,
  );
  db.prepare(`UPDATE password_resets SET used_at = ? WHERE id = ?`).run(now, row.id);
  db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(row.user_id);
  logAudit({ actorUserId: row.user_id, action: 'user.password_reset', resourceType: 'user', resourceId: row.user_id });
  res.json({ ok: true, message: 'Password updated. Please sign in again.' });
});

// =========================================================================
// PUBLIC MARKETPLACE & REAL VISITOR TRACKING
// =========================================================================
app.get('/api/marketplace/home', (req, res) => {
  // Record real page visit (deduplicated per IP+UA+day)
  const ip = getClientIp(req);
  const ua = String(req.headers['user-agent'] || '');
  const visitorKey = hashToken(`${ip}:${ua}:${new Date().toISOString().slice(0, 10)}`).slice(0, 20);
  const seenToday = db.prepare(`SELECT 1 FROM page_visits WHERE visitor_key = ? LIMIT 1`).get(visitorKey);
  if (!seenToday) {
    db.prepare(
      `INSERT INTO page_visits (id, visitor_key, path, country, device_type, referrer, created_at) VALUES (?, ?, '/', 'Global', ?, ?, ?)`,
    ).run(newId('vis'), visitorKey, parseDeviceType(ua), String(req.headers.referer || '').slice(0, 200), new Date().toISOString());
  }

  const allPublished = db
    .prepare(`${APP_SELECT_JOIN} WHERE a.status = 'published' ORDER BY a.trending_score DESC, a.published_at DESC`)
    .all() as Record<string, unknown>[];
  const apps = allPublished.map(formatAppSummary);
  const onlyApps = apps.filter((a) => a.appType === 'app');
  const onlyGames = apps.filter((a) => a.appType === 'game');

  const news = db.prepare(`SELECT * FROM news_articles ORDER BY published_at DESC LIMIT 6`).all() as Record<string, unknown>[];
  const collectionsRaw = db.prepare(`SELECT * FROM collections WHERE active = 1`).all() as Record<string, unknown>[];
  const collections = collectionsRaw
    .map((c) => {
      const ids = safeJsonParse<string[]>(c.app_ids_json, []);
      return {
        id: String(c.id),
        slug: String(c.slug),
        title: String(c.title),
        subtitle: String(c.subtitle),
        apps: ids.map((id) => apps.find((a) => a.id === id)).filter(Boolean),
      };
    })
    .filter((c) => c.apps.length > 0);

  const ads = db.prepare(`SELECT * FROM advertisements WHERE active = 1`).all() as Record<string, unknown>[];
  const stats = {
    publishedApps: onlyApps.length,
    publishedGames: onlyGames.length,
    totalDownloads: apps.reduce((acc, a) => acc + a.downloadCount, 0),
    totalReviews: (db.prepare(`SELECT COUNT(*) as cnt FROM reviews`).get() as { cnt: number }).cnt,
    verifiedDevelopers: (
      db.prepare(`SELECT COUNT(*) as cnt FROM users WHERE role = 'developer' AND kyc_status = 'verified' AND suspended = 0 AND banned = 0`).get() as { cnt: number }
    ).cnt,
  };

  const devMap = new Map<string, { name: string; appCount: number; downloads: number; avgRating: number }>();
  for (const a of apps) {
    const cur = devMap.get(a.developerName) || { name: a.developerName, appCount: 0, downloads: 0, avgRating: 0 };
    cur.avgRating = (cur.avgRating * cur.appCount + a.ratingAvg) / (cur.appCount + 1);
    cur.appCount += 1;
    cur.downloads += a.downloadCount;
    devMap.set(a.developerName, cur);
  }
  const popularDevelopers = Array.from(devMap.values())
    .sort((a, b) => b.appCount - a.appCount || b.downloads - a.downloads)
    .slice(0, 6);

  const categoryCounts = new Map<string, number>();
  for (const a of apps) {
    categoryCounts.set(a.category, (categoryCounts.get(a.category) || 0) + 1);
  }

  res.json({
    featured: apps.filter((a) => a.featured).slice(0, 5),
    trending: [...apps].sort((a, b) => b.trendingScore - a.trendingScore).slice(0, 6),
    popular: [...apps].sort((a, b) => b.downloadCount - a.downloadCount || b.trendingScore - a.trendingScore).slice(0, 6),
    topDownloaded: [...apps].sort((a, b) => b.downloadCount - a.downloadCount).slice(0, 6),
    latest: [...apps].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6),
    recentlyUpdated: [...apps].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 6),
    popularGames: onlyGames.slice(0, 4),
    trendingGames: [...onlyGames].sort((a, b) => b.trendingScore - a.trendingScore).slice(0, 4),
    newGames: [...onlyGames].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 4),
    recommended: onlyApps.filter((a) => a.editorsChoice || a.recommendedFlag || a.ratingAvg >= 4.5).slice(0, 6),
    editorsChoice: apps.filter((a) => a.editorsChoice).slice(0, 4),
    mostRated: [...apps].sort((a, b) => b.ratingAvg - a.ratingAvg || b.ratingCount - a.ratingCount).slice(0, 6),
    categories: Array.from(categoryCounts.entries()).map(([name, count]) => ({ name, count })),
    collections,
    news: news.map((n) => ({
      id: String(n.id),
      slug: String(n.slug),
      title: String(n.title),
      category: String(n.category),
      summary: String(n.summary),
      body: String(n.body),
      author: String(n.author),
      readTimeMin: Number(n.read_time_min || 4),
      publishedAt: String(n.published_at),
    })),
    popularDevelopers,
    stats,
    ads: ads.map((ad) => ({
      id: String(ad.id),
      title: String(ad.title),
      subtitle: String(ad.subtitle || ''),
      placement: String(ad.placement),
      targetUrl: String(ad.target_url),
      ctaLabel: String(ad.cta_label || 'Learn more'),
    })),
  });
});

app.get('/api/apps', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const type = String(req.query.type || '').trim();
  const category = String(req.query.category || '').trim();
  const format = String(req.query.format || '').trim().toUpperCase();
  const minRating = Number(req.query.minRating || 0);
  const maxSizeMb = Number(req.query.maxSizeMb || 0);
  const sort = String(req.query.sort || 'trending');

  const conditions = [`a.status = 'published'`];
  const params: (string | number)[] = [];

  if (q) {
    const like = `%${q}%`;
    conditions.push(`(LOWER(a.name) LIKE ? OR LOWER(a.developer_name) LIKE ? OR LOWER(a.package_name) LIKE ? OR LOWER(a.category) LIKE ? OR LOWER(COALESCE(v.version_name,'')) LIKE ? OR LOWER(a.tags_json) LIKE ?)`);
    params.push(like, like, like, like, like, like);
  }
  if (type === 'app' || type === 'game') {
    conditions.push(`a.app_type = ?`);
    params.push(type);
  }
  if (category && category !== 'All') {
    conditions.push(`a.category = ?`);
    params.push(category);
  }
  if (format === 'APK' || format === 'XAPK') {
    conditions.push(`v.format = ?`);
    params.push(format);
  }
  if (minRating > 0) {
    conditions.push(`a.rating_avg >= ?`);
    params.push(minRating);
  }
  if (maxSizeMb > 0) {
    conditions.push(`COALESCE(v.file_size_bytes, 0) <= ?`);
    params.push(maxSizeMb * 1024 * 1024);
  }

  let orderBy = 'a.trending_score DESC, a.download_count DESC';
  if (sort === 'downloads') orderBy = 'a.download_count DESC, a.trending_score DESC';
  else if (sort === 'rating') orderBy = 'a.rating_avg DESC, a.rating_count DESC';
  else if (sort === 'latest') orderBy = 'a.updated_at DESC';
  else if (sort === 'name') orderBy = 'a.name ASC';

  const rows = db
    .prepare(`${APP_SELECT_JOIN} WHERE ${conditions.join(' AND ')} ORDER BY ${orderBy} LIMIT 100`)
    .all(...params) as Record<string, unknown>[];

  // Dynamic keywords strictly from real published apps
  const tagCounts = new Map<string, number>();
  for (const r of rows) {
    for (const tag of safeJsonParse<string[]>(r.tags_json, [])) {
      tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1);
    }
  }
  const popularKeywords = Array.from(tagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 7)
    .map(([k]) => k);

  res.json({ apps: rows.map(formatAppSummary), popularKeywords });
});

app.get('/api/search/autocomplete', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (!q) {
    const trendingRows = db
      .prepare(`SELECT name FROM apps WHERE status = 'published' ORDER BY trending_score DESC LIMIT 6`)
      .all() as Array<{ name: string }>;
    res.json({ suggestions: [], trendingKeywords: trendingRows.map((r) => r.name) });
    return;
  }
  const like = `%${q}%`;
  const rows = db
    .prepare(
      `SELECT id, slug, name, category, developer_name, app_type, icon_url, package_name
       FROM apps WHERE status = 'published'
       AND (LOWER(name) LIKE ? OR LOWER(developer_name) LIKE ? OR LOWER(package_name) LIKE ? OR LOWER(category) LIKE ?)
       ORDER BY trending_score DESC LIMIT 7`,
    )
    .all(like, like, like, like) as Record<string, unknown>[];

  res.json({
    suggestions: rows.map((r) => ({
      id: String(r.id),
      slug: String(r.slug),
      name: String(r.name),
      category: String(r.category),
      developerName: String(r.developer_name),
      appType: String(r.app_type),
      iconUrl: String(r.icon_url || ''),
      packageName: String(r.package_name),
    })),
    trendingKeywords: [],
  });
});

// Gemini AI Recommendation Engine (strictly real published catalog)
app.post('/api/recommendations', async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      mode: z.enum(['personalized', 'similar', 'alternatives', 'games']).optional().default('personalized'),
      currentAppSlug: z.string().max(100).optional(),
    })
    .safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid recommendation request.' });
    return;
  }
  const authUser = hydrateSession(req);
  let userCategories: string[] = [];
  if (authUser) {
    const favCats = db
      .prepare(
        `SELECT DISTINCT a.category FROM favorites f INNER JOIN apps a ON a.id = f.app_id WHERE f.user_id = ? LIMIT 5`,
      )
      .all(authUser.id) as Array<{ category: string }>;
    userCategories = favCats.map((r) => r.category);
  }

  let currentApp: Record<string, unknown> | undefined;
  if (parsed.data.currentAppSlug) {
    currentApp = db
      .prepare(`SELECT * FROM apps WHERE slug = ? AND status = 'published'`)
      .get(parsed.data.currentAppSlug) as Record<string, unknown> | undefined;
  }

  const publishedRows = db
    .prepare(
      `${APP_SELECT_JOIN} WHERE a.status = 'published' ${parsed.data.mode === 'games' ? "AND a.app_type = 'game'" : ''} ${currentApp ? 'AND a.id != ?' : ''} ORDER BY a.trending_score DESC LIMIT 40`,
    )
    .all(...(currentApp ? [String(currentApp.id)] : [])) as Record<string, unknown>[];

  const catalog = publishedRows.map((r) => ({
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name),
    category: String(r.category),
    appType: r.app_type as 'app' | 'game',
    shortDescription: String(r.short_description),
    tags: safeJsonParse<string[]>(r.tags_json, []),
  }));

  const aiResult = await generateAiRecommendations({
    catalog,
    context: {
      mode: parsed.data.mode,
      currentAppName: currentApp ? String(currentApp.name) : undefined,
      currentCategory: currentApp ? String(currentApp.category) : undefined,
      userCategories,
    },
  });

  const appBySlug = new Map(publishedRows.map((r) => [String(r.slug), formatAppSummary(r)]));
  const items = aiResult.recommendations
    .map((rec) => {
      const appItem = appBySlug.get(rec.slug);
      return appItem ? { ...appItem, recommendationReason: rec.reason } : null;
    })
    .filter(Boolean);

  res.json({
    usedAi: aiResult.usedAi,
    model: aiResult.model,
    note: aiResult.note,
    items,
  });
});

app.get('/api/apps/:slug', (req: AuthedRequest, res) => {
  const slug = String(req.params.slug || '').trim();
  const row = db
    .prepare(`${APP_SELECT_JOIN} WHERE a.slug = ? AND a.status = 'published'`)
    .get(slug) as Record<string, unknown> | undefined;
  if (!row) {
    res.status(404).json({ error: 'App not found or not currently published.' });
    return;
  }
  const appId = String(row.id);
  db.prepare(`UPDATE apps SET view_count = view_count + 1 WHERE id = ?`).run(appId);

  const authUser = hydrateSession(req);
  if (authUser) {
    db.prepare(
      `INSERT INTO recently_viewed (user_id, app_id, viewed_at) VALUES (?, ?, ?)
       ON CONFLICT(user_id, app_id) DO UPDATE SET viewed_at = excluded.viewed_at`,
    ).run(authUser.id, appId, new Date().toISOString());
  }

  const versions = (
    db.prepare(`SELECT * FROM app_versions WHERE app_id = ? ORDER BY version_code DESC`).all(appId) as Record<string, unknown>[]
  ).map(formatVersion);

  const mirrorsByVersion: Record<string, Array<{ id: string; label: string; region: string; url: string; protocol: string }>> = {};
  for (const v of versions) {
    const mRows = db
      .prepare(`SELECT * FROM download_mirrors WHERE version_id = ? AND active = 1`)
      .all(v.id) as Record<string, unknown>[];
    mirrorsByVersion[v.id] = mRows.map((m) => ({
      id: String(m.id),
      label: String(m.label),
      region: String(m.region),
      url: String(m.url),
      protocol: String(m.protocol),
    }));
  }

  const reviews = (
    db.prepare(`SELECT id, app_id, user_name, rating, title, body, helpful_count, created_at FROM reviews WHERE app_id = ? AND spam_flagged = 0 ORDER BY created_at DESC LIMIT 50`).all(appId) as Record<string, unknown>[]
  ).map((r) => ({
    id: String(r.id),
    userName: String(r.user_name),
    rating: Number(r.rating),
    title: String(r.title),
    body: String(r.body),
    helpfulCount: Number(r.helpful_count || 0),
    createdAt: String(r.created_at),
  }));

  const similar = (
    db
      .prepare(
        `${APP_SELECT_JOIN} WHERE a.status = 'published' AND a.id != ? AND (a.category = ? OR a.app_type = ?) ORDER BY (a.category = ?) DESC, a.trending_score DESC LIMIT 4`,
      )
      .all(appId, String(row.category), String(row.app_type), String(row.category)) as Record<string, unknown>[]
  ).map(formatAppSummary);

  const relatedGames = (
    db
      .prepare(`${APP_SELECT_JOIN} WHERE a.status = 'published' AND a.app_type = 'game' AND a.id != ? ORDER BY a.trending_score DESC LIMIT 4`)
      .all(appId) as Record<string, unknown>[]
  ).map(formatAppSummary);

  res.json({
    app: { ...formatAppSummary(row), viewCount: Number(row.view_count || 0) + 1 },
    versions,
    mirrorsByVersion,
    reviews,
    similar,
    relatedGames,
  });
});

app.get('/api/apps/:slug/qr', async (req, res) => {
  const slug = String(req.params.slug || '').trim();
  const row = db.prepare(`SELECT slug, name FROM apps WHERE slug = ? AND status = 'published'`).get(slug) as
    | { slug: string; name: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'App not found.' });
    return;
  }
  const base = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
  const targetUrl = `${base}/#/app/${encodeURIComponent(row.slug)}`;
  try {
    const dataUrl = await QRCode.toDataURL(targetUrl, { width: 220, margin: 2, color: { dark: '#0F172A', light: '#FFFFFF' } });
    res.json({ dataUrl, targetUrl });
  } catch {
    res.status(500).json({ error: 'Could not generate QR code.' });
  }
});

// Expiring HMAC-signed download ticket + real streaming download with integrity & analytics
app.post('/api/downloads/:versionId/ticket', downloadLimiter, (req: AuthedRequest, res) => {
  const versionId = String(req.params.versionId || '');
  const mirror = String(req.body?.mirror || 'origin').slice(0, 32);
  const ver = db
    .prepare(
      `SELECT v.id, v.app_id, v.quarantined, v.file_path, v.sha256, a.status as app_status
       FROM app_versions v INNER JOIN apps a ON a.id = v.app_id WHERE v.id = ?`,
    )
    .get(versionId) as { id: string; app_id: string; quarantined: number; file_path: string; sha256: string; app_status: string } | undefined;
  if (!ver || ver.app_status !== 'published' || ver.quarantined || !ver.file_path) {
    res.status(404).json({ error: 'Package is unavailable for public download.' });
    return;
  }
  const exp = Math.floor(Date.now() / 1000) + 15 * 60; // 15-minute signed URL
  const sig = signDownloadToken(versionId, exp, mirror);
  const authUser = hydrateSession(req);
  const ua = String(req.headers['user-agent'] || '').slice(0, 180);
  const sessionKey = hashToken(`${getClientIp(req)}:${ua}:${versionId}:${new Date().toISOString().slice(0, 10)}`).slice(0, 20);

  db.prepare(
    `INSERT INTO downloads (
      id, user_id, app_id, version_id, session_key, country, device_info, browser_info,
      android_version, referrer, mirror, bytes_transferred, status, created_at
    ) VALUES (?, ?, ?, ?, ?, 'Global', ?, ?, ?, ?, ?, 0, 'requested', ?)`,
  ).run(
    newId('dl'),
    authUser?.id ?? null,
    ver.app_id,
    versionId,
    sessionKey,
    parseDeviceType(ua),
    parseBrowserName(ua),
    (ua.match(/Android\s+\d+(?:\.\d+)?/i)?.[0]) || 'Desktop',
    String(req.headers.referer || '').slice(0, 160),
    mirror,
    new Date().toISOString(),
  );

  res.json({
    url: `/api/downloads/${encodeURIComponent(versionId)}/file?exp=${exp}&sig=${encodeURIComponent(sig)}&mirror=${encodeURIComponent(mirror)}`,
    expiresAt: new Date(exp * 1000).toISOString(),
    sha256: ver.sha256,
  });
});

app.get('/api/downloads/:versionId/file', downloadLimiter, (req: AuthedRequest, res) => {
  const versionId = String(req.params.versionId || '');
  const mirror = String(req.query.mirror || 'origin').slice(0, 32);
  const exp = Number(req.query.exp || 0);
  const sig = String(req.query.sig || '');

  // If signed params are provided, strictly verify expiry and signature
  if (sig || exp) {
    if (!verifyDownloadToken(versionId, exp, sig, mirror)) {
      res.status(403).json({ error: 'Download link expired or invalid. Request a fresh download link.' });
      return;
    }
  }

  const ver = db
    .prepare(
      `SELECT v.*, a.slug, a.status as app_status
       FROM app_versions v INNER JOIN apps a ON a.id = v.app_id WHERE v.id = ?`,
    )
    .get(versionId) as (Record<string, unknown> & { slug: string; app_status: string }) | undefined;

  if (!ver || ver.app_status !== 'published' || ver.quarantined) {
    res.status(404).json({ error: 'Downloadable package not found or quarantined.' });
    return;
  }
  const filePathRel = String(ver.file_path || '');
  if (!filePathRel) {
    res.status(404).json({ error: 'No package file attached to this version.' });
    return;
  }
  let absPath: string;
  try {
    absPath = resolveSafePath(PACKAGES_DIR, filePathRel);
  } catch {
    res.status(400).json({ error: 'Invalid package path.' });
    return;
  }
  if (!fs.existsSync(absPath)) {
    db.prepare(
      `INSERT INTO downloads (id, app_id, version_id, mirror, status, error_message, created_at)
       VALUES (?, ?, ?, ?, 'failed', 'File missing on storage', ?)`,
    ).run(newId('dl'), String(ver.app_id), versionId, mirror, new Date().toISOString());
    res.status(404).json({ error: 'Package archive is missing from storage.' });
    return;
  }

  const stat = fs.statSync(absPath);
  const authUser = hydrateSession(req);
  const ua = String(req.headers['user-agent'] || '').slice(0, 180);
  const sessionKey = hashToken(`${getClientIp(req)}:${ua}:${versionId}:${new Date().toISOString().slice(0, 10)}`).slice(0, 20);
  const alreadyCountedToday = db
    .prepare(`SELECT 1 FROM downloads WHERE session_key = ? AND status = 'completed' LIMIT 1`)
    .get(sessionKey);

  db.prepare(
    `INSERT INTO downloads (
      id, user_id, app_id, version_id, session_key, country, device_info, browser_info,
      android_version, referrer, mirror, bytes_transferred, status, created_at
    ) VALUES (?, ?, ?, ?, ?, 'Global', ?, ?, ?, ?, ?, ?, 'completed', ?)`,
  ).run(
    newId('dl'),
    authUser?.id ?? null,
    String(ver.app_id),
    versionId,
    sessionKey,
    parseDeviceType(ua),
    parseBrowserName(ua),
    (ua.match(/Android\s+\d+(?:\.\d+)?/i)?.[0]) || 'Desktop',
    String(req.headers.referer || '').slice(0, 160),
    mirror,
    stat.size,
    new Date().toISOString(),
  );
  db.prepare(`UPDATE app_versions SET download_count = download_count + 1 WHERE id = ?`).run(versionId);
  db.prepare(
    `UPDATE apps SET download_count = download_count + 1, unique_download_count = unique_download_count + ? WHERE id = ?`,
  ).run(alreadyCountedToday ? 0 : 1, String(ver.app_id));

  const downloadName = sanitizeFilename(`${ver.slug}-${ver.version_name}.${String(ver.format).toLowerCase()}`);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('X-Checksum-SHA256', String(ver.sha256 || ''));
  res.setHeader('X-Scan-Status', String(ver.scan_status || 'pending'));
  fs.createReadStream(absPath).pipe(res);
});

app.post('/api/newsletter', writeLimiter, (req, res) => {
  const parsed = z.object({ email: z.string().email().max(160) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  db.prepare(`INSERT OR IGNORE INTO newsletter_subscribers (id, email, created_at) VALUES (?, ?, ?)`).run(
    newId('sub'),
    parsed.data.email.toLowerCase(),
    new Date().toISOString(),
  );
  res.json({ ok: true, message: 'Subscribed to APPNOVA release updates.' });
});

app.post('/api/reports', writeLimiter, (req: AuthedRequest, res) => {
  const authUser = hydrateSession(req);
  const parsed = z
    .object({
      appId: z.string().max(64).optional().nullable(),
      reportType: z.enum(['fake_app', 'malware', 'broken_link', 'dmca', 'feedback']),
      subject: z.string().min(3).max(160),
      details: z.string().min(8).max(4000),
      contactEmail: z.string().email().max(160).optional().or(z.literal('')),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Complete the subject and details fields (8+ chars).' });
    return;
  }
  const id = newId('rpt');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO reports (id, reporter_user_id, app_id, report_type, subject, details, contact_email, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
  ).run(
    id,
    authUser?.id ?? null,
    parsed.data.appId || null,
    parsed.data.reportType,
    parsed.data.subject.trim(),
    parsed.data.details.trim(),
    parsed.data.contactEmail || authUser?.email || '',
    now,
    now,
  );
  logAudit({ actorUserId: authUser?.id, actorEmail: authUser?.email || parsed.data.contactEmail || 'visitor', action: 'report.submitted', resourceType: 'report', resourceId: id, details: { reportType: parsed.data.reportType } });
  res.status(201).json({ ok: true, id });
});

// =========================================================================
// REGISTERED USER PANEL ROUTES
// =========================================================================
app.get('/api/user/dashboard', requireAuth, (req: AuthedRequest, res) => {
  const uid = req.authUser!.id;
  const downloads = db
    .prepare(
      `SELECT d.id, d.created_at, d.bytes_transferred, d.android_version, d.status, a.name, a.slug, a.icon_url, a.category, v.version_name, v.format, v.sha256
       FROM downloads d INNER JOIN apps a ON a.id = d.app_id INNER JOIN app_versions v ON v.id = d.version_id
       WHERE d.user_id = ? ORDER BY d.created_at DESC LIMIT 50`,
    )
    .all(uid) as Record<string, unknown>[];

  const favoritesRows = db
    .prepare(
      `SELECT f.list_type, f.created_at as saved_at, a.*, v.version_name, v.version_code, v.format, v.file_size_bytes, v.min_sdk, v.target_sdk, v.supported_android, v.scan_status, v.risk_score, v.quarantined
       FROM favorites f INNER JOIN apps a ON a.id = f.app_id LEFT JOIN app_versions v ON v.id = a.latest_version_id
       WHERE f.user_id = ? AND a.status = 'published' ORDER BY f.created_at DESC`,
    )
    .all(uid) as Record<string, unknown>[];

  const reviews = db
    .prepare(
      `SELECT r.id, r.app_id, r.rating, r.title, r.body, r.created_at, a.name as app_name, a.slug as app_slug
       FROM reviews r INNER JOIN apps a ON a.id = r.app_id WHERE r.user_id = ? ORDER BY r.created_at DESC`,
    )
    .all(uid) as Record<string, unknown>[];

  const followed = db
    .prepare(`SELECT developer_key, developer_name, created_at FROM followed_developers WHERE user_id = ? ORDER BY created_at DESC`)
    .all(uid) as Record<string, unknown>[];

  const recentlyViewed = db
    .prepare(
      `SELECT rv.viewed_at, a.*, v.version_name, v.version_code, v.format, v.file_size_bytes, v.min_sdk, v.target_sdk, v.supported_android, v.scan_status, v.risk_score, v.quarantined
       FROM recently_viewed rv INNER JOIN apps a ON a.id = rv.app_id LEFT JOIN app_versions v ON v.id = a.latest_version_id
       WHERE rv.user_id = ? AND a.status = 'published' ORDER BY rv.viewed_at DESC LIMIT 12`,
    )
    .all(uid) as Record<string, unknown>[];

  const notifications = db
    .prepare(`SELECT id, type, title, message, read_flag, link_target, created_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`)
    .all(uid) as Record<string, unknown>[];

  const tickets = db.prepare(`SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`).all(uid);

  const favCategories = Array.from(new Set(favoritesRows.map((r) => String(r.category))));
  const recommended = (
    db.prepare(`${APP_SELECT_JOIN} WHERE a.status = 'published' ORDER BY a.rating_avg DESC, a.trending_score DESC LIMIT 6`).all() as Record<string, unknown>[]
  )
    .map(formatAppSummary)
    .filter((a) => favCategories.length === 0 || favCategories.includes(a.category))
    .slice(0, 4);

  res.json({
    user: getPublicUser(req.authUser!),
    downloads: downloads.map((d) => ({
      id: String(d.id),
      appName: String(d.name),
      appSlug: String(d.slug),
      iconUrl: String(d.icon_url || ''),
      category: String(d.category),
      versionName: String(d.version_name),
      format: String(d.format),
      sha256: String(d.sha256 || ''),
      bytesTransferred: Number(d.bytes_transferred || 0),
      androidVersion: String(d.android_version || ''),
      status: String(d.status || 'completed'),
      createdAt: String(d.created_at),
    })),
    favorites: favoritesRows.map((r) => ({ listType: String(r.list_type), savedAt: String(r.saved_at), app: formatAppSummary(r) })),
    reviews: reviews.map((r) => ({
      id: String(r.id),
      appId: String(r.app_id),
      appName: String(r.app_name),
      appSlug: String(r.app_slug),
      rating: Number(r.rating),
      title: String(r.title),
      body: String(r.body),
      createdAt: String(r.created_at),
    })),
    followedDevelopers: followed.map((f) => ({
      developerKey: String(f.developer_key),
      developerName: String(f.developer_name),
      createdAt: String(f.created_at),
    })),
    recentlyViewed: recentlyViewed.map(formatAppSummary),
    notifications: notifications.map((n) => ({
      id: String(n.id),
      type: String(n.type),
      title: String(n.title),
      message: String(n.message),
      read: Boolean(n.read_flag),
      linkTarget: String(n.link_target || ''),
      createdAt: String(n.created_at),
    })),
    tickets,
    recommended,
  });
});

app.patch('/api/user/profile', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      name: z.string().min(2).max(80).optional(),
      bio: z.string().max(500).optional(),
      companyName: z.string().max(120).optional(),
      website: z.string().max(200).optional(),
      avatarUrl: z.string().max(300).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update fields.' });
    return;
  }
  const u = req.authUser!;
  db.prepare(`UPDATE users SET name = ?, bio = ?, company_name = ?, website = ?, avatar_url = ?, updated_at = ? WHERE id = ?`).run(
    parsed.data.name?.trim() || u.name,
    parsed.data.bio ?? u.bio,
    parsed.data.companyName ?? u.company_name,
    parsed.data.website !== undefined ? safeExternalUrl(parsed.data.website) : u.website,
    parsed.data.avatarUrl !== undefined ? safeExternalUrl(parsed.data.avatarUrl) : u.avatar_url,
    new Date().toISOString(),
    u.id,
  );
  const updated = db.prepare(`SELECT * FROM users WHERE id = ?`).get(u.id) as unknown as AuthUser;
  res.json({ user: getPublicUser(updated) });
});

app.post('/api/user/change-password', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z.object({ currentPassword: z.string().min(1).max(128), newPassword: z.string().min(8).max(128) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide current password and new password (8+ chars).' });
    return;
  }
  const row = db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(req.authUser!.id) as { password_hash: string };
  if (!verifyPassword(parsed.data.currentPassword, row.password_hash)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }
  db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(
    hashPassword(parsed.data.newPassword),
    new Date().toISOString(),
    req.authUser!.id,
  );
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'user.password_changed', resourceType: 'user', resourceId: req.authUser!.id });
  res.json({ ok: true });
});

app.post('/api/user/favorites', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z.object({ appId: z.string().min(1).max(80), listType: z.enum(['favorite', 'wishlist', 'saved']).optional().default('favorite') }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid favorite request.' });
    return;
  }
  const uid = req.authUser!.id;
  const existing = db.prepare(`SELECT 1 FROM favorites WHERE user_id = ? AND app_id = ? AND list_type = ?`).get(uid, parsed.data.appId, parsed.data.listType);
  if (existing) {
    db.prepare(`DELETE FROM favorites WHERE user_id = ? AND app_id = ? AND list_type = ?`).run(uid, parsed.data.appId, parsed.data.listType);
    res.json({ saved: false });
    return;
  }
  db.prepare(`INSERT INTO favorites (user_id, app_id, list_type, created_at) VALUES (?, ?, ?, ?)`).run(uid, parsed.data.appId, parsed.data.listType, new Date().toISOString());
  res.json({ saved: true });
});

app.post('/api/user/follow-developer', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z.object({ developerName: z.string().min(1).max(120) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Developer name is required.' });
    return;
  }
  const uid = req.authUser!.id;
  const devKey = slugify(parsed.data.developerName);
  const existing = db.prepare(`SELECT 1 FROM followed_developers WHERE user_id = ? AND developer_key = ?`).get(uid, devKey);
  if (existing) {
    db.prepare(`DELETE FROM followed_developers WHERE user_id = ? AND developer_key = ?`).run(uid, devKey);
    res.json({ following: false });
    return;
  }
  db.prepare(`INSERT INTO followed_developers (user_id, developer_key, developer_name, created_at) VALUES (?, ?, ?, ?)`).run(uid, devKey, parsed.data.developerName.trim(), new Date().toISOString());
  res.json({ following: true });
});

app.post('/api/user/reviews', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z
    .object({ appId: z.string().min(1).max(80), rating: z.number().int().min(1).max(5), title: z.string().max(120).optional().default(''), body: z.string().min(4).max(2000) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a rating (1-5) and review text (4+ chars).' });
    return;
  }
  if (!db.prepare(`SELECT id FROM apps WHERE id = ? AND status = 'published'`).get(parsed.data.appId)) {
    res.status(404).json({ error: 'App not found.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO reviews (id, app_id, user_id, user_name, rating, title, body, helpful_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(app_id, user_id) DO UPDATE SET rating = excluded.rating, title = excluded.title, body = excluded.body, updated_at = excluded.updated_at`,
  ).run(newId('rev'), parsed.data.appId, req.authUser!.id, req.authUser!.name, parsed.data.rating, parsed.data.title.trim(), parsed.data.body.trim(), now, now);
  recomputeAppRating(parsed.data.appId);
  res.status(201).json({ ok: true });
});

app.post('/api/user/notifications/mark-read', requireAuth, (req: AuthedRequest, res) => {
  db.prepare(`UPDATE notifications SET read_flag = 1 WHERE user_id = ?`).run(req.authUser!.id);
  res.json({ ok: true });
});

app.post('/api/user/tickets', requireAuth, (req: AuthedRequest, res) => {
  const parsed = z
    .object({ subject: z.string().min(3).max(160), category: z.string().min(2).max(60), priority: z.enum(['low', 'normal', 'high']).optional().default('normal'), message: z.string().min(8).max(4000) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide subject, category, and message (8+ chars).' });
    return;
  }
  const now = new Date().toISOString();
  const id = newId('tkt');
  db.prepare(
    `INSERT INTO support_tickets (id, user_id, subject, category, priority, message, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
  ).run(id, req.authUser!.id, parsed.data.subject.trim(), parsed.data.category, parsed.data.priority, parsed.data.message.trim(), now, now);
  res.status(201).json({ ok: true, id });
});

app.post('/api/user/upgrade-developer', requireAuth, (_req: AuthedRequest, res) => {
  res.status(403).json({
    error: 'Developer accounts must register separately with Gmail and password inside the Developer Console Portal.',
  });
});

app.delete('/api/user/account', requireAuth, (req: AuthedRequest, res) => {
  db.prepare(`DELETE FROM users WHERE id = ?`).run(req.authUser!.id);
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'user.account_deleted', resourceType: 'user', resourceId: req.authUser!.id });
  res.json({ ok: true });
});

// =========================================================================
// DEVELOPER CONSOLE & REAL SECURITY SCANNING ROUTES
// =========================================================================
app.get('/api/dev/overview', requireRole('developer', 'admin'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const isAdmin = user.role === 'admin';
  const myApps = (
    isAdmin
      ? db.prepare(`${APP_SELECT_JOIN} ORDER BY a.updated_at DESC`).all()
      : db.prepare(`${APP_SELECT_JOIN} WHERE a.developer_id = ? ORDER BY a.updated_at DESC`).all(user.id)
  ) as Record<string, unknown>[];

  const mappedApps = myApps.map(formatAppSummary);
  const uploads = db
    .prepare(`SELECT id, filename, format, total_size, uploaded_bytes, status, sha256, error_message, created_at FROM upload_sessions WHERE developer_id = ? ORDER BY created_at DESC LIMIT 20`)
    .all(user.id);

  const appIds = mappedApps.map((a) => a.id);
  const downloadSeries: Array<{ day: string; downloads: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const key = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    let cnt = 0;
    if (appIds.length > 0) {
      const ph = appIds.map(() => '?').join(',');
      cnt = (db.prepare(`SELECT COUNT(*) as cnt FROM downloads WHERE app_id IN (${ph}) AND status = 'completed' AND substr(created_at, 1, 10) = ?`).get(...appIds, key) as { cnt: number }).cnt;
    }
    downloadSeries.push({ day: key.slice(5), downloads: cnt });
  }

  const totalViews = mappedApps.reduce((acc, a) => acc + a.viewCount, 0);
  const totalDownloads = mappedApps.reduce((acc, a) => acc + a.downloadCount, 0);

  res.json({
    apps: mappedApps,
    uploads,
    analytics: {
      published: mappedApps.filter((a) => a.status === 'published').length,
      pending: mappedApps.filter((a) => a.status === 'pending').length,
      drafts: mappedApps.filter((a) => a.status === 'draft').length,
      rejected: mappedApps.filter((a) => a.status === 'rejected').length,
      quarantined: mappedApps.filter((a) => a.status === 'quarantined').length,
      totalDownloads,
      uniqueDownloads: mappedApps.reduce((acc, a) => acc + a.uniqueDownloadCount, 0),
      totalViews,
      conversionRate: totalViews > 0 ? Math.round((totalDownloads / totalViews) * 1000) / 10 : 0,
      downloadSeries,
    },
  });
});

app.post('/api/dev/uploads/init', requireRole('developer', 'admin'), (req: AuthedRequest, res) => {
  const settings = getSetting<MarketplaceSettings>('marketplace', DEFAULT_MARKETPLACE_SETTINGS);
  const maxBytes = Math.min(512, Math.max(10, settings.maxUploadSizeMb || 250)) * 1024 * 1024;
  const parsed = z
    .object({
      filename: z.string().min(3).max(160),
      totalSize: z.number().int().positive().max(maxBytes),
      chunkSize: z.number().int().min(64 * 1024).max(16 * 1024 * 1024).optional().default(1024 * 1024),
      appId: z.string().max(80).optional().nullable(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: `Provide a valid .apk or .xapk file (max ${settings.maxUploadSizeMb || 250} MB).` });
    return;
  }
  const safeName = sanitizeFilename(parsed.data.filename);
  const lower = safeName.toLowerCase();
  if (!lower.endsWith('.apk') && !lower.endsWith('.xapk') && !lower.endsWith('.zip')) {
    res.status(400).json({ error: 'Only .apk, .xapk, or .zip package archives are accepted.' });
    return;
  }
  const format: 'APK' | 'XAPK' = lower.endsWith('.xapk') ? 'XAPK' : 'APK';
  const id = newId('upl');
  const tempRel = `${id}-${safeName}`;
  fs.writeFileSync(resolveSafePath(UPLOADS_TMP_DIR, tempRel), Buffer.alloc(0));
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO upload_sessions (id, developer_id, app_id, filename, format, total_size, chunk_size, uploaded_bytes, status, temp_path, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, ?, ?)`,
  ).run(id, req.authUser!.id, parsed.data.appId || null, safeName, format, parsed.data.totalSize, parsed.data.chunkSize, tempRel, now, now);
  res.status(201).json({ uploadId: id, format, chunkSize: parsed.data.chunkSize });
});

app.put(
  '/api/dev/uploads/:uploadId/chunk',
  requireRole('developer', 'admin'),
  express.raw({ type: 'application/octet-stream', limit: '20mb' }),
  (req: AuthedRequest, res) => {
    const uploadId = String(req.params.uploadId);
    const session = db
      .prepare(`SELECT * FROM upload_sessions WHERE id = ? AND developer_id = ?`)
      .get(uploadId, req.authUser!.id) as Record<string, unknown> | undefined;
    if (!session) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }
    if (session.status === 'cancelled' || session.status === 'completed') {
      res.status(409).json({ error: `Upload session is already ${session.status}.` });
      return;
    }
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (buf.length === 0) {
      res.status(400).json({ error: 'Empty chunk payload.' });
      return;
    }
    fs.appendFileSync(resolveSafePath(UPLOADS_TMP_DIR, String(session.temp_path)), buf);
    const newUploaded = Number(session.uploaded_bytes) + buf.length;
    db.prepare(`UPDATE upload_sessions SET uploaded_bytes = ?, status = 'active', updated_at = ? WHERE id = ?`).run(newUploaded, new Date().toISOString(), uploadId);
    res.json({ ok: true, uploadedBytes: newUploaded });
  },
);

app.post('/api/dev/uploads/:uploadId/complete', requireRole('developer', 'admin'), (req: AuthedRequest, res) => {
  const uploadId = String(req.params.uploadId);
  const session = db
    .prepare(`SELECT * FROM upload_sessions WHERE id = ? AND developer_id = ?`)
    .get(uploadId, req.authUser!.id) as Record<string, unknown> | undefined;
  if (!session) {
    res.status(404).json({ error: 'Upload session not found.' });
    return;
  }
  const tempAbs = resolveSafePath(UPLOADS_TMP_DIR, String(session.temp_path));
  if (!fs.existsSync(tempAbs)) {
    db.prepare(`UPDATE upload_sessions SET status = 'failed', error_message = 'Temporary file missing', updated_at = ? WHERE id = ?`).run(new Date().toISOString(), uploadId);
    res.status(404).json({ error: 'Temporary uploaded archive missing.' });
    return;
  }
  const inspection = inspectPackageFile(tempAbs, String(session.filename));
  const finalName = `${uploadId}-${sanitizeFilename(String(session.filename))}`;
  fs.renameSync(tempAbs, resolveSafePath(PACKAGES_DIR, finalName));
  db.prepare(`UPDATE upload_sessions SET status = 'completed', sha256 = ?, updated_at = ? WHERE id = ?`).run(inspection.sha256, new Date().toISOString(), uploadId);
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'package.uploaded', resourceType: 'upload', resourceId: uploadId, details: { filename: session.filename, sha256: inspection.sha256, validArchive: inspection.validArchive } });
  res.json({ ok: true, uploadId, storedFilePath: finalName, inspection });
});

app.post('/api/dev/uploads/:uploadId/cancel', requireRole('developer', 'admin'), (req: AuthedRequest, res) => {
  const uploadId = String(req.params.uploadId);
  const session = db.prepare(`SELECT * FROM upload_sessions WHERE id = ? AND developer_id = ?`).get(uploadId, req.authUser!.id) as Record<string, unknown> | undefined;
  if (!session) {
    res.status(404).json({ error: 'Upload session not found.' });
    return;
  }
  try {
    const tempAbs = resolveSafePath(UPLOADS_TMP_DIR, String(session.temp_path));
    if (fs.existsSync(tempAbs)) fs.unlinkSync(tempAbs);
  } catch {
    // ignore cleanup error
  }
  db.prepare(`UPDATE upload_sessions SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(new Date().toISOString(), uploadId);
  res.json({ ok: true });
});

app.post('/api/dev/ai-listing', requireRole('developer', 'admin'), async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      appName: z.string().min(1).max(120),
      packageName: z.string().max(160).optional().default(''),
      appType: z.enum(['app', 'game']).optional().default('app'),
      categoryHint: z.string().max(60).optional(),
      versionName: z.string().max(40).optional(),
      permissions: z.array(z.string().max(120)).max(60).optional(),
      developerNotes: z.string().max(2000).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide at least an app name to generate an AI draft.' });
    return;
  }
  try {
    const draft = await generateListingDraft(parsed.data);
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'ai.listing_draft_generated', resourceType: 'app', details: { appName: parsed.data.appName } });
    res.json({ draft });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'AI draft generation failed.' });
  }
});

app.post('/api/dev/apps', requireRole('developer', 'admin'), async (req: AuthedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(120),
    packageName: z.string().trim().min(3).max(160).regex(/^[a-zA-Z0-9._-]+$/),
    storedFilePath: z.string().trim().min(1).max(260),
    appType: z.enum(['app', 'game']).optional().default('app'),
    category: z.string().trim().max(60).optional().default('Tools'),
    subcategory: z.string().max(60).optional().default(''),
    shortDescription: z.string().max(240).optional().default(''),
    longDescription: z.string().max(8000).optional().default(''),
    privacyUrl: z.string().max(300).optional().default(''),
    supportEmail: z.string().email().max(160).optional().or(z.literal('')).default(''),
    websiteUrl: z.string().max(300).optional().default(''),
    ageRating: z.string().max(40).optional().default('Everyone'),
    contentDeclaration: z.string().max(300).optional().default('Standard Android package'),
    termsAccepted: z.boolean().optional().default(false),
    tags: z.array(z.string().max(40)).max(15).optional().default([]),
    keywords: z.array(z.string().max(40)).max(20).optional().default([]),
    seoTitle: z.string().max(120).optional().default(''),
    seoDescription: z.string().max(240).optional().default(''),
    aiDraftFlag: z.boolean().optional().default(false),
    submitForReview: z.boolean().optional().default(false),
    versionName: z.string().trim().max(40).optional().default('1.0.0'),
    versionCode: z.number().int().positive().optional().default(1),
    releaseNotes: z.string().max(3000).optional().default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please upload an APK/XAPK file and provide a valid App Name and Package Name (e.g. com.example.app).' });
    return;
  }

  const data = parsed.data;
  const resolvedCategory = data.category.trim() || 'Tools';
  const resolvedVersionName = data.versionName.trim() || '1.0.0';
  if (db.prepare(`SELECT id FROM apps WHERE package_name = ?`).get(data.packageName)) {
    res.status(409).json({ error: `Package name ${data.packageName} already exists in APPNOVA.` });
    return;
  }

  const appId = newId('app');
  const versionId = newId('ver');
  const slugBase = slugify(data.name) || appId;
  const slug = db.prepare(`SELECT id FROM apps WHERE slug = ?`).get(slugBase) ? `${slugBase}-${appId.slice(-4)}` : slugBase;
  const now = new Date().toISOString();
  const status = data.submitForReview ? 'pending' : 'draft';

  let fileMeta = {
    filePath: '',
    fileSizeBytes: 0,
    sha256: '',
    format: 'APK' as 'APK' | 'XAPK',
    minSdk: null as number | null,
    targetSdk: null as number | null,
    supportedAndroid: 'Unavailable',
    abis: [] as string[],
    permissions: [] as string[],
    nativeLibs: [] as string[],
    splitApks: [] as Array<{ name: string; sizeBytes: number }>,
    framework: 'Unavailable',
    signingCert: {} as Record<string, unknown>,
    certFingerprint: '',
    extractionJson: {} as Record<string, unknown>,
  };

  try {
    const absPath = resolveSafePath(PACKAGES_DIR, data.storedFilePath);
    if (!fs.existsSync(absPath)) {
      res.status(400).json({ error: 'Uploaded APK/XAPK file not found. Please upload the file again.' });
      return;
    }
    const insp = inspectPackageFile(absPath, data.storedFilePath);
    fileMeta = {
      filePath: data.storedFilePath,
      fileSizeBytes: insp.fileSizeBytes,
      sha256: insp.sha256,
      format: insp.format,
      minSdk: insp.minSdk,
      targetSdk: insp.targetSdk,
      supportedAndroid: insp.supportedAndroid,
      abis: insp.cpuArchitectures,
      permissions: insp.permissions,
      nativeLibs: insp.nativeLibraries,
      splitApks: insp.splitApks,
      framework: insp.frameworkDetected,
      signingCert: insp.signingCertificate as unknown as Record<string, unknown>,
      certFingerprint: insp.signingCertificate.sha256Fingerprint || '',
      extractionJson: insp as unknown as Record<string, unknown>,
    };
  } catch {
    res.status(400).json({ error: 'Invalid uploaded package reference.' });
    return;
  }

  db.prepare(
    `INSERT INTO apps (
      id, slug, package_name, name, app_type, category, subcategory, developer_id, developer_name,
      short_description, long_description, icon_url, banner_url, tags_json, keywords_json,
      seo_title, seo_description, privacy_url, support_email, website_url, age_rating, content_declaration,
      terms_accepted, status, ai_draft_flag, latest_version_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    appId,
    slug,
    data.packageName,
    data.name.trim(),
    data.appType,
    resolvedCategory,
    data.subcategory,
    req.authUser!.id,
    req.authUser!.company_name || req.authUser!.name,
    data.shortDescription.trim(),
    data.longDescription.trim(),
    JSON.stringify(data.tags),
    JSON.stringify(data.keywords),
    data.seoTitle || `${data.name.trim()} — APPNOVA`,
    data.seoDescription || data.shortDescription.trim() || data.name.trim(),
    safeExternalUrl(data.privacyUrl),
    data.supportEmail || '',
    safeExternalUrl(data.websiteUrl),
    data.ageRating,
    data.contentDeclaration,
    data.termsAccepted ? 1 : 0,
    status,
    data.aiDraftFlag ? 1 : 0,
    versionId,
    now,
    now,
  );

  db.prepare(
    `INSERT INTO app_versions (
      id, app_id, version_name, version_code, format, file_path, file_size_bytes, sha256,
      min_sdk, target_sdk, supported_android, abis_json, permissions_json, native_libs_json,
      split_apks_json, framework_detected, signing_cert_json, cert_fingerprint, release_notes,
      extraction_metadata_json, scan_status, risk_score, scan_report_json, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, '{}', 1, ?)`,
  ).run(
    versionId,
    appId,
    resolvedVersionName,
    data.versionCode,
    fileMeta.format,
    fileMeta.filePath,
    fileMeta.fileSizeBytes,
    fileMeta.sha256,
    fileMeta.minSdk,
    fileMeta.targetSdk,
    fileMeta.supportedAndroid,
    JSON.stringify(fileMeta.abis),
    JSON.stringify(fileMeta.permissions),
    JSON.stringify(fileMeta.nativeLibs),
    JSON.stringify(fileMeta.splitApks),
    fileMeta.framework,
    JSON.stringify(fileMeta.signingCert),
    fileMeta.certFingerprint,
    data.releaseNotes,
    JSON.stringify(fileMeta.extractionJson),
    now,
  );

  let initialScan = null;
  if (fileMeta.filePath) {
    db.prepare(
      `INSERT INTO download_mirrors (id, version_id, label, region, url, protocol, active) VALUES (?, ?, 'APPNOVA Primary Origin', 'Global', ?, 'HTTPS', 1)`,
    ).run(newId('mir'), versionId, `/api/downloads/${versionId}/file`);
    enqueueJob({ jobType: 'apk_extract', payload: { versionId }, createdBy: req.authUser!.id, priority: 1 });
    try {
      initialScan = await runFullSecurityScan({ versionId, scannedBy: req.authUser!.id, runVirusTotal: true });
    } catch {
      enqueueJob({ jobType: 'security_scan', payload: { versionId }, createdBy: req.authUser!.id, priority: 1 });
    }
  }
  if (data.submitForReview) {
    enqueueJob({ jobType: 'ai_check', payload: { appId }, createdBy: req.authUser!.id });
    const autoPolicy = getSetting<AutoApprovalSettings>('auto_approval', DEFAULT_AUTO_APPROVAL_SETTINGS);
    if (autoPolicy.enabled) {
      enqueueJob({ jobType: 'auto_publish', payload: { appId }, createdBy: req.authUser!.id });
    }
  }

  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'app.created', resourceType: 'app', resourceId: appId, details: { status, scanVerdict: initialScan?.verdict } });
  res.status(201).json({ ok: true, appId, versionId, slug, status, securityScan: initialScan });
});

app.post('/api/dev/apps/:appId/versions', requireRole('developer', 'admin'), async (req: AuthedRequest, res) => {
  const appId = String(req.params.appId);
  const existingApp = db.prepare(`SELECT * FROM apps WHERE id = ?`).get(appId) as Record<string, unknown> | undefined;
  if (!existingApp) {
    res.status(404).json({ error: 'App not found.' });
    return;
  }
  if (req.authUser!.role !== 'admin' && existingApp.developer_id !== req.authUser!.id) {
    res.status(403).json({ error: 'Not authorized to update this app.' });
    return;
  }
  const parsed = z
    .object({
      versionName: z.string().min(1).max(40),
      versionCode: z.number().int().positive(),
      releaseNotes: z.string().max(3000).optional().default(''),
      storedFilePath: z.string().min(1).max(260),
      allowDowngrade: z.boolean().optional().default(false),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide version name, version code, and uploaded package.' });
    return;
  }
  if (db.prepare(`SELECT id FROM app_versions WHERE app_id = ? AND version_code = ?`).get(appId, parsed.data.versionCode)) {
    res.status(409).json({ error: `Immutable version safety: version code ${parsed.data.versionCode} already exists and cannot be overwritten.` });
    return;
  }
  const maxCode = (db.prepare(`SELECT COALESCE(MAX(version_code), 0) as mc FROM app_versions WHERE app_id = ?`).get(appId) as { mc: number }).mc;
  if (parsed.data.versionCode < maxCode && !parsed.data.allowDowngrade) {
    res.status(400).json({ error: `Downgrade detected: version code ${parsed.data.versionCode} is lower than current max (${maxCode}). Confirm allowDowngrade to proceed.` });
    return;
  }
  const absPath = resolveSafePath(PACKAGES_DIR, parsed.data.storedFilePath);
  if (!fs.existsSync(absPath)) {
    res.status(404).json({ error: 'Uploaded package file not found.' });
    return;
  }
  const insp = inspectPackageFile(absPath, parsed.data.storedFilePath);
  const versionId = newId('ver');
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO app_versions (
      id, app_id, version_name, version_code, format, file_path, file_size_bytes, sha256,
      min_sdk, target_sdk, supported_android, abis_json, permissions_json, native_libs_json,
      split_apks_json, framework_detected, signing_cert_json, cert_fingerprint, release_notes,
      extraction_metadata_json, scan_status, risk_score, scan_report_json, is_active, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, '{}', 1, ?)`,
  ).run(
    versionId,
    appId,
    parsed.data.versionName,
    parsed.data.versionCode,
    insp.format,
    parsed.data.storedFilePath,
    insp.fileSizeBytes,
    insp.sha256,
    insp.minSdk,
    insp.targetSdk,
    insp.supportedAndroid,
    JSON.stringify(insp.cpuArchitectures),
    JSON.stringify(insp.permissions),
    JSON.stringify(insp.nativeLibraries),
    JSON.stringify(insp.splitApks),
    insp.frameworkDetected,
    JSON.stringify(insp.signingCertificate),
    insp.signingCertificate.sha256Fingerprint || '',
    parsed.data.releaseNotes,
    JSON.stringify(insp),
    now,
  );

  const scanReport = await runFullSecurityScan({ versionId, scannedBy: req.authUser!.id, runVirusTotal: true });
  if (!scanReport.quarantined && scanReport.certContinuity !== 'mismatch') {
    db.prepare(`UPDATE apps SET latest_version_id = ?, updated_at = ? WHERE id = ?`).run(versionId, now, appId);
  }
  res.status(201).json({ ok: true, versionId, sha256: insp.sha256, securityScan: scanReport });
});

app.get('/api/dev/versions/:versionId/security', requireRole('developer', 'admin'), (req: AuthedRequest, res) => {
  const versionId = String(req.params.versionId);
  const ver = db
    .prepare(`SELECT v.*, a.developer_id, a.name as app_name FROM app_versions v INNER JOIN apps a ON a.id = v.app_id WHERE v.id = ?`)
    .get(versionId) as (Record<string, unknown> & { developer_id: string | null }) | undefined;
  if (!ver) {
    res.status(404).json({ error: 'Version not found.' });
    return;
  }
  if (req.authUser!.role !== 'admin' && ver.developer_id !== req.authUser!.id) {
    res.status(403).json({ error: 'Not authorized to inspect this version.' });
    return;
  }
  const history = db.prepare(`SELECT * FROM security_scans WHERE version_id = ? ORDER BY created_at DESC LIMIT 20`).all(versionId) as Record<string, unknown>[];
  res.json({
    version: formatVersion(ver),
    history: history.map((h) => ({
      id: String(h.id),
      engine: String(h.engine),
      verdict: String(h.verdict),
      riskScore: Number(h.risk_score),
      sha256: String(h.sha256),
      certFingerprint: String(h.cert_fingerprint || ''),
      certContinuity: String(h.cert_continuity),
      duplicateMatches: safeJsonParse(h.duplicate_matches_json, []),
      findings: safeJsonParse(h.findings_json, []),
      virusTotal: safeJsonParse(h.virustotal_json, {}),
      quarantined: Boolean(h.quarantined),
      reportRef: String(h.report_ref || ''),
      createdAt: String(h.created_at),
    })),
  });
});

app.post('/api/dev/versions/:versionId/scan', requireRole('developer', 'admin'), async (req: AuthedRequest, res) => {
  const versionId = String(req.params.versionId);
  const ver = db
    .prepare(`SELECT v.id, a.developer_id FROM app_versions v INNER JOIN apps a ON a.id = v.app_id WHERE v.id = ?`)
    .get(versionId) as { id: string; developer_id: string | null } | undefined;
  if (!ver) {
    res.status(404).json({ error: 'Version not found.' });
    return;
  }
  if (req.authUser!.role !== 'admin' && ver.developer_id !== req.authUser!.id) {
    res.status(403).json({ error: 'Not authorized to scan this version.' });
    return;
  }
  try {
    const result = await runFullSecurityScan({ versionId, scannedBy: req.authUser!.id, runVirusTotal: true });
    res.json({ result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Security scan failed.' });
  }
});

app.patch('/api/dev/apps/:appId/status', requireRole('developer', 'admin'), (req: AuthedRequest, res) => {
  const appId = String(req.params.appId);
  const existing = db.prepare(`SELECT * FROM apps WHERE id = ?`).get(appId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'App not found.' });
    return;
  }
  if (req.authUser!.role !== 'admin' && existing.developer_id !== req.authUser!.id) {
    res.status(403).json({ error: 'Not authorized.' });
    return;
  }
  if (existing.status === 'quarantined' && req.authUser!.role !== 'admin') {
    res.status(403).json({ error: 'Quarantined apps cannot be submitted until reviewed by an administrator.' });
    return;
  }
  const parsed = z.object({ action: z.enum(['submit', 'draft']), acceptTerms: z.boolean().optional() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid status action.' });
    return;
  }
  const nextStatus = parsed.data.action === 'submit' ? 'pending' : 'draft';
  db.prepare(`UPDATE apps SET status = ?, terms_accepted = CASE WHEN ? THEN 1 ELSE terms_accepted END, updated_at = ? WHERE id = ?`).run(
    nextStatus,
    parsed.data.acceptTerms ? 1 : 0,
    new Date().toISOString(),
    appId,
  );
  if (nextStatus === 'pending') {
    enqueueJob({ jobType: 'ai_check', payload: { appId }, createdBy: req.authUser!.id });
    const autoPolicy = getSetting<AutoApprovalSettings>('auto_approval', DEFAULT_AUTO_APPROVAL_SETTINGS);
    if (autoPolicy.enabled) enqueueJob({ jobType: 'auto_publish', payload: { appId }, createdBy: req.authUser!.id });
  }
  res.json({ ok: true, status: nextStatus });
});

// =========================================================================
// SUPER ADMIN PANEL ROUTES
// =========================================================================
app.get('/api/admin/overview', requireRole('admin'), (_req, res) => {
  const apps = (db.prepare(`${APP_SELECT_JOIN} ORDER BY a.updated_at DESC`).all() as Record<string, unknown>[]).map(formatAppSummary);
  const users = (db.prepare(`SELECT id, email, name, role, admin_role, email_verified, two_factor_enabled, company_name, kyc_status, kyc_notes, suspended, banned, created_at FROM users ORDER BY created_at DESC LIMIT 200`).all() as Record<string, unknown>[]).map((u) => ({
    id: String(u.id),
    email: String(u.email),
    name: String(u.name),
    role: String(u.role),
    adminRole: String(u.admin_role || 'super_admin'),
    emailVerified: Boolean(u.email_verified),
    twoFactorEnabled: Boolean(u.two_factor_enabled),
    companyName: String(u.company_name || ''),
    kycStatus: String(u.kyc_status || 'unverified'),
    kycNotes: String(u.kyc_notes || ''),
    suspended: Boolean(u.suspended),
    banned: Boolean(u.banned),
    createdAt: String(u.created_at),
  }));

  const reports = db.prepare(`SELECT * FROM reports ORDER BY created_at DESC LIMIT 100`).all();
  const tickets = db.prepare(`SELECT t.*, u.email as user_email FROM support_tickets t INNER JOIN users u ON u.id = t.user_id ORDER BY t.created_at DESC LIMIT 100`).all();
  const auditLogs = db.prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 120`).all();
  const loginHistory = db.prepare(`SELECT * FROM login_history ORDER BY created_at DESC LIMIT 60`).all();
  const securityScans = db.prepare(`SELECT s.*, a.name as app_name, v.version_name FROM security_scans s LEFT JOIN apps a ON a.id = s.app_id LEFT JOIN app_versions v ON v.id = s.version_id ORDER BY s.created_at DESC LIMIT 60`).all();
  const malwareSignatures = db.prepare(`SELECT * FROM malware_signatures ORDER BY created_at DESC`).all();
  const approvalRuns = db.prepare(`SELECT * FROM approval_runs ORDER BY created_at DESC LIMIT 30`).all();
  const apiKeys = db.prepare(`SELECT id, name, key_prefix, scopes_json, last_used_at, revoked, created_at FROM api_keys ORDER BY created_at DESC`).all();
  const blockedIps = db.prepare(`SELECT * FROM blocked_ips ORDER BY created_at DESC`).all();
  const newsArticles = db.prepare(`SELECT * FROM news_articles ORDER BY published_at DESC`).all();
  const ads = db.prepare(`SELECT * FROM advertisements`).all();
  const jobs = db.prepare(`SELECT * FROM automation_jobs ORDER BY created_at DESC LIMIT 100`).all();
  const subscribers = (db.prepare(`SELECT COUNT(*) as cnt FROM newsletter_subscribers`).get() as { cnt: number }).cnt;

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const monthPrefix = new Date().toISOString().slice(0, 7);
  const stats = {
    totalApps: apps.filter((a) => a.appType === 'app').length,
    totalGames: apps.filter((a) => a.appType === 'game').length,
    totalVisitors: (db.prepare(`SELECT COUNT(DISTINCT visitor_key) as cnt FROM page_visits`).get() as { cnt: number }).cnt,
    dailyVisitors: (db.prepare(`SELECT COUNT(DISTINCT visitor_key) as cnt FROM page_visits WHERE substr(created_at, 1, 10) = ?`).get(todayPrefix) as { cnt: number }).cnt,
    monthlyVisitors: (db.prepare(`SELECT COUNT(DISTINCT visitor_key) as cnt FROM page_visits WHERE substr(created_at, 1, 7) = ?`).get(monthPrefix) as { cnt: number }).cnt,
    registeredUsers: users.length,
    totalDevelopers: users.filter((u) => u.role === 'developer').length,
    verifiedDevelopers: users.filter((u) => u.role === 'developer' && u.kycStatus === 'verified').length,
    totalDownloads: (db.prepare(`SELECT COUNT(*) as cnt FROM downloads WHERE status = 'completed'`).get() as { cnt: number }).cnt,
    failedDownloads: (db.prepare(`SELECT COUNT(*) as cnt FROM downloads WHERE status = 'failed'`).get() as { cnt: number }).cnt,
    pendingApps: apps.filter((a) => a.status === 'pending').length,
    approvedApps: apps.filter((a) => a.status === 'published').length,
    rejectedApps: apps.filter((a) => a.status === 'rejected').length,
    suspendedApps: apps.filter((a) => a.status === 'suspended').length,
    quarantinedApps: apps.filter((a) => a.status === 'quarantined').length,
    malwareAlerts: (db.prepare(`SELECT COUNT(*) as cnt FROM security_scans WHERE verdict IN ('flagged', 'quarantined')`).get() as { cnt: number }).cnt,
    failedUploads: (db.prepare(`SELECT COUNT(*) as cnt FROM upload_sessions WHERE status = 'failed'`).get() as { cnt: number }).cnt,
    failedJobs: (db.prepare(`SELECT COUNT(*) as cnt FROM automation_jobs WHERE status = 'failed'`).get() as { cnt: number }).cnt,
    monthlyRevenueCents: (db.prepare(`SELECT COALESCE(SUM(monthly_price_cents), 0) as total FROM subscriptions WHERE status = 'active'`).get() as { total: number }).total,
  };

  const backups = fs.existsSync(BACKUPS_DIR)
    ? fs
        .readdirSync(BACKUPS_DIR)
        .filter((f) => f.endsWith('.db'))
        .map((filename) => {
          const stat = fs.statSync(path.join(BACKUPS_DIR, filename));
          return { filename, sizeBytes: stat.size, createdAt: stat.mtime.toISOString() };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    : [];

  res.json({
    stats,
    apps,
    users,
    reports,
    tickets,
    auditLogs,
    loginHistory,
    securityScans,
    malwareSignatures,
    approvalRuns,
    apiKeys,
    blockedIps,
    newsArticles,
    jobs,
    ads,
    backups,
    subscriberCount: subscribers,
    settings: getSetting<MarketplaceSettings>('marketplace', DEFAULT_MARKETPLACE_SETTINGS),
    autoApprovalSettings: getSetting<AutoApprovalSettings>('auto_approval', DEFAULT_AUTO_APPROVAL_SETTINGS),
    storage: {
      dbSizeBytes: fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0,
      packagesBytes: dirSizeBytes(PACKAGES_DIR),
      quarantineBytes: dirSizeBytes(QUARANTINE_DIR),
      backupsBytes: dirSizeBytes(BACKUPS_DIR),
      quarantineFileCount: fs.existsSync(QUARANTINE_DIR) ? fs.readdirSync(QUARANTINE_DIR).length : 0,
    },
    integrations: getIntegrationsStatus(),
  });
});

// ONE-CLICK BULK APPROVAL CENTER
app.post('/api/admin/bulk-approval/preview', requireRole('admin'), (req, res) => {
  const appIds = Array.isArray(req.body?.appIds) ? (req.body.appIds as string[]) : undefined;
  res.json(previewBulkApproval(appIds));
});

app.post('/api/admin/bulk-approval/execute', requireRole('admin'), (req: AuthedRequest, res) => {
  if (req.body?.confirmed !== true) {
    res.status(400).json({ error: 'Explicit confirmation is required before running bulk approval.' });
    return;
  }
  const appIds = Array.isArray(req.body?.appIds) ? (req.body.appIds as string[]) : undefined;
  const result = executeBulkApproval({
    mode: 'bulk_manual',
    actorUserId: req.authUser!.id,
    actorEmail: req.authUser!.email,
    appIds,
  });
  res.json(result);
});

app.get('/api/admin/auto-approval-settings', requireRole('admin'), (_req, res) => {
  res.json({
    settings: getSetting<AutoApprovalSettings>('auto_approval', DEFAULT_AUTO_APPROVAL_SETTINGS),
    runs: db.prepare(`SELECT * FROM approval_runs ORDER BY created_at DESC LIMIT 30`).all(),
  });
});

app.patch('/api/admin/auto-approval-settings', requireRole('admin'), (req: AuthedRequest, res) => {
  const schema = z.object({
    enabled: z.boolean().optional(),
    requireVerifiedKyc: z.boolean().optional(),
    requirePrivacyAndSupport: z.boolean().optional(),
    requireCleanVirusTotal: z.boolean().optional(),
    requireValidSignature: z.boolean().optional(),
    maxRiskScore: z.number().int().min(0).max(100).optional(),
    notifyDeveloper: z.boolean().optional(),
    notifyAdmin: z.boolean().optional(),
    allowAiDraftUnreviewed: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid auto-approval settings.' });
    return;
  }
  const current = getSetting<AutoApprovalSettings>('auto_approval', DEFAULT_AUTO_APPROVAL_SETTINGS);
  const next = { ...current, ...parsed.data };
  setSetting('auto_approval', next as unknown as Record<string, unknown>);
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.auto_approval_updated', resourceType: 'settings', resourceId: 'auto_approval', details: next });
  res.json({ ok: true, settings: next });
});

app.post('/api/admin/apps/bulk-status', requireRole('admin'), (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      appIds: z.array(z.string().min(1).max(80)).min(1).max(100),
      status: z.enum(['published', 'rejected', 'suspended', 'pending', 'quarantined']),
      reason: z.string().max(400).optional().default(''),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select apps and a valid target status.' });
    return;
  }
  const now = new Date().toISOString();
  const stmt = db.prepare(
    `UPDATE apps SET status = ?, rejection_reason = ?, published_at = CASE WHEN ? = 'published' THEN COALESCE(published_at, ?) ELSE published_at END, updated_at = ? WHERE id = ?`,
  );
  for (const id of parsed.data.appIds) stmt.run(parsed.data.status, parsed.data.reason, parsed.data.status, now, now, id);
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.bulk_status_update', resourceType: 'app', details: { count: parsed.data.appIds.length, status: parsed.data.status } });
  res.json({ ok: true, updated: parsed.data.appIds.length });
});

app.patch('/api/admin/apps/:appId', requireRole('admin'), (req: AuthedRequest, res) => {
  const appId = String(req.params.appId);
  const existing = db.prepare(`SELECT * FROM apps WHERE id = ?`).get(appId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'App not found.' });
    return;
  }
  const parsed = z
    .object({
      featured: z.boolean().optional(),
      editorsChoice: z.boolean().optional(),
      recommendedFlag: z.boolean().optional(),
      status: z.enum(['draft', 'pending', 'published', 'rejected', 'suspended', 'quarantined']).optional(),
      rejectionReason: z.string().max(400).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid app update.' });
    return;
  }
  db.prepare(
    `UPDATE apps SET featured = ?, editors_choice = ?, recommended_flag = ?, status = ?, rejection_reason = ?, updated_at = ? WHERE id = ?`,
  ).run(
    parsed.data.featured !== undefined ? (parsed.data.featured ? 1 : 0) : Number(existing.featured || 0),
    parsed.data.editorsChoice !== undefined ? (parsed.data.editorsChoice ? 1 : 0) : Number(existing.editors_choice || 0),
    parsed.data.recommendedFlag !== undefined ? (parsed.data.recommendedFlag ? 1 : 0) : Number(existing.recommended_flag || 0),
    parsed.data.status ?? String(existing.status || 'draft'),
    parsed.data.rejectionReason ?? String(existing.rejection_reason || ''),
    new Date().toISOString(),
    appId,
  );
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.app_updated', resourceType: 'app', resourceId: appId, details: parsed.data });
  res.json({ ok: true });
});

app.delete('/api/admin/apps/:appId', requireRole('admin'), (req: AuthedRequest, res) => {
  const appId = String(req.params.appId);
  db.prepare(`DELETE FROM apps WHERE id = ?`).run(appId);
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.app_deleted', resourceType: 'app', resourceId: appId });
  res.json({ ok: true });
});

app.patch('/api/admin/users/:userId', requireRole('admin'), (req: AuthedRequest, res) => {
  const userId = String(req.params.userId);
  const parsed = z
    .object({
      role: z.enum(['user', 'developer', 'admin']).optional(),
      adminRole: z.enum(['super_admin', 'moderator', 'security_reviewer', 'content_editor']).optional(),
      kycStatus: z.enum(['unverified', 'pending', 'verified', 'rejected']).optional(),
      kycNotes: z.string().max(400).optional(),
      suspended: z.boolean().optional(),
      banned: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user update.' });
    return;
  }
  const u = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as AuthUser | undefined;
  if (!u) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  db.prepare(`UPDATE users SET role = ?, admin_role = ?, kyc_status = ?, kyc_notes = ?, suspended = ?, banned = ?, updated_at = ? WHERE id = ?`).run(
    parsed.data.role ?? u.role,
    parsed.data.adminRole ?? u.admin_role,
    parsed.data.kycStatus ?? u.kyc_status,
    parsed.data.kycNotes ?? u.kyc_notes,
    parsed.data.suspended !== undefined ? (parsed.data.suspended ? 1 : 0) : u.suspended,
    parsed.data.banned !== undefined ? (parsed.data.banned ? 1 : 0) : u.banned,
    new Date().toISOString(),
    userId,
  );
  if (parsed.data.suspended || parsed.data.banned) {
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  }
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.user_updated', resourceType: 'user', resourceId: userId, details: parsed.data });
  res.json({ ok: true });
});

// Download & Visitor Analytics
app.get('/api/admin/analytics', requireRole('admin'), (_req, res) => {
  const dailySeries: Array<{ day: string; downloads: number; failed: number; visitors: number }> = [];
  for (let i = 13; i >= 0; i--) {
    const key = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    const ok = (db.prepare(`SELECT COUNT(*) as cnt FROM downloads WHERE status = 'completed' AND substr(created_at, 1, 10) = ?`).get(key) as { cnt: number }).cnt;
    const failed = (db.prepare(`SELECT COUNT(*) as cnt FROM downloads WHERE status = 'failed' AND substr(created_at, 1, 10) = ?`).get(key) as { cnt: number }).cnt;
    const visitors = (db.prepare(`SELECT COUNT(DISTINCT visitor_key) as cnt FROM page_visits WHERE substr(created_at, 1, 10) = ?`).get(key) as { cnt: number }).cnt;
    dailySeries.push({ day: key.slice(5), downloads: ok, failed, visitors });
  }
  const byDevice = db.prepare(`SELECT device_info as name, COUNT(*) as value FROM downloads WHERE status = 'completed' GROUP BY device_info`).all();
  const byBrowser = db.prepare(`SELECT browser_info as name, COUNT(*) as value FROM downloads WHERE status = 'completed' GROUP BY browser_info`).all();
  const byAndroid = db.prepare(`SELECT android_version as name, COUNT(*) as value FROM downloads WHERE status = 'completed' GROUP BY android_version`).all();
  const totals = {
    requested: (db.prepare(`SELECT COUNT(*) as cnt FROM downloads WHERE status = 'requested'`).get() as { cnt: number }).cnt,
    completed: (db.prepare(`SELECT COUNT(*) as cnt FROM downloads WHERE status = 'completed'`).get() as { cnt: number }).cnt,
    failed: (db.prepare(`SELECT COUNT(*) as cnt FROM downloads WHERE status = 'failed'`).get() as { cnt: number }).cnt,
    uniqueSessions: (db.prepare(`SELECT COUNT(DISTINCT session_key) as cnt FROM downloads WHERE status = 'completed' AND session_key != ''`).get() as { cnt: number }).cnt,
  };
  res.json({ totals, dailySeries, byDevice, byBrowser, byAndroid });
});

// Malware signatures blocklist
app.post('/api/admin/malware-signatures', requireRole('admin'), (req: AuthedRequest, res) => {
  const parsed = z.object({ sha256: z.string().regex(/^[a-f0-9]{64}$/i), label: z.string().min(2).max(120), severity: z.enum(['high', 'critical']).optional().default('critical') }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid 64-character hex SHA-256 and label.' });
    return;
  }
  const id = newId('sig');
  db.prepare(`INSERT OR REPLACE INTO malware_signatures (id, sha256, label, severity, source, created_at) VALUES (?, ?, ?, ?, 'admin', ?)`).run(
    id,
    parsed.data.sha256.toLowerCase(),
    parsed.data.label.trim(),
    parsed.data.severity,
    new Date().toISOString(),
  );
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'security.signature_added', resourceType: 'malware_signature', resourceId: id });
  res.status(201).json({ ok: true, id });
});

app.delete('/api/admin/malware-signatures/:id', requireRole('admin'), (req: AuthedRequest, res) => {
  db.prepare(`DELETE FROM malware_signatures WHERE id = ?`).run(String(req.params.id));
  res.json({ ok: true });
});

// API Keys Management (only hashed keys stored)
app.post('/api/admin/api-keys', requireRole('admin'), (req: AuthedRequest, res) => {
  const parsed = z.object({ name: z.string().min(2).max(80), scopes: z.array(z.string().max(40)).max(10).optional().default(['read:catalog']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid API key name.' });
    return;
  }
  const generated = generateApiKey();
  const id = newId('key');
  db.prepare(`INSERT INTO api_keys (id, name, key_prefix, key_hash, scopes_json, created_by, revoked, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`).run(
    id,
    parsed.data.name.trim(),
    generated.prefix,
    generated.keyHash,
    JSON.stringify(parsed.data.scopes),
    req.authUser!.id,
    new Date().toISOString(),
  );
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.api_key_created', resourceType: 'api_key', resourceId: id });
  res.status(201).json({ id, keyPrefix: generated.prefix, rawKey: generated.rawKey, note: 'Store this key now. It will never be displayed again.' });
});

app.delete('/api/admin/api-keys/:id', requireRole('admin'), (req: AuthedRequest, res) => {
  db.prepare(`UPDATE api_keys SET revoked = 1 WHERE id = ?`).run(String(req.params.id));
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.api_key_revoked', resourceType: 'api_key', resourceId: String(req.params.id) });
  res.json({ ok: true });
});

// IP Blocklist Management
app.post('/api/admin/blocked-ips', requireRole('admin'), (req: AuthedRequest, res) => {
  const parsed = z.object({ ipAddress: z.string().min(3).max(64), reason: z.string().max(240).optional().default('') }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid IP address.' });
    return;
  }
  const id = newId('bip');
  db.prepare(`INSERT OR REPLACE INTO blocked_ips (id, ip_address, reason, blocked_by, created_at) VALUES (?, ?, ?, ?, ?)`).run(
    id,
    parsed.data.ipAddress.trim(),
    parsed.data.reason.trim(),
    req.authUser!.id,
    new Date().toISOString(),
  );
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.ip_blocked', resourceType: 'ip', resourceId: parsed.data.ipAddress.trim() });
  res.status(201).json({ ok: true, id });
});

app.delete('/api/admin/blocked-ips/:id', requireRole('admin'), (req: AuthedRequest, res) => {
  db.prepare(`DELETE FROM blocked_ips WHERE id = ?`).run(String(req.params.id));
  res.json({ ok: true });
});

// Marketplace Settings
app.patch('/api/admin/settings', requireRole('admin'), (req: AuthedRequest, res) => {
  const current = getSetting<MarketplaceSettings>('marketplace', DEFAULT_MARKETPLACE_SETTINGS);
  const parsed = z
    .object({
      siteName: z.string().min(2).max(60).optional(),
      maintenanceMode: z.boolean().optional(),
      allowNewRegistrations: z.boolean().optional(),
      requireAdminApproval: z.boolean().optional(),
      maxUploadSizeMb: z.number().int().min(10).max(512).optional(),
      defaultLanguage: z.string().max(10).optional(),
      defaultTheme: z.enum(['dark', 'light']).optional(),
      allowThemeOverride: z.boolean().optional(),
      adsEnabled: z.boolean().optional(),
      defaultCurrency: z.string().max(10).optional(),
      timeZone: z.string().max(60).optional(),
      customDomain: z.string().max(160).optional(),
      seoSiteTitle: z.string().max(120).optional(),
      seoSiteDescription: z.string().max(260).optional(),
      emailFrom: z.string().max(160).optional(),
      pushNotificationsEnabled: z.boolean().optional(),
      scheduledBackupEnabled: z.boolean().optional(),
      rateLimitPerMin: z.number().int().min(10).max(1000).optional(),
      botProtectionEnabled: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid settings fields.' });
    return;
  }
  const next = { ...current, ...parsed.data };
  setSetting('marketplace', next as unknown as Record<string, unknown>);
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.settings_updated', resourceType: 'settings', resourceId: 'marketplace', details: next });
  res.json({ ok: true, settings: next });
});

// News & Content Management
app.post('/api/admin/news', requireRole('admin'), (req: AuthedRequest, res) => {
  const parsed = z.object({ title: z.string().min(4).max(160), category: z.string().min(2).max(40), summary: z.string().min(8).max(400), body: z.string().min(20).max(10000) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Complete title, category, summary, and body.' });
    return;
  }
  const id = newId('news');
  db.prepare(`INSERT INTO news_articles (id, slug, title, category, summary, body, author, read_time_min, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, 4, ?)`).run(
    id,
    `${slugify(parsed.data.title)}-${id.slice(-4)}`,
    parsed.data.title.trim(),
    parsed.data.category.trim(),
    parsed.data.summary.trim(),
    parsed.data.body.trim(),
    req.authUser!.name,
    new Date().toISOString(),
  );
  res.status(201).json({ ok: true, id });
});

app.delete('/api/admin/news/:id', requireRole('admin'), (req: AuthedRequest, res) => {
  db.prepare(`DELETE FROM news_articles WHERE id = ?`).run(String(req.params.id));
  res.json({ ok: true });
});

app.patch('/api/admin/reports/:reportId', requireRole('admin'), (req: AuthedRequest, res) => {
  const parsed = z.object({ status: z.enum(['open', 'reviewing', 'resolved', 'dismissed']), adminNote: z.string().max(1000).optional().default('') }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid report update.' });
    return;
  }
  db.prepare(`UPDATE reports SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?`).run(parsed.data.status, parsed.data.adminNote, new Date().toISOString(), String(req.params.reportId));
  res.json({ ok: true });
});

app.patch('/api/admin/tickets/:ticketId', requireRole('admin'), (req: AuthedRequest, res) => {
  const parsed = z.object({ status: z.enum(['open', 'in_progress', 'resolved', 'closed']), response: z.string().max(2000).optional().default('') }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid ticket update.' });
    return;
  }
  db.prepare(`UPDATE support_tickets SET status = ?, response = ?, updated_at = ? WHERE id = ?`).run(parsed.data.status, parsed.data.response, new Date().toISOString(), String(req.params.ticketId));
  res.json({ ok: true });
});

// Safe database backup restore check (copies backup file to DB_PATH safely)
app.post('/api/admin/backups/restore', requireRole('admin'), (req: AuthedRequest, res) => {
  const filename = sanitizeFilename(String(req.body?.filename || ''));
  if (!filename.endsWith('.db')) {
    res.status(400).json({ error: 'Select a valid .db backup file.' });
    return;
  }
  const srcPath = resolveSafePath(BACKUPS_DIR, filename);
  if (!fs.existsSync(srcPath)) {
    res.status(404).json({ error: 'Backup file not found.' });
    return;
  }
  // Safety snapshot before restore
  fs.copyFileSync(DB_PATH, path.join(BACKUPS_DIR, `pre-restore-${Date.now()}.db`));
  fs.copyFileSync(srcPath, DB_PATH);
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'database.restored', resourceType: 'backup', resourceId: filename });
  res.json({ ok: true, message: 'Backup restored. Restart server to ensure all cached connections reload cleanly.' });
});

// =========================================================================
// AUTOMATION CENTER ROUTES
// =========================================================================
app.get('/api/automation/jobs', requireRole('developer', 'admin'), (req: AuthedRequest, res) => {
  const isAdmin = req.authUser!.role === 'admin';
  const rows = isAdmin
    ? db.prepare(`SELECT * FROM automation_jobs ORDER BY created_at DESC LIMIT 120`).all()
    : db.prepare(`SELECT * FROM automation_jobs WHERE created_by = ? ORDER BY created_at DESC LIMIT 50`).all(req.authUser!.id);

  const count = (sql: string) => (db.prepare(sql).get() as { cnt: number }).cnt;
  const stats = {
    totalJobs: count(`SELECT COUNT(*) as cnt FROM automation_jobs`),
    runningJobs: count(`SELECT COUNT(*) as cnt FROM automation_jobs WHERE status = 'running'`),
    pendingJobs: count(`SELECT COUNT(*) as cnt FROM automation_jobs WHERE status = 'queued' AND (scheduled_at IS NULL OR scheduled_at <= '${new Date().toISOString()}')`),
    completedJobs: count(`SELECT COUNT(*) as cnt FROM automation_jobs WHERE status = 'completed'`),
    failedJobs: count(`SELECT COUNT(*) as cnt FROM automation_jobs WHERE status = 'failed'`),
    scheduledJobs: count(`SELECT COUNT(*) as cnt FROM automation_jobs WHERE status = 'queued' AND scheduled_at IS NOT NULL`),
    apkProcessingJobs: count(`SELECT COUNT(*) as cnt FROM automation_jobs WHERE job_type = 'apk_extract'`),
    malwareScanningJobs: count(`SELECT COUNT(*) as cnt FROM automation_jobs WHERE job_type IN ('security_scan', 'virustotal_scan')`),
    publishingJobs: count(`SELECT COUNT(*) as cnt FROM automation_jobs WHERE job_type = 'auto_publish'`),
    backupJobs: count(`SELECT COUNT(*) as cnt FROM automation_jobs WHERE job_type = 'backup'`),
    failedUploads: count(`SELECT COUNT(*) as cnt FROM upload_sessions WHERE status = 'failed'`),
    securityReports: count(`SELECT COUNT(*) as cnt FROM security_scans`),
  };

  res.json({
    stats,
    jobs: rows,
    settings: getSetting<AutomationSettings>('automation', DEFAULT_AUTOMATION_SETTINGS),
    integrations: getIntegrationsStatus(),
  });
});

app.patch('/api/automation/settings', requireRole('admin'), (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      autoScanOnUpload: z.boolean().optional(),
      autoVersionCheck: z.boolean().optional(),
      autoNotifications: z.boolean().optional(),
      autoBackups: z.boolean().optional(),
      autoApproveEligible: z.boolean().optional(),
      backupIntervalHours: z.number().int().min(1).max(168).optional(),
      maxRetryAttempts: z.number().int().min(1).max(5).optional(),
      defaultPriority: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid automation settings.' });
    return;
  }
  const current = getSetting<AutomationSettings>('automation', DEFAULT_AUTOMATION_SETTINGS);
  const next = { ...current, ...parsed.data };
  setSetting('automation', next as unknown as Record<string, unknown>);
  logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'automation.settings_updated', resourceType: 'settings', resourceId: 'automation', details: next });
  res.json({ ok: true, settings: next });
});

app.post('/api/automation/jobs', requireRole('admin'), (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      jobType: z.enum([
        'apk_extract', 'security_scan', 'virustotal_scan', 'duplicate_check',
        'ai_check', 'auto_publish', 'notify_users', 'notify_developers',
        'security_report', 'cdn_sync', 'backup', 'update_check',
      ]),
      payload: z.record(z.string(), z.unknown()).optional().default({}),
      priority: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
      scheduledAt: z.string().max(40).optional().nullable(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid job specification.' });
    return;
  }
  const jobId = enqueueJob({
    jobType: parsed.data.jobType,
    payload: parsed.data.payload,
    createdBy: req.authUser!.id,
    priority: parsed.data.priority,
    scheduledAt: parsed.data.scheduledAt ?? null,
  });
  void processNextQueuedJob();
  res.status(201).json({ ok: true, jobId });
});

app.post('/api/automation/jobs/:jobId/retry', requireRole('admin'), (req, res) => {
  db.prepare(`UPDATE automation_jobs SET status = 'queued', progress = 0, error_message = '', scheduled_at = NULL, finished_at = NULL WHERE id = ?`).run(
    String(req.params.jobId),
  );
  void processNextQueuedJob();
  res.json({ ok: true });
});

app.post('/api/automation/jobs/:jobId/cancel', requireRole('admin'), (req, res) => {
  db.prepare(`UPDATE automation_jobs SET status = 'cancelled', finished_at = ? WHERE id = ? AND status IN ('queued', 'running')`).run(
    new Date().toISOString(),
    String(req.params.jobId),
  );
  res.json({ ok: true });
});

// Register advanced platform routes (i18n, ads, billing, CMS, DMCA evidence, traceability, admin CRUD)
registerAdvancedRoutes(app, { requireAuth, requireRole, hydrateSession });

// Start persistent background automation worker
startAutomationWorker();

// Security boundary: block direct HTTP access to private storage, backend code, and config files
app.use((req, res, next) => {
  let reqPath = '';
  try {
    reqPath = decodeURIComponent(req.path || '').toLowerCase();
  } catch {
    res.status(400).json({ error: 'Malformed request path.' });
    return;
  }
  if (
    reqPath === '/storage' ||
    reqPath.startsWith('/storage/') ||
    reqPath === '/server' ||
    reqPath.startsWith('/server/') ||
    reqPath.startsWith('/.env') ||
    reqPath.startsWith('/.git') ||
    reqPath === '/server.ts' ||
    reqPath === '/package.json' ||
    reqPath === '/package-lock.json' ||
    reqPath === '/tsconfig.json' ||
    reqPath.endsWith('.db') ||
    reqPath.endsWith('.sqlite') ||
    reqPath.endsWith('.apk') ||
    reqPath.endsWith('.xapk')
  ) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  next();
});

// Return explicit JSON 404 for unmatched API routes instead of falling through to SPA HTML
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

async function startServer() {
  if (!isProduction) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        fs: {
          deny: ['.env', '.env.*', '*.{crt,pem,db,sqlite,apk,xapk}', 'storage/**', 'server/**', 'server.ts'],
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`APPNOVA server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();

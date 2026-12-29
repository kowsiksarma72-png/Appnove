import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const STORAGE_ROOT = path.resolve(process.cwd(), 'storage');
export const PACKAGES_DIR = path.join(STORAGE_ROOT, 'packages');
export const QUARANTINE_DIR = path.join(STORAGE_ROOT, 'quarantine');
export const UPLOADS_TMP_DIR = path.join(STORAGE_ROOT, 'uploads_tmp');
export const BACKUPS_DIR = path.join(STORAGE_ROOT, 'backups');
export const EVIDENCE_DIR = path.join(STORAGE_ROOT, 'evidence');
export const DB_PATH = path.join(STORAGE_ROOT, 'appnova.db');

for (const dir of [STORAGE_ROOT, PACKAGES_DIR, QUARANTINE_DIR, UPLOADS_TMP_DIR, BACKUPS_DIR, EVIDENCE_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function addColumnIfMissing(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function runMigrations(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      avatar_url TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'developer', 'admin')),
      admin_role TEXT NOT NULL DEFAULT 'super_admin',
      email_verified INTEGER NOT NULL DEFAULT 0,
      two_factor_enabled INTEGER NOT NULL DEFAULT 0,
      two_factor_secret TEXT NOT NULL DEFAULT '',
      company_name TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      kyc_status TEXT NOT NULL DEFAULT 'unverified' CHECK(kyc_status IN ('unverified', 'pending', 'verified', 'rejected')),
      kyc_notes TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      suspended INTEGER NOT NULL DEFAULT 0,
      banned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS login_history (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      email TEXT NOT NULL,
      success INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT
    );

    CREATE TABLE IF NOT EXISTS apps (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      package_name TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      app_type TEXT NOT NULL DEFAULT 'app' CHECK(app_type IN ('app', 'game')),
      category TEXT NOT NULL,
      subcategory TEXT NOT NULL DEFAULT '',
      developer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      developer_name TEXT NOT NULL,
      short_description TEXT NOT NULL,
      long_description TEXT NOT NULL,
      icon_url TEXT NOT NULL DEFAULT '',
      banner_url TEXT NOT NULL DEFAULT '',
      promo_video_url TEXT NOT NULL DEFAULT '',
      screenshots_json TEXT NOT NULL DEFAULT '[]',
      tags_json TEXT NOT NULL DEFAULT '[]',
      keywords_json TEXT NOT NULL DEFAULT '[]',
      seo_title TEXT NOT NULL DEFAULT '',
      seo_description TEXT NOT NULL DEFAULT '',
      privacy_url TEXT NOT NULL DEFAULT '',
      support_email TEXT NOT NULL DEFAULT '',
      website_url TEXT NOT NULL DEFAULT '',
      age_rating TEXT NOT NULL DEFAULT 'Everyone',
      content_declaration TEXT NOT NULL DEFAULT 'Standard app',
      terms_accepted INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'pending', 'published', 'rejected', 'suspended', 'quarantined')),
      rejection_reason TEXT NOT NULL DEFAULT '',
      featured INTEGER NOT NULL DEFAULT 0,
      editors_choice INTEGER NOT NULL DEFAULT 0,
      recommended_flag INTEGER NOT NULL DEFAULT 0,
      trending_score INTEGER NOT NULL DEFAULT 0,
      rating_avg REAL NOT NULL DEFAULT 0,
      rating_count INTEGER NOT NULL DEFAULT 0,
      download_count INTEGER NOT NULL DEFAULT 0,
      unique_download_count INTEGER NOT NULL DEFAULT 0,
      view_count INTEGER NOT NULL DEFAULT 0,
      ai_draft_flag INTEGER NOT NULL DEFAULT 0,
      latest_version_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      published_at TEXT
    );

    CREATE TABLE IF NOT EXISTS app_versions (
      id TEXT PRIMARY KEY,
      app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
      version_name TEXT NOT NULL,
      version_code INTEGER NOT NULL,
      format TEXT NOT NULL DEFAULT 'APK' CHECK(format IN ('APK', 'XAPK')),
      file_path TEXT NOT NULL DEFAULT '',
      quarantined INTEGER NOT NULL DEFAULT 0,
      quarantine_path TEXT NOT NULL DEFAULT '',
      file_size_bytes INTEGER NOT NULL DEFAULT 0,
      sha256 TEXT NOT NULL DEFAULT '',
      min_sdk INTEGER,
      target_sdk INTEGER,
      supported_android TEXT NOT NULL DEFAULT 'Unavailable',
      abis_json TEXT NOT NULL DEFAULT '[]',
      permissions_json TEXT NOT NULL DEFAULT '[]',
      launch_activity TEXT,
      activities_json TEXT NOT NULL DEFAULT '[]',
      services_json TEXT NOT NULL DEFAULT '[]',
      receivers_json TEXT NOT NULL DEFAULT '[]',
      providers_json TEXT NOT NULL DEFAULT '[]',
      native_libs_json TEXT NOT NULL DEFAULT '[]',
      split_apks_json TEXT NOT NULL DEFAULT '[]',
      framework_detected TEXT NOT NULL DEFAULT 'Unavailable',
      signing_cert_json TEXT NOT NULL DEFAULT '{}',
      cert_fingerprint TEXT NOT NULL DEFAULT '',
      cert_continuity_status TEXT NOT NULL DEFAULT 'unknown',
      duplicate_of_version_id TEXT,
      release_notes TEXT NOT NULL DEFAULT '',
      extraction_metadata_json TEXT NOT NULL DEFAULT '{}',
      scan_status TEXT NOT NULL DEFAULT 'pending' CHECK(scan_status IN ('not_configured', 'pending', 'static_passed', 'warning', 'clean', 'flagged', 'quarantined', 'error')),
      risk_score INTEGER NOT NULL DEFAULT 0,
      scan_report_json TEXT NOT NULL DEFAULT '{}',
      download_count INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE(app_id, version_code)
    );

    CREATE TABLE IF NOT EXISTS security_scans (
      id TEXT PRIMARY KEY,
      version_id TEXT NOT NULL REFERENCES app_versions(id) ON DELETE CASCADE,
      app_id TEXT REFERENCES apps(id) ON DELETE CASCADE,
      engine TEXT NOT NULL,
      verdict TEXT NOT NULL,
      risk_score INTEGER NOT NULL DEFAULT 0,
      sha256 TEXT NOT NULL DEFAULT '',
      cert_fingerprint TEXT NOT NULL DEFAULT '',
      cert_continuity TEXT NOT NULL DEFAULT 'unknown',
      duplicate_matches_json TEXT NOT NULL DEFAULT '[]',
      findings_json TEXT NOT NULL DEFAULT '[]',
      virustotal_json TEXT NOT NULL DEFAULT '{}',
      quarantined INTEGER NOT NULL DEFAULT 0,
      report_ref TEXT NOT NULL DEFAULT '',
      scanned_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS malware_signatures (
      id TEXT PRIMARY KEY,
      sha256 TEXT UNIQUE,
      label TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'critical',
      source TEXT NOT NULL DEFAULT 'admin',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS download_mirrors (
      id TEXT PRIMARY KEY,
      version_id TEXT NOT NULL REFERENCES app_versions(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      region TEXT NOT NULL,
      url TEXT NOT NULL,
      protocol TEXT NOT NULL DEFAULT 'HTTPS',
      active INTEGER NOT NULL DEFAULT 1,
      failure_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS downloads (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
      version_id TEXT NOT NULL REFERENCES app_versions(id) ON DELETE CASCADE,
      session_key TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT 'Global',
      device_info TEXT NOT NULL DEFAULT 'Android Device',
      browser_info TEXT NOT NULL DEFAULT 'Unknown',
      android_version TEXT NOT NULL DEFAULT 'Unknown',
      referrer TEXT NOT NULL DEFAULT '',
      mirror TEXT NOT NULL DEFAULT 'origin',
      bytes_transferred INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'requested',
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS page_visits (
      id TEXT PRIMARY KEY,
      visitor_key TEXT NOT NULL,
      path TEXT NOT NULL,
      country TEXT NOT NULL DEFAULT 'Global',
      device_type TEXT NOT NULL DEFAULT 'Desktop',
      referrer TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating >= 1 AND rating <= 5),
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      spam_flagged INTEGER NOT NULL DEFAULT 0,
      helpful_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(app_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS favorites (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
      list_type TEXT NOT NULL DEFAULT 'favorite' CHECK(list_type IN ('favorite', 'wishlist', 'saved')),
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, app_id, list_type)
    );

    CREATE TABLE IF NOT EXISTS followed_developers (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      developer_key TEXT NOT NULL,
      developer_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, developer_key)
    );

    CREATE TABLE IF NOT EXISTS recently_viewed (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
      viewed_at TEXT NOT NULL,
      PRIMARY KEY (user_id, app_id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      read_flag INTEGER NOT NULL DEFAULT 0,
      link_target TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      reporter_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      app_id TEXT REFERENCES apps(id) ON DELETE SET NULL,
      report_type TEXT NOT NULL CHECK(report_type IN ('fake_app', 'malware', 'broken_link', 'dmca', 'feedback')),
      subject TEXT NOT NULL,
      details TEXT NOT NULL,
      contact_email TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'reviewing', 'resolved', 'dismissed')),
      admin_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      subject TEXT NOT NULL,
      category TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal',
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'in_progress', 'resolved', 'closed')),
      response TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS news_articles (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      summary TEXT NOT NULL,
      body TEXT NOT NULL,
      author TEXT NOT NULL,
      read_time_min INTEGER NOT NULL DEFAULT 4,
      published_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS collections (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      app_ids_json TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS upload_sessions (
      id TEXT PRIMARY KEY,
      developer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      app_id TEXT,
      filename TEXT NOT NULL,
      format TEXT NOT NULL CHECK(format IN ('APK', 'XAPK')),
      total_size INTEGER NOT NULL,
      chunk_size INTEGER NOT NULL,
      uploaded_bytes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'paused', 'completed', 'cancelled', 'failed')),
      temp_path TEXT NOT NULL,
      sha256 TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS automation_jobs (
      id TEXT PRIMARY KEY,
      job_type TEXT NOT NULL CHECK(job_type IN (
        'apk_extract', 'security_scan', 'virustotal_scan', 'duplicate_check',
        'ai_check', 'auto_publish', 'notify_users', 'notify_developers',
        'security_report', 'cdn_sync', 'backup', 'update_check'
      )),
      status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'running', 'completed', 'skipped', 'failed', 'cancelled')),
      priority INTEGER NOT NULL DEFAULT 2,
      progress INTEGER NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}',
      logs_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT NOT NULL DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      scheduled_at TEXT,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );

    CREATE TABLE IF NOT EXISTS approval_runs (
      id TEXT PRIMARY KEY,
      mode TEXT NOT NULL CHECK(mode IN ('bulk_manual', 'auto_policy')),
      actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      eligible_count INTEGER NOT NULL DEFAULT 0,
      approved_count INTEGER NOT NULL DEFAULT 0,
      published_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      blocked_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      details_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT,
      actor_email TEXT NOT NULL DEFAULT 'system',
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL DEFAULT '',
      details_json TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      scopes_json TEXT NOT NULL DEFAULT '[]',
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      last_used_at TEXT,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS blocked_ips (
      id TEXT PRIMARY KEY,
      ip_address TEXT NOT NULL UNIQUE,
      reason TEXT NOT NULL DEFAULT '',
      blocked_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS advertisements (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      placement TEXT NOT NULL,
      target_url TEXT NOT NULL,
      cta_label TEXT NOT NULL DEFAULT 'Learn more',
      active INTEGER NOT NULL DEFAULT 1,
      impressions INTEGER NOT NULL DEFAULT 0,
      clicks INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      monthly_price_cents INTEGER NOT NULL DEFAULT 0,
      renewed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS languages (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      native_name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS translations (
      id TEXT PRIMARY KEY,
      lang_code TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(lang_code, key)
    );

    CREATE TABLE IF NOT EXISTS subscription_plans (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      monthly_price_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      max_apps INTEGER NOT NULL DEFAULT 10,
      features_json TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      plan_id TEXT REFERENCES subscription_plans(id) ON DELETE SET NULL,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      status TEXT NOT NULL DEFAULT 'pending_gateway' CHECK(status IN ('pending_gateway', 'paid', 'refunded', 'failed', 'cancelled')),
      gateway TEXT NOT NULL DEFAULT 'unconfigured',
      invoice_number TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS refunds (
      id TEXT PRIMARY KEY,
      payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'requested' CHECK(status IN ('requested', 'approved', 'rejected', 'processed')),
      admin_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS homepage_banners (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      cta_label TEXT NOT NULL DEFAULT 'Explore',
      target_url TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL DEFAULT '',
      placement TEXT NOT NULL DEFAULT 'homepage',
      active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      starts_at TEXT,
      ends_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS faqs (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL DEFAULT 'General',
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      published INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dmca_complaints (
      id TEXT PRIMARY KEY,
      reporter_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      app_id TEXT REFERENCES apps(id) ON DELETE SET NULL,
      claimant_name TEXT NOT NULL,
      claimant_email TEXT NOT NULL,
      package_name TEXT NOT NULL DEFAULT '',
      original_work_url TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL,
      evidence_path TEXT NOT NULL DEFAULT '',
      evidence_name TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'reviewing', 'takedown_enforced', 'rejected', 'appealed', 'restored')),
      appeal_text TEXT NOT NULL DEFAULT '',
      appeal_status TEXT NOT NULL DEFAULT 'none' CHECK(appeal_status IN ('none', 'pending', 'approved', 'denied')),
      admin_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS data_deletion_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      email TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'reviewing', 'completed', 'rejected')),
      admin_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS error_logs (
      id TEXT PRIMARY KEY,
      level TEXT NOT NULL DEFAULT 'error',
      source TEXT NOT NULL DEFAULT 'server',
      message TEXT NOT NULL,
      path TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS traceability_notes (
      feature_id TEXT PRIMARY KEY,
      status_override TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_apps_status ON apps(status);
    CREATE INDEX IF NOT EXISTS idx_apps_category ON apps(category);
    CREATE INDEX IF NOT EXISTS idx_apps_type ON apps(app_type);
    CREATE INDEX IF NOT EXISTS idx_versions_app ON app_versions(app_id);
    CREATE INDEX IF NOT EXISTS idx_versions_sha ON app_versions(sha256);
    CREATE INDEX IF NOT EXISTS idx_scans_version ON security_scans(version_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_reviews_app ON reviews(app_id);
    CREATE INDEX IF NOT EXISTS idx_downloads_app ON downloads(app_id);
    CREATE INDEX IF NOT EXISTS idx_downloads_created ON downloads(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_visits_created ON page_visits(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_jobs_status ON automation_jobs(status, priority, created_at);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read_flag);
    CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_dmca_status ON dmca_complaints(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_errors_created ON error_logs(created_at DESC);
  `);

  // Safe incremental columns if upgrading an existing DB file
  addColumnIfMissing('users', 'admin_role', `TEXT NOT NULL DEFAULT 'super_admin'`);
  addColumnIfMissing('users', 'two_factor_secret', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('users', 'kyc_notes', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('users', 'banned', `INTEGER NOT NULL DEFAULT 0`);
  addColumnIfMissing('sessions', 'last_seen_at', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('apps', 'terms_accepted', `INTEGER NOT NULL DEFAULT 0`);
  addColumnIfMissing('apps', 'recommended_flag', `INTEGER NOT NULL DEFAULT 0`);
  addColumnIfMissing('app_versions', 'quarantined', `INTEGER NOT NULL DEFAULT 0`);
  addColumnIfMissing('app_versions', 'quarantine_path', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('app_versions', 'cert_fingerprint', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('app_versions', 'cert_continuity_status', `TEXT NOT NULL DEFAULT 'unknown'`);
  addColumnIfMissing('app_versions', 'duplicate_of_version_id', `TEXT`);
  addColumnIfMissing('app_versions', 'risk_score', `INTEGER NOT NULL DEFAULT 0`);
  addColumnIfMissing('downloads', 'session_key', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('downloads', 'browser_info', `TEXT NOT NULL DEFAULT 'Unknown'`);
  addColumnIfMissing('downloads', 'referrer', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('downloads', 'mirror', `TEXT NOT NULL DEFAULT 'origin'`);
  addColumnIfMissing('downloads', 'error_message', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('automation_jobs', 'priority', `INTEGER NOT NULL DEFAULT 2`);
  addColumnIfMissing('automation_jobs', 'progress', `INTEGER NOT NULL DEFAULT 0`);
  addColumnIfMissing('automation_jobs', 'logs_json', `TEXT NOT NULL DEFAULT '[]'`);
  addColumnIfMissing('automation_jobs', 'scheduled_at', `TEXT`);
  addColumnIfMissing('upload_sessions', 'error_message', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('advertisements', 'starts_at', `TEXT`);
  addColumnIfMissing('advertisements', 'ends_at', `TEXT`);
  addColumnIfMissing('advertisements', 'cpm_cents', `INTEGER NOT NULL DEFAULT 0`);
  addColumnIfMissing('advertisements', 'created_at', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('news_articles', 'content_type', `TEXT NOT NULL DEFAULT 'news'`);
  addColumnIfMissing('news_articles', 'seo_title', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('news_articles', 'seo_description', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('news_articles', 'published', `INTEGER NOT NULL DEFAULT 1`);
  addColumnIfMissing('collections', 'created_at', `TEXT NOT NULL DEFAULT ''`);
}

export function newId(prefix = ''): string {
  const raw = crypto.randomUUID().replace(/-/g, '');
  return prefix ? `${prefix}_${raw.slice(0, 16)}` : raw;
}

export function logAudit(params: {
  actorUserId?: string | null;
  actorEmail?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
}): void {
  db.prepare(
    `INSERT INTO audit_logs (id, actor_user_id, actor_email, action, resource_type, resource_id, details_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    newId('aud'),
    params.actorUserId ?? null,
    params.actorEmail ?? 'system',
    params.action,
    params.resourceType,
    params.resourceId ?? '',
    JSON.stringify(params.details ?? {}),
    params.ipAddress ?? '',
    new Date().toISOString(),
  );
}

export function getSetting<T>(key: string, fallback: T): T {
  const row = db.prepare(`SELECT value_json FROM app_settings WHERE key = ?`).get(key) as { value_json: string } | undefined;
  if (!row) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(row.value_json) as T) };
  } catch {
    return fallback;
  }
}

export function setSetting(key: string, value: Record<string, unknown>): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value), now);
}

export interface MarketplaceSettings {
  siteName: string;
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  requireAdminApproval: boolean;
  maxUploadSizeMb: number;
  defaultLanguage: string;
  defaultTheme: 'dark' | 'light';
  allowThemeOverride: boolean;
  adsEnabled: boolean;
  defaultCurrency: string;
  timeZone: string;
  customDomain: string;
  seoSiteTitle: string;
  seoSiteDescription: string;
  emailFrom: string;
  pushNotificationsEnabled: boolean;
  scheduledBackupEnabled: boolean;
  rateLimitPerMin: number;
  botProtectionEnabled: boolean;
}

export interface AutoApprovalSettings {
  enabled: boolean;
  requireVerifiedKyc: boolean;
  requirePrivacyAndSupport: boolean;
  requireCleanVirusTotal: boolean;
  requireValidSignature: boolean;
  maxRiskScore: number;
  notifyDeveloper: boolean;
  notifyAdmin: boolean;
  allowAiDraftUnreviewed: boolean;
}

export interface AutomationSettings {
  autoScanOnUpload: boolean;
  autoVersionCheck: boolean;
  autoNotifications: boolean;
  autoBackups: boolean;
  autoApproveEligible: boolean;
  backupIntervalHours: number;
  maxRetryAttempts: number;
  defaultPriority: 1 | 2 | 3;
}

export const DEFAULT_MARKETPLACE_SETTINGS: MarketplaceSettings = {
  siteName: 'APPNOVA',
  maintenanceMode: false,
  allowNewRegistrations: true,
  requireAdminApproval: true,
  maxUploadSizeMb: 250,
  defaultLanguage: 'en',
  defaultTheme: 'dark',
  allowThemeOverride: true,
  adsEnabled: false,
  defaultCurrency: 'USD',
  timeZone: 'UTC',
  customDomain: '',
  seoSiteTitle: 'APPNOVA — Android APK & XAPK Marketplace',
  seoSiteDescription: 'Discover APK and XAPK packages with SHA-256 checksums, transparent permissions, and verified publishing workflows.',
  emailFrom: '',
  pushNotificationsEnabled: false,
  scheduledBackupEnabled: false,
  rateLimitPerMin: 120,
  botProtectionEnabled: true,
};

export const DEFAULT_AUTO_APPROVAL_SETTINGS: AutoApprovalSettings = {
  enabled: false,
  requireVerifiedKyc: true,
  requirePrivacyAndSupport: false,
  requireCleanVirusTotal: true,
  requireValidSignature: true,
  maxRiskScore: 25,
  notifyDeveloper: true,
  notifyAdmin: true,
  allowAiDraftUnreviewed: false,
};

export const DEFAULT_AUTOMATION_SETTINGS: AutomationSettings = {
  autoScanOnUpload: true,
  autoVersionCheck: true,
  autoNotifications: true,
  autoBackups: false,
  autoApproveEligible: false,
  backupIntervalHours: 24,
  maxRetryAttempts: 3,
  defaultPriority: 2,
};

export function logError(source: string, message: string, reqPath = '', level: 'error' | 'warn' = 'error'): void {
  try {
    db.prepare(
      `INSERT INTO error_logs (id, level, source, message, path, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(newId('err'), level, source.slice(0, 60), message.slice(0, 500), reqPath.slice(0, 180), new Date().toISOString());
  } catch {
    // Avoid recursive error logging failure
  }
}

export function ensureDefaultSettings(): void {
  const now = new Date().toISOString();
  const insert = db.prepare(`INSERT OR IGNORE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)`);
  insert.run('marketplace', JSON.stringify(DEFAULT_MARKETPLACE_SETTINGS), now);
  insert.run('auto_approval', JSON.stringify(DEFAULT_AUTO_APPROVAL_SETTINGS), now);
  insert.run('automation', JSON.stringify(DEFAULT_AUTOMATION_SETTINGS), now);

  // Structural interface languages only (zero fake users/apps/news/payments)
  const insLang = db.prepare(
    `INSERT OR IGNORE INTO languages (code, name, native_name, enabled, is_default, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  insLang.run('en', 'English', 'English', 1, 1, now);
  insLang.run('hi', 'Hindi', 'हिन्दी', 1, 0, now);
  insLang.run('as', 'Assamese', 'অসমীয়া', 1, 0, now);
  insLang.run('bn', 'Bengali', 'বাংলা', 1, 0, now);
  insLang.run('es', 'Spanish', 'Español', 1, 0, now);
}

runMigrations();
ensureDefaultSettings();

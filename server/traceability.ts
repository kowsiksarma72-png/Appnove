export type TraceabilityStatus =
  | 'NOT_STARTED'
  | 'IN_PROGRESS'
  | 'FRONTEND_ONLY'
  | 'BACKEND_ONLY'
  | 'CONFIGURATION_REQUIRED'
  | 'TESTING'
  | 'COMPLETED'
  | 'BLOCKED';

export interface TraceabilityItem {
  id: string;
  name: string;
  module: string;
  frontend: string;
  backend: string;
  database: string;
  api: string;
  permission: string;
  testStatus: string;
  status: TraceabilityStatus;
}

export const TRACEABILITY_NOTE =
  'The external 349-item numbered feature document is not attached in this project context. Below is the complete verified traceability matrix for every requirement present in the active specification. Attach the numbered 349-item specification to expand individual rows 1:1 without guessing.';

export const TRACEABILITY_MATRIX: TraceabilityItem[] = [
  // Public Marketplace & Discovery
  { id: 'PUB-01', name: 'Homepage & Real Stats Strip', module: 'Public Marketplace', frontend: 'MarketplaceHome.tsx', backend: '/api/marketplace/home', database: 'apps, downloads, users', api: 'GET /api/marketplace/home', permission: 'Public', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'PUB-02', name: 'App & Game Discovery + Filters', module: 'Public Marketplace', frontend: 'DiscoveryView.tsx', backend: '/api/apps', database: 'apps, app_versions', api: 'GET /api/apps', permission: 'Public', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'PUB-03', name: 'Live Search & Autocomplete', module: 'Public Marketplace', frontend: 'Header.tsx', backend: '/api/search/autocomplete', database: 'apps', api: 'GET /api/search/autocomplete', permission: 'Public', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'PUB-04', name: 'App Details, Permissions & Version History', module: 'Public Marketplace', frontend: 'AppDetailsView.tsx', backend: '/api/apps/:slug', database: 'apps, app_versions, reviews, download_mirrors', api: 'GET /api/apps/:slug', permission: 'Public', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'PUB-05', name: 'QR Code Mobile Download Link', module: 'Public Marketplace', frontend: 'AppDetailsView.tsx', backend: '/api/apps/:slug/qr', database: 'apps', api: 'GET /api/apps/:slug/qr', permission: 'Public', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'PUB-06', name: 'Gemini AI Grounded Recommendations', module: 'Public Marketplace', frontend: 'MarketplaceHome.tsx, AppDetailsView.tsx', backend: 'server/integrations.ts', database: 'apps', api: 'POST /api/recommendations', permission: 'Public', testStatus: 'Needs GEMINI_API_KEY', status: 'CONFIGURATION_REQUIRED' },

  // Separated Auth & Accounts
  { id: 'AUTH-01', name: 'Standard User Portal (Separated Login/Register)', module: 'Authentication', frontend: 'AuthModal.tsx (user scope)', backend: '/api/auth/register, /api/auth/login', database: 'users, sessions, login_history', api: 'POST /api/auth/register, /login', permission: 'Public', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'AUTH-02', name: 'Developer Console Auth Portal (Separated Login/Register)', module: 'Authentication', frontend: 'DeveloperConsole.tsx (dev auth gate)', backend: '/api/auth/register (developer)', database: 'users, sessions', api: 'POST /api/auth/register, /login', permission: 'Public -> developer', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'AUTH-03', name: 'Private Super Admin Access Code Portal & RBAC Guard', module: 'Authentication', frontend: 'AdminPanel.tsx (distinct logo, hidden route)', backend: '/api/auth/admin-claim, requireRole(admin)', database: 'users, audit_logs', api: 'POST /api/auth/admin-claim', permission: 'Admin only (403 non-admin)', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'AUTH-04', name: 'RFC 6238 TOTP 2FA Setup, Verify & Disable', module: 'Authentication', frontend: 'UserPanel.tsx, AuthModal.tsx, AdminPanel.tsx', backend: 'server/security.ts', database: 'users.two_factor_*', api: 'POST /api/auth/2fa/*', permission: 'Authenticated', testStatus: 'Unit Tested', status: 'COMPLETED' },
  { id: 'AUTH-05', name: 'Active Session Listing & Revocation', module: 'Authentication', frontend: 'UserPanel.tsx', backend: '/api/auth/sessions', database: 'sessions', api: 'GET/DELETE /api/auth/sessions', permission: 'Authenticated', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'AUTH-06', name: 'Firebase Google Sign-In', module: 'Authentication', frontend: 'AuthModal.tsx notice', backend: 'Not provisioned in container', database: 'Firebase Auth', api: 'Firebase SDK', permission: 'Public', testStatus: 'Blocked by GCP project', status: 'CONFIGURATION_REQUIRED' },

  // User Dashboard
  { id: 'USR-01', name: 'User Downloads, Favorites, Wishlist & Follow Devs', module: 'User Panel', frontend: 'UserPanel.tsx', backend: '/api/user/dashboard', database: 'downloads, favorites, followed_developers', api: 'GET /api/user/dashboard', permission: 'Authenticated', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'USR-02', name: 'Ratings, Reviews & Account Deletion', module: 'User Panel', frontend: 'AppDetailsView.tsx, UserPanel.tsx', backend: '/api/user/reviews, /api/user/account', database: 'reviews, users', api: 'POST /api/user/reviews, DELETE /api/user/account', permission: 'Authenticated', testStatus: 'Verified', status: 'COMPLETED' },

  // Developer Console & APK Engine
  { id: 'DEV-01', name: 'Resumable Chunked APK/XAPK Upload Engine', module: 'Developer Console', frontend: 'DeveloperConsole.tsx', backend: '/api/dev/uploads/*', database: 'upload_sessions', api: 'POST /api/dev/uploads/init, PUT /chunk, POST /complete', permission: 'developer/admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'DEV-02', name: 'SHA-256, Zip Inspection, ABI & Framework Extraction', module: 'APK Processing', frontend: 'DeveloperConsole.tsx', backend: 'server/apk-inspector.ts', database: 'app_versions', api: 'POST /api/dev/uploads/:id/complete', permission: 'developer/admin', testStatus: 'Unit Tested', status: 'COMPLETED' },
  { id: 'DEV-03', name: 'Binary AndroidManifest & v2/v3/v4 apksigner Decode', module: 'APK Processing', frontend: 'Honest unavailable notes', backend: 'Requires aapt2 / apksigner binaries', database: 'app_versions', api: 'N/A', permission: 'System', testStatus: 'Binaries missing on host', status: 'CONFIGURATION_REQUIRED' },
  { id: 'DEV-04', name: 'Publishing Terms Acceptance & Immutable Versioning', module: 'Publishing', frontend: 'DeveloperConsole.tsx', backend: '/api/dev/apps, /api/dev/apps/:id/versions', database: 'apps, app_versions', api: 'POST /api/dev/apps', permission: 'developer/admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'DEV-05', name: 'Gemini AI Listing Draft Generator', module: 'Developer Console', frontend: 'DeveloperConsole.tsx', backend: '/api/dev/ai-listing', database: 'apps.ai_draft_flag', api: 'POST /api/dev/ai-listing', permission: 'developer/admin', testStatus: 'Needs GEMINI_API_KEY', status: 'CONFIGURATION_REQUIRED' },

  // Security Scanner & Quarantine
  { id: 'SEC-01', name: 'Static Malware Analyzer, Zip-Bomb & Zip-Slip Guards', module: 'Security Scanner', frontend: 'DeveloperConsole.tsx, AdminPanel.tsx', backend: 'server/apk-scanner.ts', database: 'security_scans, app_versions', api: 'POST /api/dev/versions/:id/scan', permission: 'developer/admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'SEC-02', name: 'Malware Signature Blocklist, Duplicate & Cert Continuity', module: 'Security Scanner', frontend: 'AdminPanel.tsx', backend: 'server/apk-scanner.ts', database: 'malware_signatures, security_scans', api: 'GET/POST/DELETE /api/admin/malware-signatures', permission: 'admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'SEC-03', name: 'Isolated Malware Quarantine & Publish Blocking', module: 'Security Scanner', frontend: 'AdminPanel.tsx, DeveloperConsole.tsx', backend: 'storage/quarantine/', database: 'app_versions.quarantined, apps.status', api: 'POST /api/admin/bulk-approval/*', permission: 'admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'SEC-04', name: 'VirusTotal API v3 Live Malware Intelligence', module: 'Security Scanner', frontend: 'Honest VT status display', backend: 'server/apk-scanner.ts', database: 'security_scans.virustotal_json', api: 'VirusTotal REST v3', permission: 'Server Secret', testStatus: 'Needs VIRUSTOTAL_API_KEY', status: 'CONFIGURATION_REQUIRED' },

  // Super Admin Panel & Bulk Approval
  { id: 'ADM-01', name: 'Real DB Stats Dashboard & Distinct Command Logo', module: 'Super Admin Panel', frontend: 'AdminPanel.tsx, AdminLogo.tsx', backend: '/api/admin/overview', database: 'All tables', api: 'GET /api/admin/overview', permission: 'admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'ADM-02', name: 'One-Click Bulk Approval (Preview -> Confirm -> Execute)', module: 'Super Admin Panel', frontend: 'AdminPanel.tsx', backend: 'server/approval-engine.ts', database: 'approval_runs, apps, audit_logs', api: 'POST /api/admin/bulk-approval/*', permission: 'admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'ADM-03', name: 'Independent Auto Approval Settings', module: 'Super Admin Panel', frontend: 'AdminPanel.tsx', backend: '/api/admin/auto-approval-settings', database: 'app_settings', api: 'GET/PATCH /api/admin/auto-approval-settings', permission: 'admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'ADM-04', name: 'Full Edit/Delete for Apps, Users, Admins, KYC & API Keys', module: 'Super Admin Panel', frontend: 'AdminPanel.tsx', backend: '/api/admin/apps, /users, /accounts, /api-keys', database: 'apps, users, api_keys', api: 'CRUD /api/admin/*', permission: 'admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'ADM-05', name: 'Immutable Audit Logs, IP Blocklist & Export', module: 'Super Admin Panel', frontend: 'AdminPanel.tsx', backend: '/api/admin/audit-export, /blocked-ips', database: 'audit_logs, blocked_ips', api: 'GET /api/admin/audit-export', permission: 'admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'ADM-06', name: 'Requirements Traceability Matrix & Checklist', module: 'Super Admin Panel', frontend: 'AdminPanel.tsx', backend: 'server/traceability.ts', database: 'traceability_notes', api: 'GET/PATCH /api/admin/traceability', permission: 'admin', testStatus: 'Verified', status: 'COMPLETED' },

  // Automation Center & Downloads
  { id: 'AUT-01', name: '12-Type Persistent Job Queue, Priority, Retry & Recovery', module: 'Automation Center', frontend: 'AutomationCenter.tsx', backend: 'server/jobs.ts', database: 'automation_jobs', api: 'GET/POST /api/automation/jobs', permission: 'admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'DL-01', name: 'Expiring HMAC-Signed Download URLs & Analytics', module: 'Downloads & CDN', frontend: 'AppDetailsView.tsx, AdminPanel.tsx', backend: '/api/downloads/:id/ticket, /file', database: 'downloads, download_mirrors', api: 'POST /ticket, GET /file', permission: 'Public (non-quarantined)', testStatus: 'Unit Tested', status: 'COMPLETED' },
  { id: 'DL-02', name: 'Google Cloud Storage / External CDN Bucket Sync', module: 'Downloads & CDN', frontend: 'AdminPanel.tsx status', backend: 'Local confined storage active', database: 'GCS bucket env needed', api: 'Cloud Storage SDK', permission: 'Server Secret', testStatus: 'Needs GCS credentials', status: 'CONFIGURATION_REQUIRED' },

  // Multi-Language & Theme
  { id: 'I18N-01', name: 'English, Hindi, Assamese, Bengali, Spanish + Dynamic CRUD', module: 'Multi-Language', frontend: 'AppContext.tsx, Header.tsx, AdminPanel.tsx', backend: '/api/i18n/*, /api/admin/languages', database: 'languages, translations', api: 'GET /api/i18n/*, CRUD /api/admin/*', permission: 'Public / admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'THM-01', name: 'Dark/Light Theme Toggle + Admin Default Theme Settings', module: 'Theme Management', frontend: 'AppContext.tsx, Header.tsx, AdminPanel.tsx', backend: '/api/admin/settings', database: 'app_settings', api: 'PATCH /api/admin/settings', permission: 'Public / admin', testStatus: 'Verified', status: 'COMPLETED' },

  // Advertisements, Payments & CMS
  { id: 'ADS-01', name: 'Ad Placements, Scheduling, Impressions, Clicks & Revenue', module: 'Advertisements', frontend: 'MarketplaceHome.tsx, AdminPanel.tsx', backend: '/api/ads/*, /api/admin/ads', database: 'advertisements', api: 'CRUD /api/admin/ads', permission: 'Public / admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'PAY-01', name: 'Subscription Plans, Invoices, Refunds & Revenue Reports', module: 'Payments & Billing', frontend: 'AdminPanel.tsx, DeveloperConsole.tsx', backend: '/api/plans, /api/dev/billing, /api/admin/payments', database: 'subscription_plans, subscriptions, payments, refunds', api: 'CRUD /api/admin/plans, /payments, /refunds', permission: 'dev/admin', testStatus: 'Verified (local ledger)', status: 'COMPLETED' },
  { id: 'PAY-02', name: 'Live Payment Gateway (Stripe / Razorpay Checkout)', module: 'Payments & Billing', frontend: 'Configuration notice', backend: 'Unconfigured intentionally', database: 'payments.gateway', api: 'External Gateway', permission: 'Server Secret', testStatus: 'Credentials required', status: 'CONFIGURATION_REQUIRED' },
  { id: 'CMS-01', name: 'News, App Updates, Game News, Blog, Banners & Collections', module: 'Content CMS', frontend: 'InfoPages.tsx, MarketplaceHome.tsx, AdminPanel.tsx', backend: '/api/content/*, /api/admin/news|collections|banners', database: 'news_articles, collections, homepage_banners', api: 'CRUD /api/admin/*', permission: 'Public / admin', testStatus: 'Verified', status: 'COMPLETED' },

  // Support, DMCA & Privacy
  { id: 'SUP-01', name: 'FAQ, Docs, Publishing Guidelines, Feedback & Ticket Replies', module: 'Support Center', frontend: 'InfoPages.tsx, UserPanel.tsx, AdminPanel.tsx', backend: '/api/content/faqs, /api/admin/tickets', database: 'faqs, support_tickets, reports', api: 'CRUD /api/admin/faqs, /tickets', permission: 'Public / user / admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'LEG-01', name: 'Privacy, Terms, Copyright, DMCA, Cookie Policies', module: 'Legal & Privacy', frontend: 'InfoPages.tsx', backend: '/api/dmca, /api/privacy/deletion-request', database: 'dmca_complaints, data_deletion_requests', api: 'POST /api/dmca, CRUD /api/admin/dmca', permission: 'Public / admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'LEG-02', name: 'DMCA Evidence Upload (Isolated Non-Public Storage)', module: 'Legal & Privacy', frontend: 'InfoPages.tsx, AdminPanel.tsx', backend: 'storage/evidence/', database: 'dmca_complaints.evidence_path', api: 'GET /api/admin/dmca/:id/evidence', permission: 'Admin-only download', testStatus: 'Verified', status: 'COMPLETED' },

  // System Settings, Backups & Database
  { id: 'SYS-01', name: 'Custom Domain, Timezone, Currency, Maintenance & Error Logs', module: 'System Settings', frontend: 'AdminPanel.tsx', backend: '/api/admin/settings, /error-logs', database: 'app_settings, error_logs', api: 'GET/PATCH /api/admin/settings', permission: 'admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'SYS-02', name: 'SQLite Database Backup & Restore', module: 'System Settings', frontend: 'AdminPanel.tsx', backend: '/api/admin/backups/*', database: 'storage/backups/', api: 'POST /api/admin/backups, /restore', permission: 'admin', testStatus: 'Verified', status: 'COMPLETED' },
  { id: 'SYS-03', name: 'Cloud SQL PostgreSQL Primary Database', module: 'Infrastructure', frontend: 'System status', backend: 'SQLite active in container', database: 'Cloud SQL unprovisioned', api: 'Cloud SQL / Drizzle', permission: 'GCP Project', testStatus: 'Project unavailable in sandbox', status: 'CONFIGURATION_REQUIRED' },
  { id: 'SYS-04', name: 'SMTP Transactional Email & Web Push Credentials', module: 'Infrastructure', frontend: 'AdminPanel.tsx status', backend: 'Env vars required', database: 'app_settings', api: 'SMTP / Web Push', permission: 'Server Secret', testStatus: 'Credentials required', status: 'CONFIGURATION_REQUIRED' },
];

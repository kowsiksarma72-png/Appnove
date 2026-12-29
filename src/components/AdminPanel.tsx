import { useEffect, useState, type FormEvent } from 'react';
import {
  RefreshCw,
  CheckCircle2,
  Ban,
  AlertTriangle,
  Database,
  KeyRound,
  Cpu,
  Trash2,
  Plus,
  Lock,
  ArrowLeft,
} from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { apiFetch, getAuthToken, isUnauthorizedError } from '../lib/api';
import { useApp, isAuthorizedSuperAdmin } from '../context/AppContext';
import type { AppSummary, PublicUser } from '../types/appnova';
import { formatBytes, formatDateShort } from '../utils/marketplace';
import { AdminLogo } from './AdminLogo';
import { WorkspaceCloseButton } from './WorkspaceCloseButton';
import {
  AdminLanguagesTab,
  AdminAdsTab,
  AdminBillingTab,
  AdminCmsTab,
  AdminDmcaAndPrivacyTab,
  AdminTraceabilityTab,
  AdminAccountsTab,
} from './AdminAdvancedTabs';

interface AdminOverview {
  stats: Record<string, number>;
  apps: AppSummary[];
  users: Array<{
    id: string;
    email: string;
    name: string;
    role: string;
    adminRole: string;
    kycStatus: string;
    twoFactorEnabled: boolean;
    companyName: string;
    suspended: boolean;
    banned: boolean;
    createdAt: string;
  }>;
  reports: Array<Record<string, unknown>>;
  tickets: Array<Record<string, unknown>>;
  auditLogs: Array<Record<string, unknown>>;
  loginHistory: Array<Record<string, unknown>>;
  securityScans: Array<Record<string, unknown>>;
  malwareSignatures: Array<Record<string, unknown>>;
  approvalRuns: Array<Record<string, unknown>>;
  apiKeys: Array<Record<string, unknown>>;
  blockedIps: Array<Record<string, unknown>>;
  newsArticles: Array<Record<string, unknown>>;
  backups: Array<{ filename: string; sizeBytes: number; createdAt: string }>;
  subscriberCount: number;
  settings: Record<string, unknown>;
  autoApprovalSettings: Record<string, unknown>;
  storage: { dbSizeBytes: number; packagesBytes: number; quarantineBytes: number; backupsBytes: number; quarantineFileCount: number };
  integrations: Record<string, Record<string, unknown>>;
}

interface EligibilityItem {
  appId: string;
  appName: string;
  packageName: string;
  developerName: string;
  versionName: string | null;
  eligible: boolean;
  blockReasons: string[];
  scanStatus: string;
  riskScore: number;
}

interface BulkPreview {
  totalPending: number;
  eligible: EligibilityItem[];
  blocked: EligibilityItem[];
}

interface BulkResult {
  runId: string;
  eligibleCount: number;
  approvedCount: number;
  publishedCount: number;
  skippedCount: number;
  blockedCount: number;
  failedCount: number;
  details: Array<{ appId: string; appName: string; outcome: string; reasons: string[] }>;
}

interface AnalyticsData {
  totals: { requested: number; completed: number; failed: number; uniqueSessions: number };
  dailySeries: Array<{ day: string; downloads: number; failed: number; visitors: number }>;
  byDevice: Array<{ name: string; value: number }>;
  byBrowser: Array<{ name: string; value: number }>;
  byAndroid: Array<{ name: string; value: number }>;
}

type AdminTab =
  | 'dashboard'
  | 'bulk'
  | 'auto'
  | 'apps'
  | 'users'
  | 'accounts'
  | 'security'
  | 'analytics'
  | 'reports'
  | 'languages'
  | 'ads'
  | 'billing'
  | 'cms'
  | 'dmca'
  | 'traceability'
  | 'system';

export function AdminPanel() {
  const { user, setSession, showToast, navigate, refreshPublicConfig } = useApp();
  const [tab, setTab] = useState<AdminTab>('dashboard');
  const [data, setData] = useState<AdminOverview | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(false);

  // Admin Gmail + Password / Access Code unlock gate
  const [adminUnlocked, setAdminUnlocked] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem('appnova_admin_unlocked') === '1';
    } catch {
      return false;
    }
  });
  const [unlockEmail, setUnlockEmail] = useState(user?.email || '');
  const [unlockCredential, setUnlockCredential] = useState('');
  const [unlockTotp, setUnlockTotp] = useState('');
  const [unlockNeeds2fa, setUnlockNeeds2fa] = useState(false);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockError, setUnlockError] = useState('');

  // Bulk approval state
  const [bulkPreview, setBulkPreview] = useState<BulkPreview | null>(null);
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Auto approval settings
  const [autoForm, setAutoForm] = useState<Record<string, unknown>>({});

  // Marketplace settings
  const [settingsForm, setSettingsForm] = useState<Record<string, unknown>>({});

  // Security / System forms
  const [sigHash, setSigHash] = useState('');
  const [sigLabel, setSigLabel] = useState('');
  const [newKeyName, setNewKeyName] = useState('');
  const [issuedRawKey, setIssuedRawKey] = useState('');
  const [blockIp, setBlockIp] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [newsTitle, setNewsTitle] = useState('');
  const [newsCat, setNewsCat] = useState('Security');
  const [newsSummary, setNewsSummary] = useState('');
  const [newsBody, setNewsBody] = useState('');

  const handleSessionExpired = (message?: string) => {
    try {
      window.sessionStorage.removeItem('appnova_admin_unlocked');
    } catch {
      // ignore storage errors
    }
    setAdminUnlocked(false);
    setSession(null, null);
    setUnlockCredential('');
    setUnlockTotp('');
    setUnlockNeeds2fa(false);
    setUnlockError(message || 'Your admin session expired. Please sign in again to continue.');
  };

  const loadOverview = async () => {
    if (!getAuthToken()) {
      handleSessionExpired();
      return;
    }
    setLoading(true);
    try {
      const [ov, an] = await Promise.all([
        apiFetch<AdminOverview>('/api/admin/overview'),
        apiFetch<AnalyticsData>('/api/admin/analytics'),
      ]);
      setData(ov);
      setAnalytics(an);
      setAutoForm(ov.autoApprovalSettings);
      setSettingsForm(ov.settings);
    } catch (err) {
      if (isUnauthorizedError(err)) {
        handleSessionExpired('Authentication required. Please unlock the Super Admin Panel again.');
        return;
      }
      showToast(err instanceof Error ? err.message : 'Unable to load admin panel.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const isAdminSessionActive = Boolean(user && isAuthorizedSuperAdmin(user) && user.role === 'admin' && adminUnlocked && getAuthToken());

  useEffect(() => {
    if (isAdminSessionActive) {
      void loadOverview();
    }
  }, [isAdminSessionActive]);

  const handleCloseAdmin = () => {
    try {
      window.sessionStorage.removeItem('appnova_admin_unlocked');
    } catch {
      // ignore storage errors
    }
    setAdminUnlocked(false);
    setUnlockCredential('');
    setUnlockTotp('');
    setUnlockNeeds2fa(false);
    setUnlockError('');
    navigate({ page: 'home' });
  };

  const handleAdminUnlock = async (e: FormEvent) => {
    e.preventDefault();
    setUnlockBusy(true);
    setUnlockError('');
    try {
      const res = await apiFetch<{
        token?: string;
        user?: PublicUser;
        unlocked?: boolean;
        requiresTwoFactor?: boolean;
        message?: string;
      }>('/api/auth/admin-unlock', {
        method: 'POST',
        body: JSON.stringify({
          email: unlockEmail.trim(),
          credential: unlockCredential,
          ...(unlockNeeds2fa ? { totpCode: unlockTotp.trim() } : {}),
        }),
      });
      if (res.requiresTwoFactor) {
        setUnlockNeeds2fa(true);
        setUnlockError(res.message || 'Enter your 6-digit authenticator code.');
        return;
      }
      if (res.token && res.user) {
        setSession(res.token, res.user);
        try {
          window.sessionStorage.setItem('appnova_admin_unlocked', '1');
        } catch {
          // ignore storage errors
        }
        setAdminUnlocked(true);
        setUnlockCredential('');
        setUnlockTotp('');
        setUnlockNeeds2fa(false);
        showToast('Super Admin Command Center unlocked.', 'success');
      }
    } catch (err) {
      setUnlockError(err instanceof Error ? err.message : 'Unable to unlock Super Admin Panel.');
    } finally {
      setUnlockBusy(false);
    }
  };

  // Block standard users & developers signed in with non-owner accounts
  if (user && !isAuthorizedSuperAdmin(user)) {
    return (
      <main className="min-h-[calc(100vh-140px)] flex items-center justify-center px-4 py-16">
        <div className="max-w-md w-full text-center space-y-4">
          <p className="text-sm font-mono uppercase tracking-[0.25em] text-slate-400">404</p>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Page not found</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            The page you requested does not exist or is not available for your account.
          </p>
          <button
            type="button"
            onClick={() => navigate({ page: 'home' })}
            className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center gap-2"
          >
            <ArrowLeft className="w-4 h-4" /> Close &amp; Return Home
          </button>
        </div>
      </main>
    );
  }

  // Require Admin Gmail + Admin Password / Access Code to open Command Center
  if (!isAdminSessionActive) {
    return (
      <main className="min-h-[calc(100vh-140px)] flex items-center justify-center px-4 py-12">
        <div className="relative w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1221] shadow-2xl p-7 space-y-6">
          <div className="absolute top-4 right-4">
            <WorkspaceCloseButton onClose={handleCloseAdmin} label="Close" />
          </div>
          <div className="flex flex-col items-center text-center gap-3 pt-4">
            <AdminLogo size="lg" />
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-slate-500 dark:text-slate-400">
              <Lock className="w-3.5 h-3.5 text-sky-500" />
              Admin Verification Required
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enter your authorized Super Admin Gmail and Admin Password or Access Code to open the panel.
            </p>
          </div>

          {unlockError && (
            <div className="rounded-lg border border-red-300 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {unlockError}
            </div>
          )}

          <form onSubmit={handleAdminUnlock} className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Admin Gmail</span>
              <input
                required
                type="email"
                value={unlockEmail}
                onChange={(e) => setUnlockEmail(e.target.value)}
                placeholder="Authorized admin Gmail"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Admin Password / Access Code</span>
              <input
                required
                type="password"
                value={unlockCredential}
                onChange={(e) => setUnlockCredential(e.target.value)}
                placeholder="Enter admin password or code"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm"
              />
            </label>
            {unlockNeeds2fa && (
              <label className="block space-y-1">
                <span className="font-semibold text-sky-600 dark:text-sky-400">6-Digit Authenticator Code (2FA)</span>
                <input
                  required
                  inputMode="numeric"
                  maxLength={6}
                  value={unlockTotp}
                  onChange={(e) => setUnlockTotp(e.target.value.replace(/\D/g, ''))}
                  placeholder="123456"
                  className="w-full rounded-lg border border-sky-400 dark:border-sky-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm font-mono tracking-widest"
                />
              </label>
            )}
            <button
              type="submit"
              disabled={unlockBusy}
              className="w-full py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
            >
              {unlockBusy ? 'Verifying...' : 'Open Super Admin Panel'}
            </button>
          </form>
        </div>
      </main>
    );
  }

  const runBulkPreview = async () => {
    setBulkBusy(true);
    setBulkResult(null);
    try {
      const preview = await apiFetch<BulkPreview>('/api/admin/bulk-approval/preview', { method: 'POST', body: JSON.stringify({}) });
      setBulkPreview(preview);
      setBulkConfirmOpen(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Preview failed.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const executeBulkApprove = async () => {
    setBulkBusy(true);
    try {
      const res = await apiFetch<BulkResult>('/api/admin/bulk-approval/execute', {
        method: 'POST',
        body: JSON.stringify({ confirmed: true }),
      });
      setBulkResult(res);
      setBulkConfirmOpen(false);
      showToast(`Bulk approval finished: ${res.publishedCount} published, ${res.blockedCount} blocked.`, 'success');
      void loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Bulk approval failed.', 'error');
    } finally {
      setBulkBusy(false);
    }
  };

  const saveAutoSettings = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/auto-approval-settings', { method: 'PATCH', body: JSON.stringify(autoForm) });
      showToast('Auto-approval settings saved.', 'success');
      void loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    }
  };

  const saveMarketplaceSettings = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/settings', { method: 'PATCH', body: JSON.stringify(settingsForm) });
      showToast('Marketplace settings updated.', 'success');
      await refreshPublicConfig();
      void loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    }
  };

  const updateApp = async (appId: string, body: Record<string, unknown>) => {
    try {
      await apiFetch(`/api/admin/apps/${appId}`, { method: 'PATCH', body: JSON.stringify(body) });
      showToast('App updated.', 'success');
      void loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const deleteApp = async (appId: string) => {
    try {
      await apiFetch(`/api/admin/apps/${appId}`, { method: 'DELETE' });
      showToast('App deleted.', 'info');
      void loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
    }
  };

  const updateUser = async (userId: string, body: Record<string, unknown>) => {
    try {
      await apiFetch(`/api/admin/users/${userId}`, { method: 'PATCH', body: JSON.stringify(body) });
      showToast('Account updated.', 'success');
      void loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const deleteUser = async (userId: string) => {
    try {
      await apiFetch(`/api/admin/users/${userId}`, { method: 'DELETE' });
      showToast('Account deleted.', 'info');
      void loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
    }
  };

  const addMalwareSig = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/malware-signatures', { method: 'POST', body: JSON.stringify({ sha256: sigHash, label: sigLabel, severity: 'critical' }) });
      setSigHash('');
      setSigLabel('');
      showToast('Malware signature added to blocklist.', 'success');
      void loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add signature.', 'error');
    }
  };

  const createApiKey = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ rawKey: string }>('/api/admin/api-keys', { method: 'POST', body: JSON.stringify({ name: newKeyName, scopes: ['read:catalog'] }) });
      setIssuedRawKey(res.rawKey);
      setNewKeyName('');
      showToast('API key generated. Copy it now.', 'success');
      void loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to generate API key.', 'error');
    }
  };

  const addBlockedIp = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/blocked-ips', { method: 'POST', body: JSON.stringify({ ipAddress: blockIp, reason: blockReason }) });
      setBlockIp('');
      setBlockReason('');
      showToast('IP address blocked.', 'success');
      void loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to block IP.', 'error');
    }
  };

  const addNews = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/news', { method: 'POST', body: JSON.stringify({ title: newsTitle, category: newsCat, summary: newsSummary, body: newsBody }) });
      setNewsTitle(''); setNewsSummary(''); setNewsBody('');
      showToast('Article published.', 'success');
      void loadOverview();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to publish article.', 'error');
    }
  };

  const runBackup = async () => {
    try {
      await apiFetch('/api/automation/jobs', { method: 'POST', body: JSON.stringify({ jobType: 'backup' }) });
      showToast('Database backup job queued.', 'success');
      setTimeout(() => void loadOverview(), 1500);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Backup failed.', 'error');
    }
  };

  const stats = data?.stats || {};
  const runtime = data?.integrations?.runtime || {};

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <AdminLogo size="md" />
          <p className="text-xs text-slate-500 dark:text-slate-400">Real-time database controls, bulk approval, security quarantine, CMS, ads, billing, languages &amp; traceability.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button type="button" onClick={() => navigate({ page: 'automation' })} className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500">
            Automation Center
          </button>
          <button type="button" onClick={() => void loadOverview()} className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <WorkspaceCloseButton onClose={handleCloseAdmin} label="Close" />
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200 dark:border-slate-800">
        {([
          ['dashboard', 'Dashboard'],
          ['bulk', 'Bulk Approval'],
          ['auto', 'Auto Approval'],
          ['apps', 'Apps & Versions'],
          ['users', 'Users & KYC'],
          ['accounts', 'Admin Accounts'],
          ['security', 'Security'],
          ['analytics', 'Analytics'],
          ['reports', 'Tickets & Reports'],
          ['languages', 'Languages'],
          ['ads', 'Advertisements'],
          ['billing', 'Billing & Plans'],
          ['cms', 'CMS & Content'],
          ['dmca', 'DMCA & Privacy'],
          ['traceability', 'Traceability Matrix'],
          ['system', 'System & Backups'],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3 py-2 text-xs font-semibold rounded-t-lg whitespace-nowrap shrink-0 border-b-2 transition-colors ${
              tab === key
                ? 'border-sky-500 text-sky-600 dark:text-sky-400 bg-sky-50/50 dark:bg-sky-500/10'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {!data ? (
        <div className="py-12 text-center text-sm text-slate-500">Loading real database statistics...</div>
      ) : (
        <>
          {/* DASHBOARD TAB */}
          {tab === 'dashboard' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {[
                  ['Total Apps', stats.totalApps],
                  ['Total Games', stats.totalGames],
                  ['Total Visitors', stats.totalVisitors],
                  ['Daily Visitors', stats.dailyVisitors],
                  ['Monthly Visitors', stats.monthlyVisitors],
                  ['Registered Users', stats.registeredUsers],
                  ['Total Developers', stats.totalDevelopers],
                  ['Verified Developers', stats.verifiedDevelopers],
                  ['Total Downloads', stats.totalDownloads],
                  ['Failed Downloads', stats.failedDownloads],
                  ['Pending Apps', stats.pendingApps],
                  ['Approved Apps', stats.approvedApps],
                  ['Rejected Apps', stats.rejectedApps],
                  ['Suspended Apps', stats.suspendedApps],
                  ['Malware Alerts', stats.malwareAlerts],
                  ['Quarantined Files', stats.quarantinedApps],
                  ['Failed Uploads', stats.failedUploads],
                  ['Failed Jobs', stats.failedJobs],
                  ['Subscribers', data.subscriberCount],
                  ['Monthly Revenue', `$${((stats.monthlyRevenueCents || 0) / 100).toFixed(2)}`],
                ].map(([label, val]) => (
                  <div key={String(label)} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4">
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{String(label)}</p>
                    <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">{String(val ?? 0)}</p>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Connected Services & Runtime Status</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  {Object.entries(data.integrations).map(([key, info]) => (
                    <div key={key} className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-1">
                      <p className="font-semibold text-slate-900 dark:text-white capitalize">{key}</p>
                      <p className="text-slate-500 dark:text-slate-400 break-words">
                        {String(info.provider || info.note || (info.configured === true ? 'Configured' : info.configured === false ? 'Not configured' : info.nodeVersion || 'Active'))}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* ONE-CLICK BULK APPROVAL TAB */}
          {tab === 'bulk' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold text-blue-600 dark:text-blue-400 uppercase tracking-wide">One-Click Bulk Approval</p>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white mt-1">Evaluate & publish every eligible pending app</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                    Checks ALL pending database submissions for developer status, KYC, ownership, listing fields, APK integrity, signature continuity, malware scan status, and DMCA blocks.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => void runBulkPreview()}
                  className="px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  APPROVE ALL ELIGIBLE PENDING APPS
                </button>
              </div>

              {bulkConfirmOpen && bulkPreview && (
                <div className="rounded-2xl border-2 border-blue-500 bg-blue-50/40 dark:bg-blue-950/20 p-6 space-y-4">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">Confirm Bulk Approval Batch</h3>
                  <div className="grid grid-cols-3 gap-4 text-center">
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-3 border border-slate-200 dark:border-slate-800">
                      <p className="text-2xl font-bold tabular-nums">{bulkPreview.totalPending}</p>
                      <p className="text-xs text-slate-500">Total Pending</p>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-3 border border-emerald-300 dark:border-emerald-900">
                      <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">{bulkPreview.eligible.length}</p>
                      <p className="text-xs text-slate-500">Eligible</p>
                    </div>
                    <div className="rounded-lg bg-white dark:bg-slate-900 p-3 border border-amber-300 dark:border-amber-900">
                      <p className="text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">{bulkPreview.blocked.length}</p>
                      <p className="text-xs text-slate-500">Blocked</p>
                    </div>
                  </div>
                  {bulkPreview.blocked.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Blocked Applications & Reasons:</p>
                      {bulkPreview.blocked.map((item) => (
                        <div key={item.appId} className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3 text-xs">
                          <p className="font-semibold text-slate-900 dark:text-white">{item.appName} <span className="text-slate-400 font-mono">({item.packageName})</span></p>
                          <ul className="mt-1 space-y-0.5 text-amber-700 dark:text-amber-400 list-disc list-inside">
                            {item.blockReasons.map((r, i) => <li key={i}>{r}</li>)}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex items-center gap-3 pt-2">
                    <button type="button" disabled={bulkBusy} onClick={() => void executeBulkApprove()} className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold">
                      Confirm & Publish {bulkPreview.eligible.length} Eligible App(s)
                    </button>
                    <button type="button" onClick={() => setBulkConfirmOpen(false)} className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-sm text-slate-700 dark:text-slate-300">
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {bulkResult && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Last Execution Summary ({bulkResult.runId})</h3>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center text-xs">
                    {[
                      ['Eligible', bulkResult.eligibleCount],
                      ['Approved', bulkResult.approvedCount],
                      ['Published', bulkResult.publishedCount],
                      ['Skipped', bulkResult.skippedCount],
                      ['Blocked', bulkResult.blockedCount],
                      ['Failed', bulkResult.failedCount],
                    ].map(([lbl, n]) => (
                      <div key={String(lbl)} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2">
                        <p className="font-bold text-base tabular-nums">{String(n)}</p>
                        <p className="text-slate-500">{String(lbl)}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Approval Run History</h3>
                {data.approvalRuns.length === 0 ? (
                  <p className="text-xs text-slate-500">No bulk or automatic approval runs recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
                        <tr><th className="py-2 pr-3">Run ID</th><th className="py-2 pr-3">Mode</th><th className="py-2 pr-3">Published</th><th className="py-2 pr-3">Blocked</th><th className="py-2 pr-3">Skipped</th><th className="py-2">Date</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {data.approvalRuns.map((r) => (
                          <tr key={String(r.id)}>
                            <td className="py-2 pr-3 font-mono">{String(r.id)}</td>
                            <td className="py-2 pr-3">{String(r.mode)}</td>
                            <td className="py-2 pr-3 tabular-nums">{String(r.published_count)}</td>
                            <td className="py-2 pr-3 tabular-nums">{String(r.blocked_count)}</td>
                            <td className="py-2 pr-3 tabular-nums">{String(r.skipped_count)}</td>
                            <td className="py-2">{formatDateShort(String(r.created_at))}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* AUTO APPROVAL SETTINGS TAB */}
          {tab === 'auto' && (
            <form onSubmit={saveAutoSettings} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-4 max-w-2xl">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Independent Auto Approval Settings</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Auto-approval never bypasses malware blocks, invalid signatures, cert mismatch, unresolved DMCA reports, or critical findings.</p>
              {([
                ['enabled', 'Enable Automatic Approval Engine'],
                ['requireVerifiedKyc', 'Require Verified Developer KYC'],
                ['requirePrivacyAndSupport', 'Require Privacy Policy URL & Support Email'],
                ['requireCleanVirusTotal', 'Require Verified Clean VirusTotal Scan'],
                ['requireValidSignature', 'Require Valid Signing Certificate'],
                ['notifyDeveloper', 'Notify Developer on Auto-Publish'],
                ['notifyAdmin', 'Notify Admin on Auto-Publish'],
                ['allowAiDraftUnreviewed', 'Allow Unreviewed AI Draft Listings'],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800 text-sm cursor-pointer">
                  <span className="text-slate-800 dark:text-slate-200">{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(autoForm[key])}
                    onChange={(e) => setAutoForm((prev) => ({ ...prev, [key]: e.target.checked }))}
                    className="w-4 h-4 accent-blue-600"
                  />
                </label>
              ))}
              <label className="block text-sm">
                <span className="text-slate-700 dark:text-slate-300 font-medium">Maximum allowed risk score (0–100)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={Number(autoForm.maxRiskScore ?? 25)}
                  onChange={(e) => setAutoForm((prev) => ({ ...prev, maxRiskScore: Number(e.target.value) }))}
                  className="mt-1 w-32 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-sm"
                />
              </label>
              <button type="submit" className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold">
                Save Auto Approval Settings
              </button>
            </form>
          )}

          {/* APPS TAB */}
          {tab === 'apps' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 overflow-x-auto">
              {data.apps.length === 0 ? (
                <p className="text-sm text-slate-500 py-8 text-center">No apps uploaded yet. Developers can submit real APK/XAPK packages in the Developer Console.</p>
              ) : (
                <table className="w-full text-xs">
                  <thead className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr><th className="py-2 pr-3">App</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Scan / Risk</th><th className="py-2 pr-3">Flags</th><th className="py-2">Actions</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.apps.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2.5 pr-3"><p className="font-semibold text-slate-900 dark:text-white">{a.name}</p><p className="text-slate-400 font-mono">{a.packageName}</p></td>
                        <td className="py-2.5 pr-3 capitalize">{a.status}</td>
                        <td className="py-2.5 pr-3">{a.scanStatus} · {a.riskScore ?? 0}/100</td>
                        <td className="py-2.5 pr-3 space-x-2">
                          <button type="button" onClick={() => void updateApp(a.id, { featured: !a.featured })} className={a.featured ? 'text-blue-600 font-semibold' : 'text-slate-400'}>Featured</button>
                          <button type="button" onClick={() => void updateApp(a.id, { editorsChoice: !a.editorsChoice })} className={a.editorsChoice ? 'text-emerald-600 font-semibold' : 'text-slate-400'}>Editor</button>
                        </td>
                        <td className="py-2.5 space-x-2 whitespace-nowrap">
                          <button type="button" onClick={() => void updateApp(a.id, { status: 'published' })} className="text-emerald-600 hover:underline">Publish</button>
                          <button type="button" onClick={() => void updateApp(a.id, { status: 'rejected' })} className="text-amber-600 hover:underline">Reject</button>
                          <button type="button" onClick={() => void updateApp(a.id, { status: 'suspended' })} className="text-orange-600 hover:underline">Suspend</button>
                          <button type="button" onClick={() => void deleteApp(a.id)} className="text-red-600 hover:underline">Delete</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* USERS & KYC TAB */}
          {tab === 'users' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr><th className="py-2 pr-3">Account</th><th className="py-2 pr-3">Role</th><th className="py-2 pr-3">KYC</th><th className="py-2 pr-3">2FA</th><th className="py-2">Actions</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2.5 pr-3"><p className="font-semibold text-slate-900 dark:text-white">{u.name}</p><p className="text-slate-400">{u.email}</p></td>
                      <td className="py-2.5 pr-3 capitalize">{u.role} {u.role === 'admin' ? `(${u.adminRole})` : ''}</td>
                      <td className="py-2.5 pr-3 capitalize">{u.kycStatus}</td>
                      <td className="py-2.5 pr-3">{u.twoFactorEnabled ? 'Enabled' : 'Off'}</td>
                      <td className="py-2.5 space-x-2 whitespace-nowrap">
                        <button type="button" onClick={() => void updateUser(u.id, { kycStatus: 'verified' })} className="text-emerald-600 hover:underline">Verify KYC</button>
                        <button type="button" onClick={() => void updateUser(u.id, { suspended: !u.suspended })} className="text-amber-600 hover:underline">{u.suspended ? 'Restore' : 'Suspend'}</button>
                        <button type="button" onClick={() => void updateUser(u.id, { banned: !u.banned })} className="text-orange-600 hover:underline">{u.banned ? 'Unban' : 'Ban'}</button>
                        {u.id !== user?.id && (
                          <button type="button" onClick={() => void deleteUser(u.id)} className="text-red-600 hover:underline">Delete</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* SECURITY & QUARANTINE TAB */}
          {tab === 'security' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form onSubmit={addMalwareSig} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Known Malware SHA-256 Blocklist</h2>
                  <input required placeholder="64-char SHA-256 hex digest" value={sigHash} onChange={(e) => setSigHash(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono" />
                  <input required placeholder="Malware family / label" value={sigLabel} onChange={(e) => setSigLabel(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs" />
                  <button type="submit" className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5" /> Add to Blocklist
                  </button>
                  <div className="pt-2 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {data.malwareSignatures.map((s) => (
                      <div key={String(s.id)} className="py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-800 dark:text-slate-200">{String(s.label)}</p>
                          <p className="font-mono text-[11px] text-slate-400 truncate">{String(s.sha256)}</p>
                        </div>
                        <button type="button" onClick={() => void apiFetch(`/api/admin/malware-signatures/${s.id}`, { method: 'DELETE' }).then(() => loadOverview())} className="text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
                      </div>
                    ))}
                  </div>
                </form>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-2">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-amber-500" /> Quarantined Storage Vault</h2>
                  <p className="text-xs text-slate-500">Isolated directory with zero public download access.</p>
                  <div className="grid grid-cols-2 gap-3 pt-2 text-xs">
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-slate-500">Quarantined files</p>
                      <p className="text-xl font-bold tabular-nums">{data.storage.quarantineFileCount}</p>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                      <p className="text-slate-500">Vault size</p>
                      <p className="text-xl font-bold tabular-nums">{formatBytes(data.storage.quarantineBytes)}</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 overflow-x-auto">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Security Scan History</h2>
                {data.securityScans.length === 0 ? (
                  <p className="text-xs text-slate-500">No security scans recorded yet.</p>
                ) : (
                  <table className="w-full text-xs">
                    <thead className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr><th className="py-2 pr-3">App / Version</th><th className="py-2 pr-3">Engine</th><th className="py-2 pr-3">Verdict</th><th className="py-2 pr-3">Risk</th><th className="py-2 pr-3">Continuity</th><th className="py-2">Date</th></tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.securityScans.map((sc) => (
                        <tr key={String(sc.id)}>
                          <td className="py-2 pr-3">{String(sc.app_name || 'App')} v{String(sc.version_name || '')}</td>
                          <td className="py-2 pr-3">{String(sc.engine)}</td>
                          <td className="py-2 pr-3 font-semibold">{String(sc.verdict)}</td>
                          <td className="py-2 pr-3 tabular-nums">{String(sc.risk_score)}/100</td>
                          <td className="py-2 pr-3">{String(sc.cert_continuity)}</td>
                          <td className="py-2">{formatDateShort(String(sc.created_at))}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* ANALYTICS TAB */}
          {tab === 'analytics' && analytics && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  ['Download Requests', analytics.totals.requested],
                  ['Successful Downloads', analytics.totals.completed],
                  ['Failed Downloads', analytics.totals.failed],
                  ['Unique Sessions', analytics.totals.uniqueSessions],
                ].map(([lbl, v]) => (
                  <div key={String(lbl)} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4">
                    <p className="text-xs text-slate-500">{String(lbl)}</p>
                    <p className="text-2xl font-bold tabular-nums mt-1">{String(v)}</p>
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-4">14-Day Visitors & Downloads</h2>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={analytics.dailySeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.25} />
                      <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Area type="monotone" dataKey="visitors" stroke="#3B82F6" fill="#3B82F6" fillOpacity={0.18} />
                      <Area type="monotone" dataKey="downloads" stroke="#10B981" fill="#10B981" fillOpacity={0.18} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {/* REPORTS & TICKETS */}
          {tab === 'reports' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">DMCA, Malware & Abuse Reports</h2>
                {data.reports.length === 0 ? <p className="text-xs text-slate-500">No reports filed.</p> : data.reports.map((r) => (
                  <div key={String(r.id)} className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 text-xs space-y-1">
                    <p className="font-semibold text-slate-900 dark:text-white">{String(r.subject)} ({String(r.report_type)})</p>
                    <p className="text-slate-500">{String(r.details)}</p>
                    <div className="flex gap-3 pt-1">
                      <button type="button" onClick={() => void apiFetch(`/api/admin/reports/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) }).then(() => loadOverview())} className="text-emerald-600 hover:underline">Resolve</button>
                      <button type="button" onClick={() => void apiFetch(`/api/admin/reports/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'dismissed' }) }).then(() => loadOverview())} className="text-slate-500 hover:underline">Dismiss</button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Support Tickets</h2>
                {data.tickets.length === 0 ? <p className="text-xs text-slate-500">No support tickets open.</p> : data.tickets.map((t) => (
                  <div key={String(t.id)} className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 text-xs space-y-1">
                    <p className="font-semibold text-slate-900 dark:text-white">{String(t.subject)} · {String(t.user_email)}</p>
                    <p className="text-slate-500">{String(t.message)}</p>
                    <button type="button" onClick={() => void apiFetch(`/api/admin/tickets/${t.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'resolved' }) }).then(() => loadOverview()).catch((err) => isUnauthorizedError(err) ? handleSessionExpired() : showToast(err instanceof Error ? err.message : 'Action failed.', 'error'))} className="text-emerald-600 hover:underline">Mark Resolved</button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ADVANCED MANAGEMENT TABS */}
          {tab === 'accounts' && <AdminAccountsTab onRefresh={() => void loadOverview()} onAuthExpired={handleSessionExpired} />}
          {tab === 'languages' && <AdminLanguagesTab onAuthExpired={handleSessionExpired} />}
          {tab === 'ads' && <AdminAdsTab onAuthExpired={handleSessionExpired} />}
          {tab === 'billing' && <AdminBillingTab onAuthExpired={handleSessionExpired} />}
          {tab === 'cms' && <AdminCmsTab onAuthExpired={handleSessionExpired} />}
          {tab === 'dmca' && <AdminDmcaAndPrivacyTab onAuthExpired={handleSessionExpired} />}
          {tab === 'traceability' && <AdminTraceabilityTab onAuthExpired={handleSessionExpired} />}

          {/* SYSTEM, API KEYS, IP BLOCKS, BACKUPS & AUDIT */}
          {tab === 'system' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4">
                  <p className="text-slate-500 flex items-center gap-1"><Cpu className="w-3.5 h-3.5" /> Server Memory</p>
                  <p className="text-lg font-bold tabular-nums mt-1">{String(runtime.rssMb ?? 0)} MB RSS</p>
                  <p className="text-slate-400">Free: {String(runtime.freeMemMb ?? 0)} MB / {String(runtime.totalMemMb ?? 0)} MB</p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4">
                  <p className="text-slate-500">CPU / Uptime</p>
                  <p className="text-lg font-bold tabular-nums mt-1">{String(runtime.cpuCount ?? 1)} cores</p>
                  <p className="text-slate-400">Up {String(runtime.uptimeSeconds ?? 0)}s</p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4">
                  <p className="text-slate-500 flex items-center gap-1"><Database className="w-3.5 h-3.5" /> Database Size</p>
                  <p className="text-lg font-bold tabular-nums mt-1">{formatBytes(data.storage.dbSizeBytes)}</p>
                  <p className="text-slate-400">Packages: {formatBytes(data.storage.packagesBytes)}</p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 flex flex-col justify-between">
                  <p className="text-slate-500">Backups ({data.backups.length})</p>
                  <button type="button" onClick={() => void runBackup()} className="mt-2 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold">Create Snapshot</button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form onSubmit={saveMarketplaceSettings} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 text-xs">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Platform Settings</h2>
                  <label className="flex items-center justify-between"><span>Maintenance Mode</span><input type="checkbox" checked={Boolean(settingsForm.maintenanceMode)} onChange={(e) => setSettingsForm((p) => ({ ...p, maintenanceMode: e.target.checked }))} /></label>
                  <label className="flex items-center justify-between"><span>Allow New Registrations</span><input type="checkbox" checked={Boolean(settingsForm.allowNewRegistrations)} onChange={(e) => setSettingsForm((p) => ({ ...p, allowNewRegistrations: e.target.checked }))} /></label>
                  <label className="flex items-center justify-between"><span>Bot Protection</span><input type="checkbox" checked={Boolean(settingsForm.botProtectionEnabled)} onChange={(e) => setSettingsForm((p) => ({ ...p, botProtectionEnabled: e.target.checked }))} /></label>
                  <label className="flex items-center justify-between"><span>Allow User Theme Override</span><input type="checkbox" checked={settingsForm.allowThemeOverride !== false} onChange={(e) => setSettingsForm((p) => ({ ...p, allowThemeOverride: e.target.checked }))} /></label>
                  <label className="flex items-center justify-between"><span>Global Advertisements Enabled</span><input type="checkbox" checked={Boolean(settingsForm.adsEnabled)} onChange={(e) => setSettingsForm((p) => ({ ...p, adsEnabled: e.target.checked }))} /></label>
                  <label className="flex items-center justify-between"><span>Push Notifications Enabled</span><input type="checkbox" checked={Boolean(settingsForm.pushNotificationsEnabled)} onChange={(e) => setSettingsForm((p) => ({ ...p, pushNotificationsEnabled: e.target.checked }))} /></label>
                  <label className="flex items-center justify-between"><span>Scheduled Backups Enabled</span><input type="checkbox" checked={Boolean(settingsForm.scheduledBackupEnabled)} onChange={(e) => setSettingsForm((p) => ({ ...p, scheduledBackupEnabled: e.target.checked }))} /></label>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={String(settingsForm.defaultTheme || 'dark')} onChange={(e) => setSettingsForm((p) => ({ ...p, defaultTheme: e.target.value }))} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5">
                      <option value="dark">Default Theme: Dark</option>
                      <option value="light">Default Theme: Light</option>
                    </select>
                    <input placeholder="Email From (noreply@...)" value={String(settingsForm.emailFrom || '')} onChange={(e) => setSettingsForm((p) => ({ ...p, emailFrom: e.target.value }))} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input placeholder="Currency (USD)" value={String(settingsForm.defaultCurrency || 'USD')} onChange={(e) => setSettingsForm((p) => ({ ...p, defaultCurrency: e.target.value }))} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                    <input placeholder="Timezone (UTC)" value={String(settingsForm.timeZone || 'UTC')} onChange={(e) => setSettingsForm((p) => ({ ...p, timeZone: e.target.value }))} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                  </div>
                  <input placeholder="SEO Site Title" value={String(settingsForm.seoSiteTitle || '')} onChange={(e) => setSettingsForm((p) => ({ ...p, seoSiteTitle: e.target.value }))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                  <input placeholder="SEO Site Description" value={String(settingsForm.seoSiteDescription || '')} onChange={(e) => setSettingsForm((p) => ({ ...p, seoSiteDescription: e.target.value }))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                  <input placeholder="Custom domain (optional)" value={String(settingsForm.customDomain || '')} onChange={(e) => setSettingsForm((p) => ({ ...p, customDomain: e.target.value }))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                  <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold">Save Settings</button>
                </form>

                <div className="space-y-4">
                  <form onSubmit={createApiKey} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-2 text-xs">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5"><KeyRound className="w-4 h-4 text-blue-500" /> API Keys</h2>
                    <div className="flex gap-2">
                      <input required placeholder="Key name" value={newKeyName} onChange={(e) => setNewKeyName(e.target.value)} className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                      <button type="submit" className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold">Generate</button>
                    </div>
                    {issuedRawKey && <p className="font-mono text-[11px] bg-amber-50 dark:bg-amber-950/40 p-2 rounded border border-amber-300 dark:border-amber-800 break-all">Copy now: {issuedRawKey}</p>}
                    {data.apiKeys.map((k) => (
                      <div key={String(k.id)} className="flex justify-between py-1 border-t border-slate-100 dark:border-slate-800">
                        <span className="font-mono">{String(k.name)} · {String(k.key_prefix)}… {k.revoked ? '(revoked)' : ''}</span>
                        {!k.revoked && <button type="button" onClick={() => void apiFetch(`/api/admin/api-keys/${k.id}`, { method: 'DELETE' }).then(() => loadOverview()).catch((err) => isUnauthorizedError(err) ? handleSessionExpired() : showToast(err instanceof Error ? err.message : 'Failed to revoke key.', 'error'))} className="text-red-500">Revoke</button>}
                      </div>
                    ))}
                  </form>

                  <form onSubmit={addBlockedIp} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-2 text-xs">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5"><Ban className="w-4 h-4 text-red-500" /> IP Blocklist</h2>
                    <div className="flex gap-2">
                      <input required placeholder="IP address" value={blockIp} onChange={(e) => setBlockIp(e.target.value)} className="w-36 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                      <input placeholder="Reason" value={blockReason} onChange={(e) => setBlockReason(e.target.value)} className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                      <button type="submit" className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold">Block</button>
                    </div>
                    {data.blockedIps.map((b) => (
                      <div key={String(b.id)} className="flex justify-between py-1 border-t border-slate-100 dark:border-slate-800">
                        <span className="font-mono">{String(b.ip_address)} — {String(b.reason)}</span>
                        <button type="button" onClick={() => void apiFetch(`/api/admin/blocked-ips/${b.id}`, { method: 'DELETE' }).then(() => loadOverview()).catch((err) => isUnauthorizedError(err) ? handleSessionExpired() : showToast(err instanceof Error ? err.message : 'Failed to unblock IP.', 'error'))} className="text-blue-500">Unblock</button>
                      </div>
                    ))}
                  </form>
                </div>
              </div>

              <form onSubmit={addNews} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 text-xs">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Publish News / Security Guide</h2>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input required placeholder="Article title" value={newsTitle} onChange={(e) => setNewsTitle(e.target.value)} className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                  <input required placeholder="Category" value={newsCat} onChange={(e) => setNewsCat(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                </div>
                <input required placeholder="Short summary" value={newsSummary} onChange={(e) => setNewsSummary(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                <textarea required rows={3} placeholder="Full article body..." value={newsBody} onChange={(e) => setNewsBody(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5" />
                <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold">Publish Article</button>
              </form>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 overflow-x-auto">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-2">Immutable Audit Log</h2>
                <table className="w-full text-[11px]">
                  <thead className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr><th className="py-1.5 pr-3">Time</th><th className="py-1.5 pr-3">Actor</th><th className="py-1.5 pr-3">Action</th><th className="py-1.5">Resource</th></tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                    {data.auditLogs.slice(0, 30).map((l) => (
                      <tr key={String(l.id)}>
                        <td className="py-1.5 pr-3">{String(l.created_at).slice(0, 19).replace('T', ' ')}</td>
                        <td className="py-1.5 pr-3">{String(l.actor_email)}</td>
                        <td className="py-1.5 pr-3">{String(l.action)}</td>
                        <td className="py-1.5">{String(l.resource_type)} {String(l.resource_id || '')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </main>
  );
}

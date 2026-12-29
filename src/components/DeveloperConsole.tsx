import { useEffect, useState, useRef, type FormEvent } from 'react';
import { UploadCloud, Pause, Play, X, Sparkles, ShieldCheck, Code2 } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts';
import { apiFetch, apiUrl, getAuthToken } from '../lib/api';
import { useApp } from '../context/AppContext';
import type { ApkInspectionReport, AppSummary, PublicUser } from '../types/appnova';
import { APP_CATEGORIES, formatBytes, formatDateShort } from '../utils/marketplace';
import { WorkspaceCloseButton } from './WorkspaceCloseButton';

interface DevOverview {
  apps: AppSummary[];
  uploads: Array<{
    id: string;
    filename: string;
    format: string;
    total_size: number;
    uploaded_bytes: number;
    status: string;
    sha256: string;
    created_at: string;
  }>;
  analytics: {
    published: number;
    pending: number;
    drafts: number;
    rejected: number;
    quarantined?: number;
    totalDownloads: number;
    uniqueDownloads: number;
    totalViews: number;
    conversionRate: number;
    downloadSeries: Array<{ day: string; downloads: number }>;
  };
}

interface SecurityReportPayload {
  version: {
    id: string;
    versionName: string;
    scanStatus: string;
    riskScore?: number;
    quarantined?: boolean;
    sha256: string;
    certFingerprint?: string;
    certContinuityStatus?: string;
  };
  history: Array<{
    id: string;
    engine: string;
    verdict: string;
    riskScore: number;
    sha256: string;
    certFingerprint: string;
    certContinuity: string;
    duplicateMatches: Array<{ versionId: string; appName: string; versionName: string }>;
    findings: Array<{ severity: string; code: string; message: string; evidence?: string }>;
    virusTotal: { status?: string; note?: string; malicious?: number; suspicious?: number; harmless?: number };
    quarantined: boolean;
    reportRef: string;
    createdAt: string;
  }>;
}

export function DeveloperConsole() {
  const { user, setSession, showToast, navigate } = useApp();
  const [overview, setOverview] = useState<DevOverview | null>(null);
  const [tab, setTab] = useState<'overview' | 'upload' | 'apps' | 'billing'>('overview');

  // Standalone Developer Auth Portal state
  const [devAuthMode, setDevAuthMode] = useState<'login' | 'register'>('login');
  const [devEmail, setDevEmail] = useState('');
  const [devPassword, setDevPassword] = useState('');
  const [devName, setDevName] = useState('');
  const [devStudio, setDevStudio] = useState('');
  const [devTotp, setDevTotp] = useState('');
  const [devNeeds2fa, setDevNeeds2fa] = useState(false);
  const [devAuthErr, setDevAuthErr] = useState('');
  const [devAuthBusy, setDevAuthBusy] = useState(false);

  // Billing state
  const [plans, setPlans] = useState<Array<{ id: string; name: string; description: string; monthlyPriceCents: number; maxApps: number }>>([]);
  const [billing, setBilling] = useState<{ paymentGatewayStatus: string; payments: Array<Record<string, unknown>> } | null>(null);

  // Chunked upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadId, setUploadId] = useState('');
  const [storedFilePath, setStoredFilePath] = useState('');
  const [uploadPct, setUploadPct] = useState(0);
  const [uploadSpeed, setUploadSpeed] = useState(0);
  const [uploadStatus, setUploadStatus] = useState<'idle' | 'uploading' | 'paused' | 'completed' | 'cancelled' | 'error'>('idle');
  const pauseRef = useRef(false);
  const cancelRef = useRef(false);
  const [inspection, setInspection] = useState<ApkInspectionReport | null>(null);

  // Publishing form state
  const [name, setName] = useState('');
  const [packageName, setPackageName] = useState('');
  const [appType, setAppType] = useState<'app' | 'game'>('app');
  const [category, setCategory] = useState<string>('Tools');
  const [subcategory, setSubcategory] = useState('');
  const [versionName, setVersionName] = useState('1.0.0');
  const [versionCode, setVersionCode] = useState(1);
  const [shortDescription, setShortDescription] = useState('');
  const [longDescription, setLongDescription] = useState('');
  const [privacyUrl, setPrivacyUrl] = useState('');
  const [supportEmail, setSupportEmail] = useState(user?.email || '');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [ageRating, setAgeRating] = useState('Everyone');
  const [contentDeclaration, setContentDeclaration] = useState('Standard Android package');
  const [releaseNotes, setReleaseNotes] = useState('Initial release.');
  const [developerNotes, setDeveloperNotes] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [seoTitle, setSeoTitle] = useState('');
  const [seoDescription, setSeoDescription] = useState('');
  const [aiDraftFlag, setAiDraftFlag] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [missingFields, setMissingFields] = useState<string[]>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [securityReport, setSecurityReport] = useState<SecurityReportPayload | null>(null);
  const [securityLoadingId, setSecurityLoadingId] = useState('');
  const [rescanBusy, setRescanBusy] = useState(false);

  const load = async () => {
    try {
      const res = await apiFetch<DevOverview>('/api/dev/overview');
      setOverview(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load developer overview.', 'error');
    }
  };

  useEffect(() => {
    if (user && (user.role === 'developer' || user.role === 'admin')) {
      void load();
      void apiFetch<{ plans: typeof plans }>('/api/plans').then((r) => setPlans(r.plans)).catch(() => undefined);
      void apiFetch<NonNullable<typeof billing>>('/api/dev/billing').then(setBilling).catch(() => undefined);
    }
  }, [user]);

  const handleDevAuth = async (e: FormEvent) => {
    e.preventDefault();
    setDevAuthErr('');
    setDevAuthBusy(true);
    try {
      if (devAuthMode === 'login') {
        const res = await apiFetch<{ token?: string; user?: PublicUser; requiresTwoFactor?: boolean; message?: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: devEmail, password: devPassword, ...(devNeeds2fa ? { totpCode: devTotp } : {}) }),
        });
        if (res.requiresTwoFactor) {
          setDevNeeds2fa(true);
          showToast(res.message || 'Enter your 6-digit 2FA code.', 'info');
          return;
        }
        if (res.token && res.user) {
          if (res.user.role === 'admin') {
            setDevAuthErr('Use a developer account with Gmail and password to access the Developer Console.');
            return;
          }
          setSession(res.token, res.user);
          showToast(`Developer session active: ${res.user.name}`, 'success');
        }
      } else {
        const res = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email: devEmail, password: devPassword, name: devName, companyName: devStudio, accountType: 'developer' }),
        });
        setSession(res.token, res.user);
        showToast('Developer studio account created.', 'success');
      }
    } catch (err) {
      setDevAuthErr(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setDevAuthBusy(false);
    }
  };

  if (!user) {
    return (
      <main className="max-w-md mx-auto px-4 py-16">
        <div className="relative rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-7 space-y-5 shadow-xl">
          <div className="absolute top-4 right-4">
            <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close" />
          </div>
          <div className="flex items-center gap-3 pr-20">
            <div className="w-10 h-10 rounded-xl bg-indigo-600/15 text-indigo-500 flex items-center justify-center shrink-0">
              <Code2 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold leading-tight text-slate-900 dark:text-white">Developer Console</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">Gmail / Email + Password studio portal.</p>
            </div>
          </div>

          <div className="flex gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium">
            <button type="button" onClick={() => { setDevAuthMode('login'); setDevNeeds2fa(false); setDevAuthErr(''); }} className={`flex-1 py-1.5 rounded-md ${devAuthMode === 'login' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>Developer Sign In</button>
            <button type="button" onClick={() => { setDevAuthMode('register'); setDevNeeds2fa(false); setDevAuthErr(''); }} className={`flex-1 py-1.5 rounded-md ${devAuthMode === 'register' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>Register Studio</button>
          </div>

          {devAuthErr && <div className="rounded-lg border border-red-400/50 bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-300">{devAuthErr}</div>}

          <form onSubmit={handleDevAuth} className="space-y-3 text-sm">
            {devNeeds2fa ? (
              <input required inputMode="numeric" maxLength={6} value={devTotp} onChange={(e) => setDevTotp(e.target.value.replace(/\D/g, ''))} placeholder="6-digit 2FA code" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-center font-mono tracking-[0.35em]" />
            ) : (
              <>
                {devAuthMode === 'register' && (
                  <>
                    <input required value={devName} onChange={(e) => setDevName(e.target.value)} placeholder="Developer full name" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                    <input required value={devStudio} onChange={(e) => setDevStudio(e.target.value)} placeholder="Studio / company name" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                  </>
                )}
                <input required type="email" value={devEmail} onChange={(e) => setDevEmail(e.target.value)} placeholder="Gmail or email address" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                <input required type="password" minLength={devAuthMode === 'login' ? 1 : 8} value={devPassword} onChange={(e) => setDevPassword(e.target.value)} placeholder="Password" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
              </>
            )}
            <button type="submit" disabled={devAuthBusy} className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold">
              {devAuthBusy ? 'Please wait...' : devAuthMode === 'login' ? (devNeeds2fa ? 'Verify & Enter Console' : 'Sign In to Developer Console') : 'Create Developer Account'}
            </button>
          </form>
        </div>
      </main>
    );
  }

  if (user.role === 'user') {
    return (
      <main className="max-w-xl mx-auto px-4 py-20 text-center space-y-4">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Developer Account Required</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          You are currently signed in with a standard Google user account. Sign out first to sign in or register a separate developer account using Gmail and password.
        </p>
        <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close & Return Home" />
      </main>
    );
  }

  const startChunkedUpload = async () => {
    if (!selectedFile) return;
    pauseRef.current = false;
    cancelRef.current = false;
    setUploadStatus('uploading');
    setUploadPct(0);
    setInspection(null);

    try {
      const chunkSize = 512 * 1024;
      const init = await apiFetch<{ uploadId: string; chunkSize: number }>('/api/dev/uploads/init', {
        method: 'POST',
        body: JSON.stringify({ filename: selectedFile.name, totalSize: selectedFile.size, chunkSize }),
      });
      setUploadId(init.uploadId);
      const token = getAuthToken();
      let offset = 0;
      const started = performance.now();

      while (offset < selectedFile.size) {
        if (cancelRef.current) {
          await apiFetch(`/api/dev/uploads/${init.uploadId}/cancel`, { method: 'POST' });
          setUploadStatus('cancelled');
          return;
        }
        while (pauseRef.current) {
          await new Promise((r) => setTimeout(r, 200));
          if (cancelRef.current) {
            await apiFetch(`/api/dev/uploads/${init.uploadId}/cancel`, { method: 'POST' });
            setUploadStatus('cancelled');
            return;
          }
        }
        const slice = selectedFile.slice(offset, offset + chunkSize);
        const buf = await slice.arrayBuffer();
        const resp = await fetch(apiUrl(`/api/dev/uploads/${init.uploadId}/chunk`), {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/octet-stream',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: buf,
        });
        if (!resp.ok) throw new Error('Chunk upload failed.');
        offset += buf.byteLength;
        const elapsed = Math.max(0.05, (performance.now() - started) / 1000);
        setUploadSpeed(Math.round(offset / 1024 / elapsed));
        setUploadPct(Math.round((offset / selectedFile.size) * 100));
      }

      const done = await apiFetch<{ storedFilePath: string; inspection: ApkInspectionReport }>(
        `/api/dev/uploads/${init.uploadId}/complete`,
        { method: 'POST' },
      );
      setStoredFilePath(done.storedFilePath);
      setInspection(done.inspection);
      setUploadStatus('completed');

      // Autofill ONLY genuinely extracted metadata
      if (done.inspection.appName) setName(done.inspection.appName);
      if (done.inspection.packageName) setPackageName(done.inspection.packageName);
      if (done.inspection.versionName) setVersionName(done.inspection.versionName);
      if (done.inspection.versionCode !== null) setVersionCode(done.inspection.versionCode);
      showToast('Package uploaded and inspected.', 'success');
    } catch (err) {
      setUploadStatus('error');
      showToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
    }
  };

  const handleGenerateAiDraft = async () => {
    if (!name.trim()) {
      showToast('Enter an app name before generating an AI draft.', 'info');
      return;
    }
    setAiBusy(true);
    try {
      const res = await apiFetch<{
        draft: {
          shortDescription: string;
          longDescription: string;
          suggestedCategory: string;
          suggestedSubcategory: string;
          keywords: string[];
          tags: string[];
          seoTitle: string;
          seoDescription: string;
          missingFieldReport: string[];
        };
      }>('/api/dev/ai-listing', {
        method: 'POST',
        body: JSON.stringify({
          appName: name.trim(),
          packageName: packageName.trim(),
          appType,
          categoryHint: category,
          versionName,
          permissions: inspection?.permissions || [],
          developerNotes,
        }),
      });
      setShortDescription(res.draft.shortDescription);
      setLongDescription(res.draft.longDescription);
      setCategory(res.draft.suggestedCategory);
      setSubcategory(res.draft.suggestedSubcategory);
      setTagsText(res.draft.tags.join(', '));
      setKeywordsText(res.draft.keywords.join(', '));
      setSeoTitle(res.draft.seoTitle);
      setSeoDescription(res.draft.seoDescription);
      setMissingFields(res.draft.missingFieldReport);
      setAiDraftFlag(true);
      showToast('AI draft generated. Review every field carefully before submitting.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI draft unavailable.', 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const handlePublish = async (submitForReview: boolean, e: FormEvent) => {
    e.preventDefault();
    if (!storedFilePath.trim()) {
      showToast('Please upload an APK or XAPK file first.', 'error');
      return;
    }
    if (!name.trim()) {
      showToast('Please enter the APK / App Name.', 'error');
      return;
    }
    if (!/^[a-zA-Z0-9._-]{3,}$/.test(packageName.trim())) {
      showToast('Please enter a valid Package Name (e.g. com.example.app).', 'error');
      return;
    }
    setSaveBusy(true);
    try {
      const res = await apiFetch<{ slug: string; status: string }>('/api/dev/apps', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          packageName: packageName.trim(),
          appType,
          category,
          subcategory,
          shortDescription: shortDescription.trim(),
          longDescription: longDescription.trim(),
          privacyUrl: privacyUrl.trim(),
          supportEmail: supportEmail.trim(),
          websiteUrl: websiteUrl.trim(),
          ageRating,
          contentDeclaration,
          termsAccepted,
          tags: tagsText.split(',').map((t) => t.trim()).filter(Boolean),
          keywords: keywordsText.split(',').map((k) => k.trim()).filter(Boolean),
          seoTitle: seoTitle.trim(),
          seoDescription: seoDescription.trim(),
          aiDraftFlag,
          submitForReview,
          storedFilePath,
          versionName: versionName.trim() || '1.0.0',
          versionCode: Number(versionCode) || 1,
          releaseNotes: releaseNotes.trim(),
        }),
      });
      showToast(submitForReview ? 'Submitted for security scan & review.' : 'Saved as draft.', 'success');
      setTab('apps');
      setStoredFilePath('');
      setSelectedFile(null);
      setTermsAccepted(false);
      setInspection(null);
      setUploadStatus('idle');
      setName('');
      setPackageName('');
      setShortDescription('');
      setLongDescription('');
      await load();
      void res;
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save listing.', 'error');
    } finally {
      setSaveBusy(false);
    }
  };

  const submitExistingDraft = async (appId: string) => {
    try {
      await apiFetch(`/api/dev/apps/${appId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'submit', acceptTerms: true }),
      });
      showToast('App submitted for review with publishing terms accepted.', 'success');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Submission failed.', 'error');
    }
  };

  const inspectVersionSecurity = async (versionId: string) => {
    setSecurityLoadingId(versionId);
    try {
      const res = await apiFetch<SecurityReportPayload>(`/api/dev/versions/${encodeURIComponent(versionId)}/security`);
      setSecurityReport(res);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load security report.', 'error');
    } finally {
      setSecurityLoadingId('');
    }
  };

  const triggerRescan = async (versionId: string) => {
    setRescanBusy(true);
    try {
      await apiFetch(`/api/dev/versions/${encodeURIComponent(versionId)}/scan`, { method: 'POST' });
      showToast('Security rescan completed.', 'success');
      await inspectVersionSecurity(versionId);
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Rescan failed.', 'error');
    } finally {
      setRescanBusy(false);
    }
  };

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Developer Console</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              {user.companyName || user.name} · KYC: {user.kycStatus}
            </p>
          </div>
          <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close" />
        </div>
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {[
            ['overview', 'Analytics'],
            ['upload', 'Upload & AI Draft'],
            ['apps', 'My Releases'],
            ['billing', 'Plans & Invoices'],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k as typeof tab)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                tab === k ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'overview' && overview && (
        <div className="space-y-8">
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-4 py-5 border-y border-slate-200 dark:border-slate-800 tabular-nums">
            <div><p className="text-2xl font-bold">{overview.analytics.published}</p><p className="text-xs text-slate-500">Published</p></div>
            <div><p className="text-2xl font-bold">{overview.analytics.pending}</p><p className="text-xs text-slate-500">Pending review</p></div>
            <div><p className="text-2xl font-bold">{overview.analytics.drafts}</p><p className="text-xs text-slate-500">Drafts</p></div>
            <div><p className="text-2xl font-bold text-red-500">{overview.analytics.quarantined || 0}</p><p className="text-xs text-slate-500">Quarantined</p></div>
            <div><p className="text-2xl font-bold">{overview.analytics.totalDownloads}</p><p className="text-xs text-slate-500">Total downloads</p></div>
            <div><p className="text-2xl font-bold">{overview.analytics.conversionRate}%</p><p className="text-xs text-slate-500">Conversion rate</p></div>
          </div>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6">
            <h2 className="text-base font-bold text-slate-900 dark:text-white mb-4">Downloads (Last 7 Days)</h2>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overview.analytics.downloadSeries}>
                  <XAxis dataKey="day" stroke="#64748b" fontSize={12} />
                  <YAxis allowDecimals={false} stroke="#64748b" fontSize={12} />
                  <Tooltip />
                  <Bar dataKey="downloads" fill="#2563eb" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      )}

      {tab === 'upload' && (
        <div className="space-y-8">
          {/* Resumable Chunked Upload Card */}
          <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  Resumable APK / XAPK Upload Engine <span className="text-red-500">*</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {storedFilePath ? 'Package uploaded and ready to publish.' : 'Required: upload your .APK or .XAPK file first.'}
                </p>
              </div>
              <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-blue-500 text-xs font-semibold">
                <UploadCloud className="w-4 h-4 text-blue-500" />
                {storedFilePath ? 'Replace .APK / .XAPK' : 'Choose .APK / .XAPK *'}
                <input
                  type="file"
                  accept=".apk,.xapk,.zip"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    setSelectedFile(f);
                    setUploadStatus('idle');
                    setUploadPct(0);
                  }}
                />
              </label>
            </div>

            {selectedFile && (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex items-center justify-between gap-4 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-white truncate">{selectedFile.name}</p>
                    <p className="text-slate-500 tabular-nums">{formatBytes(selectedFile.size)} · Status: {uploadStatus}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {uploadStatus === 'idle' || uploadStatus === 'error' || uploadStatus === 'cancelled' ? (
                      <button type="button" onClick={() => void startChunkedUpload()} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold">
                        Start Upload
                      </button>
                    ) : null}
                    {uploadStatus === 'uploading' && (
                      <button type="button" onClick={() => { pauseRef.current = true; setUploadStatus('paused'); }} className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700" aria-label="Pause upload">
                        <Pause className="w-4 h-4" />
                      </button>
                    )}
                    {uploadStatus === 'paused' && (
                      <button type="button" onClick={() => { pauseRef.current = false; setUploadStatus('uploading'); }} className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700" aria-label="Resume upload">
                        <Play className="w-4 h-4" />
                      </button>
                    )}
                    {(uploadStatus === 'uploading' || uploadStatus === 'paused') && (
                      <button type="button" onClick={() => { cancelRef.current = true; }} className="p-1.5 rounded-lg border border-red-400 text-red-500" aria-label="Cancel upload">
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full bg-blue-600 transition-all" style={{ width: `${uploadPct}%` }} />
                </div>
                <div className="flex justify-between text-[11px] text-slate-500 tabular-nums">
                  <span>{uploadPct}% complete</span>
                  <span>{uploadSpeed > 0 ? `${uploadSpeed} KB/s` : uploadId ? `Session ${uploadId}` : ''}</span>
                </div>
              </div>
            )}

            {inspection && (
              <div className="rounded-xl border border-blue-500/30 bg-blue-50/40 dark:bg-blue-950/20 p-5 space-y-3 text-xs">
                <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white text-sm">
                  <ShieldCheck className="w-4 h-4 text-blue-500" />
                  Verified Archive Extraction Report
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 font-mono">
                  <p>Format: <span className="text-slate-900 dark:text-white">{inspection.format}</span></p>
                  <p>Valid ZIP: <span className="text-slate-900 dark:text-white">{inspection.validArchive ? 'Yes' : 'No'}</span></p>
                  <p className="md:col-span-2 break-all">SHA-256: <span className="text-slate-900 dark:text-white">{inspection.sha256}</span></p>
                  <p>Framework: <span className="text-slate-900 dark:text-white">{inspection.frameworkDetected}</span></p>
                  <p>ABIs: <span className="text-slate-900 dark:text-white">{inspection.cpuArchitectures.join(', ') || 'Unavailable'}</span></p>
                  <p>Split APKs: <span className="text-slate-900 dark:text-white">{inspection.splitApks.length}</span></p>
                  <p>DEX files: <span className="text-slate-900 dark:text-white">{inspection.dexCount}</span></p>
                  <p className="md:col-span-2">Signing Cert: <span className="text-slate-900 dark:text-white">{inspection.signingCertificate.available ? inspection.signingCertificate.subject : inspection.signingCertificate.note}</span></p>
                </div>
                {inspection.unavailableFields.length > 0 && (
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Unavailable on this host (requires Android SDK Build Tools aapt2/apksigner): {inspection.unavailableFields.join(' · ')}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Publishing Form + AI Listing Draft Generator */}
          <form onSubmit={(e) => void handlePublish(false, e)} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">Listing & Publishing Form</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {aiDraftFlag ? 'Contains AI-generated draft fields — please review before submitting.' : 'Only the APK/XAPK file, App Name, and Package Name are required. All other fields are optional.'}
                </p>
              </div>
              <button
                type="button"
                disabled={aiBusy}
                onClick={() => void handleGenerateAiDraft()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold hover:opacity-90 disabled:opacity-60 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {aiBusy ? 'Generating Draft...' : 'Generate AI Listing Draft'}
              </button>
            </div>

            {missingFields.length > 0 && (
              <div className="rounded-lg border border-amber-400/50 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300">
                Missing fields flagged for manual entry: {missingFields.join(', ')}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">App Name *</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Package Name (com.example.app) *</label>
                <input required value={packageName} onChange={(e) => setPackageName(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-xs" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Type (optional)</label>
                <select value={appType} onChange={(e) => setAppType(e.target.value as 'app' | 'game')} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  <option value="app">Android App</option>
                  <option value="game">Mobile Game</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Category (optional)</label>
                <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
                  {APP_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Version Name (optional)</label>
                <input value={versionName} onChange={(e) => setVersionName(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-xs" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Version Code (optional)</label>
                <input type="number" min={1} value={versionCode} onChange={(e) => setVersionCode(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-xs" />
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-medium text-slate-500 block mb-1">Notes for AI Draft Generator (optional)</label>
                <input value={developerNotes} onChange={(e) => setDeveloperNotes(e.target.value)} placeholder="Describe core features honestly to ground the draft..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs" />
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-medium text-slate-500 block mb-1">Short Description (optional)</label>
                <input value={shortDescription} onChange={(e) => setShortDescription(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-medium text-slate-500 block mb-1">Long Description (optional)</label>
                <textarea rows={4} value={longDescription} onChange={(e) => setLongDescription(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Privacy Policy URL (optional)</label>
                <input type="url" value={privacyUrl} onChange={(e) => setPrivacyUrl(e.target.value)} placeholder="https://..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Support Email (optional)</label>
                <input type="email" value={supportEmail} onChange={(e) => setSupportEmail(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Website URL (optional)</label>
                <input type="url" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Age Rating (optional)</label>
                <select value={ageRating} onChange={(e) => setAgeRating(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs">
                  <option value="Everyone">Everyone</option>
                  <option value="Teen">Teen</option>
                  <option value="Mature 17+">Mature 17+</option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="text-xs font-medium text-slate-500 block mb-1">Release Notes (optional)</label>
                <input value={releaseNotes} onChange={(e) => setReleaseNotes(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Tags (optional, comma-separated)</label>
                <input value={tagsText} onChange={(e) => setTagsText(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-500 block mb-1">Keywords (optional, comma-separated)</label>
                <input value={keywordsText} onChange={(e) => setKeywordsText(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs" />
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300 pt-4 border-t border-slate-200 dark:border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={termsAccepted}
                onChange={(e) => setTermsAccepted(e.target.checked)}
                className="mt-0.5 accent-blue-600"
              />
              <span>
                (Optional) I confirm that I own or hold valid distribution rights for this package, agree to automated static/malware scanning and quarantine policies, and accept APPNOVA publishing terms.
              </span>
            </label>

            <div className="flex flex-wrap justify-end gap-3">
              <button type="submit" disabled={saveBusy} className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold">
                Save Draft
              </button>
              <button type="button" disabled={saveBusy} onClick={(e) => void handlePublish(true, e as unknown as FormEvent)} className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold">
                Submit for Review
              </button>
            </div>
          </form>
        </div>
      )}

      {tab === 'apps' && overview && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto">
            {overview.apps.length === 0 ? (
              <p className="p-8 text-sm text-slate-500 text-center">No releases uploaded yet. Switch to Upload & AI Draft to submit your first APK or XAPK.</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">App</th>
                    <th className="py-3 px-4">Package</th>
                    <th className="py-3 px-4">Version</th>
                    <th className="py-3 px-4">Security</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Updated</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {overview.apps.map((a) => (
                    <tr key={a.id}>
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{a.name}</td>
                      <td className="py-3 px-4 font-mono text-slate-500">{a.packageName}</td>
                      <td className="py-3 px-4 font-mono tabular-nums">{a.versionName || '—'}</td>
                      <td className="py-3 px-4 tabular-nums">
                        {a.quarantined ? (
                          <span className="text-red-500 font-semibold">Quarantined</span>
                        ) : (
                          <span>{a.scanStatus}{typeof a.riskScore === 'number' ? ` (${a.riskScore}/100)` : ''}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 capitalize">{a.status}</td>
                      <td className="py-3 px-4 tabular-nums">{formatDateShort(a.updatedAt)}</td>
                      <td className="py-3 px-4 text-right space-x-3 whitespace-nowrap">
                        {a.latestVersionId && (
                          <button
                            type="button"
                            onClick={() => void inspectVersionSecurity(a.latestVersionId!)}
                            className="text-slate-600 dark:text-slate-300 hover:text-blue-500 font-medium"
                          >
                            {securityLoadingId === a.latestVersionId ? 'Loading...' : 'Scan Report'}
                          </button>
                        )}
                        {a.status === 'draft' ? (
                          <button type="button" onClick={() => void submitExistingDraft(a.id)} className="text-blue-600 dark:text-blue-400 font-semibold hover:underline">
                            Submit
                          </button>
                        ) : a.status === 'published' ? (
                          <button type="button" onClick={() => navigate({ page: 'app', slug: a.slug })} className="text-blue-600 dark:text-blue-400 font-medium hover:underline">
                            View Live
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {securityReport && (
            <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    Security Scan Report — v{securityReport.version.versionName}
                  </h2>
                  <p className="text-xs text-slate-500 font-mono mt-0.5 break-all">
                    SHA-256: {securityReport.version.sha256 || 'No file attached'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={rescanBusy}
                    onClick={() => void triggerRescan(securityReport.version.id)}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold disabled:opacity-60"
                  >
                    {rescanBusy ? 'Scanning...' : 'Rescan Package'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSecurityReport(null)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs"
                  >
                    Close
                  </button>
                </div>
              </div>

              {securityReport.version.quarantined && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300">
                  This package is quarantined in isolated server storage and blocked from public download and publishing pending administrator review.
                </div>
              )}

              {securityReport.history.length === 0 ? (
                <p className="text-xs text-slate-500">No security scans recorded yet. Click Rescan Package to run static + malware checks.</p>
              ) : (
                <div className="space-y-4">
                  {securityReport.history.slice(0, 3).map((scan) => (
                    <div key={scan.id} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs">
                      <div className="flex flex-wrap justify-between gap-2">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          Verdict: {scan.verdict} · Risk Score: {scan.riskScore}/100
                        </span>
                        <span className="text-slate-500 tabular-nums">{scan.engine} · {formatDateShort(scan.createdAt)}</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300">
                        Cert Continuity: <span className="font-mono">{scan.certContinuity}</span>
                        {scan.virusTotal?.status ? ` · VirusTotal: ${scan.virusTotal.status}` : ''}
                        {scan.reportRef ? ` · Ref: ${scan.reportRef}` : ''}
                      </p>
                      {scan.duplicateMatches.length > 0 && (
                        <p className="text-amber-600 dark:text-amber-400">
                          Duplicate SHA-256 matched: {scan.duplicateMatches.map((d) => `${d.appName} v${d.versionName}`).join(', ')}
                        </p>
                      )}
                      {scan.findings.length > 0 && (
                        <ul className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
                          {scan.findings.map((f, idx) => (
                            <li key={`${f.code}-${idx}`} className="text-slate-700 dark:text-slate-300">
                              <span className={`font-semibold uppercase mr-1.5 ${f.severity === 'critical' || f.severity === 'high' ? 'text-red-500' : f.severity === 'medium' ? 'text-amber-500' : 'text-slate-500'}`}>
                                [{f.severity}]
                              </span>
                              {f.message}
                              {f.evidence ? <span className="font-mono text-[11px] text-slate-500 ml-1">({f.evidence})</span> : null}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {tab === 'billing' && (
        <div className="space-y-6 text-xs">
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-amber-800 dark:text-amber-300">
            Payment Gateway Status: <strong>{billing?.paymentGatewayStatus || 'configuration_required'}</strong>. Free plans activate immediately; paid plans generate an invoice awaiting live gateway configuration.
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {plans.length === 0 ? <p className="text-slate-500">No subscription plans published by Admin yet.</p> : plans.map((p) => (
              <div key={p.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
                <h3 className="text-base font-bold">{p.name}</h3>
                <p className="text-2xl font-bold tabular-nums">${(p.monthlyPriceCents / 100).toFixed(2)}<span className="text-xs font-normal text-slate-500">/mo</span></p>
                <p className="text-slate-500">Up to {p.maxApps} apps · {p.description}</p>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await apiFetch<{ message: string }>('/api/dev/subscriptions/request', { method: 'POST', body: JSON.stringify({ planId: p.id }) });
                    showToast(res.message, 'info');
                    setBilling(await apiFetch('/api/dev/billing'));
                  }}
                  className="w-full py-2 rounded-lg bg-blue-600 text-white font-semibold"
                >
                  Select Plan
                </button>
              </div>
            ))}
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-2">
            <h3 className="text-sm font-bold">Payment History & Invoices</h3>
            {!billing || billing.payments.length === 0 ? <p className="text-slate-500">No invoices yet.</p> : billing.payments.map((p) => (
              <div key={String(p.id)} className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
                <span className="font-mono">{String(p.invoice_number)} · {String(p.description)}</span>
                <span className="tabular-nums font-semibold">${(Number(p.amount_cents) / 100).toFixed(2)} · {String(p.status)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}

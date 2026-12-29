import { useEffect, useState, type FormEvent } from 'react';
import {
  Download,
  Heart,
  Bookmark,
  Star,
  Copy,
  Share2,
  QrCode,
  Flag,
  GitCompare,
  ShieldCheck,
  Check,
  UserPlus,
  ExternalLink,
} from 'lucide-react';
import { apiFetch, apiUrl, getAuthToken } from '../lib/api';
import { auth, syncFavoriteToFirestore } from '../lib/firebase';
import { useApp } from '../context/AppContext';
import type { AppMirror, AppReview, AppSummary, AppVersion } from '../types/appnova';
import { AppIcon } from './AppVisual';
import { AppCard } from './AppCard';
import {
  detectVisitorAndroidHint,
  formatBytes,
  formatCompactNumber,
  formatDateShort,
  isCompatibleWithSdk,
  safeHref,
  scanStatusLabel,
} from '../utils/marketplace';

interface DetailPayload {
  app: AppSummary;
  versions: AppVersion[];
  mirrorsByVersion: Record<string, AppMirror[]>;
  reviews: AppReview[];
  similar: AppSummary[];
  relatedGames: AppSummary[];
}

export function AppDetailsView({ slug }: { slug: string }) {
  const { navigate, user, openAuthModal, showToast, compareList, toggleCompare } = useApp();
  const [data, setData] = useState<DetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedVersionId, setSelectedVersionId] = useState('');
  const [downloadProgress, setDownloadProgress] = useState<{ active: boolean; percent: number; speedKbps: number; verified: boolean } | null>(null);
  const [qrOpen, setQrOpen] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copiedSha, setCopiedSha] = useState(false);

  // Review form state
  const [rating, setRating] = useState(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewBody, setReviewBody] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  // Report modal state
  const [reportOpen, setReportOpen] = useState(false);
  const [reportType, setReportType] = useState<'fake_app' | 'malware' | 'broken_link' | 'dmca'>('malware');
  const [reportSubject, setReportSubject] = useState('');
  const [reportDetails, setReportDetails] = useState('');
  const [aiSimilar, setAiSimilar] = useState<Array<{ reason: string; app: AppSummary }>>([]);

  const loadDetail = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<DetailPayload>(`/api/apps/${encodeURIComponent(slug)}`);
      setData(res);
      setSelectedVersionId(res.versions[0]?.id || '');
      if (res.similar.length > 0 || res.relatedGames.length > 0) {
        void apiFetch<{ recommendations: Array<{ reason: string; app: AppSummary }> }>('/api/recommendations', {
          method: 'POST',
          body: JSON.stringify({ mode: 'similar', currentAppSlug: res.app.slug }),
        })
          .then((r) => setAiSimilar(r.recommendations || []))
          .catch(() => setAiSimilar([]));
      } else {
        setAiSimilar([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'App not found.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDetail();
  }, [slug]);

  const visitorDevice = detectVisitorAndroidHint(typeof navigator !== 'undefined' ? navigator.userAgent : '');

  if (loading) {
    return (
      <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-6">
        <div className="h-44 rounded-2xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
        <div className="h-80 rounded-2xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-20 text-center">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Package not found</h1>
        <p className="text-slate-500 dark:text-slate-400 mt-2">{error || 'This listing is unpublished or does not exist.'}</p>
        <button
          type="button"
          onClick={() => navigate({ page: 'discover' })}
          className="mt-5 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-500"
        >
          Back to Discovery
        </button>
      </main>
    );
  }

  const { app, versions, mirrorsByVersion, reviews, similar, relatedGames } = data;
  const activeVersion = versions.find((v) => v.id === selectedVersionId) || versions[0];
  const mirrors = activeVersion ? mirrorsByVersion[activeVersion.id] || [] : [];
  const compatibility = isCompatibleWithSdk(activeVersion?.minSdk, visitorDevice.estimatedSdk);
  const inCompare = compareList.some((x) => x.id === app.id);

  const handleDownload = async (mirrorUrl?: string, mirrorLabel?: string) => {
    if (!activeVersion) return;
    setDownloadProgress({ active: true, percent: 5, speedKbps: 0, verified: false });
    const startedAt = performance.now();

    try {
      let url = mirrorUrl || '';
      let expectedSha = activeVersion.sha256;
      if (!url) {
        const ticket = await apiFetch<{ url: string; expiresAt: string; sha256: string }>(
          `/api/downloads/${encodeURIComponent(activeVersion.id)}/ticket`,
          {
            method: 'POST',
            body: JSON.stringify({ mirror: mirrorLabel || 'origin' }),
          },
        );
        url = ticket.url;
        if (ticket.sha256) expectedSha = ticket.sha256;
      }

      const headers = new Headers();
      const token = getAuthToken();
      if (token) headers.set('Authorization', `Bearer ${token}`);

      const resp = await fetch(apiUrl(url), { headers });
      if (!resp.ok) {
        const errBody = await resp.json().catch(() => null);
        throw new Error((errBody && errBody.error) || 'Download stream failed.');
      }

      expectedSha = resp.headers.get('X-Checksum-SHA256') || expectedSha;
      const total = Number(resp.headers.get('Content-Length') || activeVersion.fileSizeBytes || 1);
      const reader = resp.body?.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.length;
            const elapsedSec = Math.max(0.05, (performance.now() - startedAt) / 1000);
            const speedKbps = Math.round(received / 1024 / elapsedSec);
            setDownloadProgress({
              active: true,
              percent: Math.min(99, Math.round((received / total) * 100)),
              speedKbps,
              verified: false,
            });
          }
        }
      }

      const blobParts = chunks.map((c) => c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength) as ArrayBuffer);
      const blob = new Blob(blobParts, { type: 'application/octet-stream' });

      // Client-side SHA-256 verification via Web Crypto API when available
      let verified = false;
      if (expectedSha && window.crypto?.subtle) {
        const digestBuf = await window.crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
        const hex = Array.from(new Uint8Array(digestBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');
        verified = hex.toLowerCase() === expectedSha.toLowerCase();
      }

      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `${app.slug}-${activeVersion.versionName}.${activeVersion.format.toLowerCase()}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 5000);

      setDownloadProgress({ active: false, percent: 100, speedKbps: 0, verified });
      showToast(
        verified ? `Downloaded & SHA-256 verified (${activeVersion.format}).` : `Downloaded ${activeVersion.format} package.`,
        'success',
      );
      setData((prev) => (prev ? { ...prev, app: { ...prev.app, downloadCount: prev.app.downloadCount + 1 } } : prev));
    } catch (err) {
      setDownloadProgress(null);
      showToast(err instanceof Error ? err.message : 'Download failed.', 'error');
    }
  };

  const openQrModal = async () => {
    setQrOpen(true);
    if (!qrDataUrl) {
      try {
        const res = await apiFetch<{ dataUrl: string }>(`/api/apps/${encodeURIComponent(app.slug)}/qr`);
        setQrDataUrl(res.dataUrl);
      } catch {
        showToast('Could not generate QR code.', 'error');
      }
    }
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast(`${label} copied.`, 'success');
      if (label === 'SHA-256') {
        setCopiedSha(true);
        window.setTimeout(() => setCopiedSha(false), 2000);
      }
    } catch {
      showToast(`Unable to copy ${label}.`, 'error');
    }
  };

  const handleSaveList = async (listType: 'favorite' | 'wishlist') => {
    if (!user) {
      openAuthModal('login');
      return;
    }
    try {
      const res = await apiFetch<{ saved: boolean }>('/api/user/favorites', {
        method: 'POST',
        body: JSON.stringify({ appId: app.id, listType }),
      });
      if (auth.currentUser?.emailVerified) {
        void syncFavoriteToFirestore({
          appId: app.id,
          appName: app.name,
          appSlug: app.slug,
          listType,
          saved: res.saved,
        }).catch(() => undefined);
      }
      showToast(res.saved ? `Added to ${listType}.` : `Removed from ${listType}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    }
  };

  const handleFollowDev = async () => {
    if (!user) {
      openAuthModal('login');
      return;
    }
    try {
      const res = await apiFetch<{ following: boolean }>('/api/user/follow-developer', {
        method: 'POST',
        body: JSON.stringify({ developerName: app.developerName }),
      });
      showToast(res.following ? `Following ${app.developerName}.` : `Unfollowed ${app.developerName}.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Action failed.', 'error');
    }
  };

  const handleReviewSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      openAuthModal('login');
      return;
    }
    setSubmittingReview(true);
    try {
      await apiFetch('/api/user/reviews', {
        method: 'POST',
        body: JSON.stringify({ appId: app.id, rating, title: reviewTitle, body: reviewBody }),
      });
      setReviewTitle('');
      setReviewBody('');
      showToast('Review saved.', 'success');
      await loadDetail();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to post review.', 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleReportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({
          appId: app.id,
          reportType,
          subject: reportSubject,
          details: reportDetails,
          contactEmail: user?.email || '',
        }),
      });
      setReportOpen(false);
      setReportSubject('');
      setReportDetails('');
      showToast('Report submitted to APPNOVA review queue.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not submit report.', 'error');
    }
  };

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-12">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="text-xs text-slate-500 dark:text-slate-400">
        <button type="button" onClick={() => navigate({ page: 'home' })} className="hover:text-blue-500">Home</button>
        <span aria-hidden="true"> / </span>
        <button type="button" onClick={() => navigate({ page: 'discover', category: app.category })} className="hover:text-blue-500">{app.category}</button>
        <span aria-hidden="true"> / </span>
        <span className="text-slate-800 dark:text-slate-200">{app.name}</span>
      </nav>

      {/* Top Hero Overview */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
        <div className="lg:col-span-2 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start gap-5">
            <AppIcon name={app.name} category={app.category} iconUrl={app.iconUrl} size="xl" />
            <div className="min-w-0 flex-1">
              <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 dark:text-white tracking-tight">{app.name}</h1>
              <div className="flex flex-wrap items-center gap-2 mt-1.5 text-sm">
                <button
                  type="button"
                  onClick={() => navigate({ page: 'discover', query: app.developerName })}
                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  {app.developerName}
                </button>
                <span className="text-slate-400" aria-hidden="true">·</span>
                <span className="text-slate-500 dark:text-slate-400 font-mono text-xs">{app.packageName}</span>
                <button
                  type="button"
                  onClick={handleFollowDev}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-blue-600 ml-1"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Follow
                </button>
              </div>
              {app.shortDescription && (
                <p className="text-sm text-slate-600 dark:text-slate-300 mt-3 leading-relaxed">{app.shortDescription}</p>
              )}

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-900 dark:text-white">
                  <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                  {app.ratingAvg > 0 ? `${app.ratingAvg.toFixed(1)} (${app.ratingCount})` : 'No ratings yet'}
                </span>
                <span>{formatCompactNumber(app.downloadCount)} {app.downloadCount === 1 ? 'download' : 'downloads'}</span>
                <span>{formatCompactNumber(app.viewCount)} {app.viewCount === 1 ? 'view' : 'views'}</span>
                <span>{app.ageRating}</span>
              </div>
            </div>
          </div>

          {app.bannerUrl && (
            <div className="overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 h-64 sm:h-80 bg-slate-900">
              <img src={app.bannerUrl} alt={`${app.name} preview`} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            </div>
          )}

          {/* Description */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-3">About this {app.appType}</h2>
            <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
              {app.longDescription || <span className="text-slate-500 dark:text-slate-400">No description provided.</span>}
            </div>
          </div>

          {/* Permissions & Technical Info */}
          <div className="pt-6 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-3">Package Technical Details</h2>
              <dl className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500">Version</dt>
                  <dd className="font-mono text-slate-900 dark:text-white tabular-nums">
                    {activeVersion ? `${activeVersion.versionName} (${activeVersion.versionCode})` : 'Unavailable'}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500">Format & Size</dt>
                  <dd className="font-mono text-slate-900 dark:text-white tabular-nums">
                    {activeVersion ? `${activeVersion.format} · ${formatBytes(activeVersion.fileSizeBytes)}` : 'Unavailable'}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500">Android Compatibility</dt>
                  <dd className="text-slate-900 dark:text-white text-right">{activeVersion?.supportedAndroid || 'Unavailable'}</dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500">SDK Range</dt>
                  <dd className="font-mono text-slate-900 dark:text-white">
                    {activeVersion?.minSdk || '—'} / {activeVersion?.targetSdk || '—'}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500">CPU Architectures</dt>
                  <dd className="font-mono text-slate-900 dark:text-white text-right">
                    {activeVersion && activeVersion.abis.length > 0 ? activeVersion.abis.join(', ') : 'Unavailable'}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500">Detected Framework</dt>
                  <dd className="text-slate-900 dark:text-white">{activeVersion?.frameworkDetected || 'Unavailable'}</dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500">Last Updated</dt>
                  <dd className="text-slate-900 dark:text-white tabular-nums">{formatDateShort(app.updatedAt)}</dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500">Security Scan</dt>
                  <dd className="text-slate-900 dark:text-white text-right">
                    {scanStatusLabel(activeVersion?.scanStatus || 'not_configured')}
                    {typeof activeVersion?.riskScore === 'number' ? ` · Risk ${activeVersion.riskScore}/100` : ''}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-4">
                  <dt className="text-slate-500">Certificate Continuity</dt>
                  <dd className="text-slate-900 dark:text-white text-right capitalize">
                    {(activeVersion?.certContinuityStatus || 'unavailable').replace(/_/g, ' ')}
                  </dd>
                </div>
                {activeVersion?.certFingerprint && (
                  <div className="py-2 flex flex-col gap-1">
                    <dt className="text-slate-500">Signing Cert SHA-256</dt>
                    <dd className="font-mono text-[10px] break-all text-slate-700 dark:text-slate-300">
                      {activeVersion.certFingerprint}
                    </dd>
                  </div>
                )}
              </dl>
            </div>

            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-3">Declared Permissions</h2>
              {activeVersion && activeVersion.permissions.length > 0 ? (
                <ul className="space-y-1.5 text-xs font-mono text-slate-600 dark:text-slate-300 max-h-60 overflow-y-auto pr-2">
                  {activeVersion.permissions.map((perm) => (
                    <li key={perm} className="py-1 border-b border-slate-100 dark:border-slate-800/70">
                      {perm}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Permissions list unavailable until extracted by Android SDK aapt2 or supplied via XAPK manifest.json.
                </p>
              )}
            </div>
          </div>

          {/* Previous Versions & Mirrors */}
          {versions.length > 0 && (
            <div className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Version History & Release Notes</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Version</th>
                      <th className="py-2 pr-4 font-medium">Format</th>
                      <th className="py-2 pr-4 font-medium">Size</th>
                      <th className="py-2 pr-4 font-medium">Released</th>
                      <th className="py-2 font-medium text-right">Select</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {versions.map((ver) => (
                      <tr key={ver.id} className={ver.id === activeVersion?.id ? 'bg-blue-50/50 dark:bg-blue-500/5' : ''}>
                        <td className="py-2.5 pr-4 font-mono font-medium text-slate-900 dark:text-white tabular-nums">
                          {ver.versionName} ({ver.versionCode})
                        </td>
                        <td className="py-2.5 pr-4">{ver.format}</td>
                        <td className="py-2.5 pr-4 tabular-nums">{formatBytes(ver.fileSizeBytes)}</td>
                        <td className="py-2.5 pr-4 tabular-nums">{formatDateShort(ver.createdAt)}</td>
                        <td className="py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedVersionId(ver.id)}
                            className="text-blue-600 dark:text-blue-400 font-medium hover:underline"
                          >
                            {ver.id === activeVersion?.id ? 'Selected' : 'Use version'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {activeVersion?.releaseNotes && (
                <div className="rounded-xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  <p className="font-semibold text-slate-900 dark:text-white mb-1">What's new in {activeVersion.versionName}</p>
                  {activeVersion.releaseNotes}
                </div>
              )}
            </div>
          )}

          {/* Reviews Section */}
          <div className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-6">
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">Ratings & User Reviews</h2>

            <form onSubmit={handleReviewSubmit} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">Write a review</p>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRating(star)}
                      aria-label={`Rate ${star} stars`}
                      className="p-0.5"
                    >
                      <Star className={`w-4 h-4 ${star <= rating ? 'text-amber-500 fill-amber-500' : 'text-slate-400'}`} />
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="text"
                value={reviewTitle}
                onChange={(e) => setReviewTitle(e.target.value)}
                placeholder="Short summary (optional)"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
              />
              <textarea
                rows={3}
                required
                value={reviewBody}
                onChange={(e) => setReviewBody(e.target.value)}
                placeholder="Share compatibility feedback, stability notes, or review thoughts..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={submittingReview}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
              >
                {user ? (submittingReview ? 'Submitting...' : 'Submit Review') : 'Sign in to Review'}
              </button>
            </form>

            {reviews.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">No user reviews yet. Be the first to review {app.name}.</p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {reviews.map((rev) => (
                  <article key={rev.id} className="py-4">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-white">{rev.userName}</span>
                      <span className="text-slate-500 tabular-nums">{formatDateShort(rev.createdAt)}</span>
                    </div>
                    <div className="flex items-center gap-0.5 mt-1">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star key={s} className={`w-3.5 h-3.5 ${s <= rev.rating ? 'text-amber-500 fill-amber-500' : 'text-slate-300 dark:text-slate-700'}`} />
                      ))}
                    </div>
                    {rev.title && <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1.5">{rev.title}</p>}
                    <p className="text-sm text-slate-600 dark:text-slate-300 mt-1 leading-relaxed">{rev.body}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Sticky Download & Verification Sidebar */}
        <aside className="space-y-5 lg:sticky lg:top-20">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 space-y-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Latest package</p>
              <p className="text-lg font-bold text-slate-900 dark:text-white font-mono tabular-nums mt-0.5">
                {activeVersion ? `v${activeVersion.versionName} · ${activeVersion.format}` : 'No file'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {activeVersion ? formatBytes(activeVersion.fileSizeBytes) : '—'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void handleDownload()}
              disabled={!activeVersion}
              className="w-full py-3 px-4 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Download className="w-4 h-4" />
              Download {activeVersion?.format || 'APK'}
            </button>

            {downloadProgress && (
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600 dark:text-slate-300 tabular-nums">
                  <span>{downloadProgress.active ? 'Downloading...' : downloadProgress.verified ? 'SHA-256 Verified' : 'Complete'}</span>
                  <span>
                    {downloadProgress.percent}%{downloadProgress.active && downloadProgress.speedKbps > 0 ? ` · ${downloadProgress.speedKbps} KB/s` : ''}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full bg-blue-600 transition-all" style={{ width: `${downloadProgress.percent}%` }} />
                </div>
              </div>
            )}

            {/* SHA-256 Verification Box */}
            {activeVersion?.sha256 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 font-medium">
                    <ShieldCheck className="w-3.5 h-3.5 text-blue-500" />
                    SHA-256 Checksum
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText(activeVersion.sha256, 'SHA-256')}
                    className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {copiedSha ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedSha ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <p className="font-mono text-[11px] break-all text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  {activeVersion.sha256}
                </p>
              </div>
            )}

            {/* Device Compatibility Hint */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
              <p className="font-medium text-slate-900 dark:text-white mb-0.5">Visitor Device Compatibility</p>
              <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                {compatibility === 'compatible'
                  ? `Compatible with ${visitorDevice.label}.`
                  : compatibility === 'incompatible'
                    ? `Requires higher Android API than ${visitorDevice.label}.`
                    : visitorDevice.label}
              </p>
            </div>

            {/* Mirrors */}
            {mirrors.length > 0 && (
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <p className="text-xs font-medium text-slate-900 dark:text-white">Download Mirrors</p>
                {mirrors.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void handleDownload(m.url, m.label)}
                    className="w-full flex items-center justify-between text-xs px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 transition-colors"
                  >
                    <span className="truncate text-slate-700 dark:text-slate-200">{m.label}</span>
                    <span className="text-slate-400 shrink-0 ml-2">{m.region}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Utility Actions */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-2 text-xs">
              <button type="button" onClick={() => void handleSaveList('favorite')} className="py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 flex flex-col items-center gap-1 text-slate-600 dark:text-slate-300">
                <Heart className="w-3.5 h-3.5" />
                Favorite
              </button>
              <button type="button" onClick={() => void handleSaveList('wishlist')} className="py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 flex flex-col items-center gap-1 text-slate-600 dark:text-slate-300">
                <Bookmark className="w-3.5 h-3.5" />
                Wishlist
              </button>
              <button type="button" onClick={() => void openQrModal()} className="py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 flex flex-col items-center gap-1 text-slate-600 dark:text-slate-300">
                <QrCode className="w-3.5 h-3.5" />
                QR Code
              </button>
              <button type="button" onClick={() => void copyText(window.location.href, 'Link')} className="py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 flex flex-col items-center gap-1 text-slate-600 dark:text-slate-300">
                <Share2 className="w-3.5 h-3.5" />
                Share
              </button>
              <button type="button" onClick={() => toggleCompare(app)} className={`py-2 rounded-lg border flex flex-col items-center gap-1 ${inCompare ? 'border-blue-500 text-blue-500' : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-blue-500'}`}>
                <GitCompare className="w-3.5 h-3.5" />
                Compare
              </button>
              <button type="button" onClick={() => setReportOpen(true)} className="py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-red-500 flex flex-col items-center gap-1 text-slate-600 dark:text-slate-300">
                <Flag className="w-3.5 h-3.5" />
                Report
              </button>
            </div>
          </div>

          {/* Publisher Links */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-2 text-xs">
            <p className="font-semibold text-slate-900 dark:text-white">Developer & Legal</p>
            {app.privacyUrl && (
              <a href={safeHref(app.privacyUrl)} target="_blank" rel="noreferrer" className="flex items-center justify-between text-slate-600 dark:text-slate-300 hover:text-blue-500 py-1">
                Privacy Policy <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {app.websiteUrl && (
              <a href={safeHref(app.websiteUrl)} target="_blank" rel="noreferrer" className="flex items-center justify-between text-slate-600 dark:text-slate-300 hover:text-blue-500 py-1">
                Developer Website <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {app.supportEmail && <p className="text-slate-500 py-1">Support: {app.supportEmail}</p>}
          </div>
        </aside>
      </section>

      {/* Similar Apps & Related Games */}
      {(aiSimilar.length > 0 || similar.length > 0) && (
        <section className="pt-8 border-t border-slate-200 dark:border-slate-800 space-y-5">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">
            {aiSimilar.length > 0 ? 'Recommended Alternatives' : 'Similar & Alternative Apps'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {(aiSimilar.length > 0 ? aiSimilar.map((x) => x.app) : similar).map((item) => (
              <AppCard key={item.id} app={item} compact />
            ))}
          </div>
        </section>
      )}

      {relatedGames.length > 0 && (
        <section className="pt-8 border-t border-slate-200 dark:border-slate-800">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-5">Related Games</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {relatedGames.map((item) => (
              <AppCard key={item.id} app={item} compact />
            ))}
          </div>
        </section>
      )}

      {/* QR Code Modal */}
      {qrOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4" onClick={() => setQrOpen(false)} role="dialog" aria-modal="true" aria-label="QR Code for app">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 max-w-xs w-full text-center space-y-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Scan on Android</h3>
            {qrDataUrl ? (
              <img src={qrDataUrl} alt={`QR code for ${app.name}`} className="w-48 h-48 mx-auto rounded-lg bg-white p-2" />
            ) : (
              <div className="w-48 h-48 mx-auto rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
            )}
            <p className="text-xs text-slate-500 dark:text-slate-400">Open {app.name} directly on your mobile device.</p>
            <button type="button" onClick={() => setQrOpen(false)} className="w-full py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">Close</button>
          </div>
        </div>
      )}

      {/* Report Modal */}
      {reportOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4" onClick={() => setReportOpen(false)} role="dialog" aria-modal="true" aria-label="Report app issue">
          <form onSubmit={handleReportSubmit} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 max-w-md w-full space-y-4" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">Report {app.name}</h3>
            <div className="space-y-2">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300 block">Issue Type</label>
              <select value={reportType} onChange={(e) => setReportType(e.target.value as typeof reportType)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm">
                <option value="malware">Malware / Security Concern</option>
                <option value="fake_app">Fake / Impersonating App</option>
                <option value="broken_link">Broken Download Link</option>
                <option value="dmca">Copyright / DMCA Claim</option>
              </select>
            </div>
            <input required value={reportSubject} onChange={(e) => setReportSubject(e.target.value)} placeholder="Brief subject" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
            <textarea required rows={4} value={reportDetails} onChange={(e) => setReportDetails(e.target.value)} placeholder="Describe the problem in detail..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReportOpen(false)} className="px-4 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">Cancel</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold">Submit Report</button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}

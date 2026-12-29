import { useEffect, useState, type FormEvent } from 'react';
import { Trash2, Plus, Download, RefreshCw } from 'lucide-react';
import { apiFetch, apiUrl, getAuthToken, isUnauthorizedError } from '../lib/api';
import { useApp } from '../context/AppContext';
import { formatDateShort } from '../utils/marketplace';

interface AdminTabProps {
  onAuthExpired?: (message?: string) => void;
}

function handleTabError(
  err: unknown,
  fallback: string,
  showToast: (text: string, tone?: 'info' | 'success' | 'error') => void,
  onAuthExpired?: (message?: string) => void,
  setLoadError?: (msg: string) => void,
) {
  const msg = err instanceof Error ? err.message : fallback;
  if (isUnauthorizedError(err)) {
    if (onAuthExpired) {
      onAuthExpired('Authentication required. Please unlock the Super Admin Panel again.');
      return;
    }
  }
  if (setLoadError) setLoadError(msg);
  showToast(msg, 'error');
}

function TabErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rounded-xl border border-red-400/40 bg-red-500/10 p-5 flex flex-wrap items-center justify-between gap-3 text-xs text-red-700 dark:text-red-300">
      <span>{message}</span>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-400/50 bg-white dark:bg-slate-900 text-red-600 dark:text-red-300 font-semibold hover:bg-red-50 dark:hover:bg-red-950/30"
      >
        <RefreshCw className="w-3.5 h-3.5" /> Retry
      </button>
    </div>
  );
}

export function AdminLanguagesTab({ onAuthExpired }: AdminTabProps = {}) {
  const { showToast, refreshPublicConfig } = useApp();
  const [languages, setLanguages] = useState<Array<{ code: string; name: string; nativeName: string; enabled: boolean; isDefault: boolean }>>([]);
  const [translations, setTranslations] = useState<Array<{ id: string; langCode: string; key: string; value: string }>>([]);
  const [loadError, setLoadError] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [nativeName, setNativeName] = useState('');
  const [trLang, setTrLang] = useState('as');
  const [trKey, setTrKey] = useState('heroTitle');
  const [trVal, setTrVal] = useState('');

  const load = async () => {
    if (!getAuthToken()) {
      onAuthExpired?.('Authentication required. Please unlock the Super Admin Panel again.');
      return;
    }
    setLoadError('');
    try {
      const res = await apiFetch<{ languages: typeof languages; translations: typeof translations }>('/api/admin/languages');
      setLanguages(res.languages);
      setTranslations(res.translations);
    } catch (err) {
      handleTabError(err, 'Failed to load languages.', showToast, onAuthExpired, setLoadError);
    }
  };

  useEffect(() => { void load(); }, []);

  const addLang = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/languages', { method: 'POST', body: JSON.stringify({ code, name, nativeName, enabled: true }) });
      setCode(''); setName(''); setNativeName('');
      showToast('Language saved.', 'success');
      await load();
      await refreshPublicConfig();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save language.', 'error');
    }
  };

  const setDefaultLang = async (lang: { code: string; name: string; nativeName: string }) => {
    try {
      await apiFetch('/api/admin/languages', { method: 'POST', body: JSON.stringify({ ...lang, enabled: true, isDefault: true }) });
      showToast(`${lang.name} set as default language.`, 'success');
      await load();
      await refreshPublicConfig();
    } catch (err) {
      handleTabError(err, 'Could not update default language.', showToast, onAuthExpired);
    }
  };

  const delLang = async (langCode: string) => {
    try {
      await apiFetch(`/api/admin/languages/${encodeURIComponent(langCode)}`, { method: 'DELETE' });
      showToast('Language removed.', 'info');
      await load();
      await refreshPublicConfig();
    } catch (err) {
      handleTabError(err, 'Cannot delete language.', showToast, onAuthExpired);
    }
  };

  const saveTr = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/translations', { method: 'POST', body: JSON.stringify({ langCode: trLang, key: trKey, value: trVal }) });
      setTrVal('');
      showToast('Translation override saved.', 'success');
      await load();
    } catch (err) {
      handleTabError(err, 'Could not save translation.', showToast, onAuthExpired);
    }
  };

  const delTr = async (id: string) => {
    try {
      await apiFetch(`/api/admin/translations/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      handleTabError(err, 'Could not delete translation.', showToast, onAuthExpired);
    }
  };

  if (loadError) return <TabErrorState message={loadError} onRetry={() => void load()} />;

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-4">
        <h2 className="text-base font-bold">Configured Languages (English, Hindi, Assamese, Bengali, Spanish + Custom)</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {languages.map((l) => (
            <div key={l.code} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 flex items-center justify-between gap-2">
              <div>
                <p className="font-semibold">{l.name} ({l.code.toUpperCase()})</p>
                <p className="text-slate-500">{l.nativeName}</p>
              </div>
              <div className="flex items-center gap-2">
                {l.isDefault ? (
                  <span className="text-[11px] font-semibold text-sky-500">Default</span>
                ) : (
                  <button type="button" onClick={() => void setDefaultLang(l)} className="text-blue-600 dark:text-blue-400 hover:underline">Set Default</button>
                )}
                {l.code !== 'en' && (
                  <button type="button" onClick={() => void delLang(l.code)} className="text-red-500" aria-label={`Delete ${l.name}`}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={addLang} className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code (e.g. ta, fr)" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Name (e.g. Tamil)" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <input required value={nativeName} onChange={(e) => setNativeName(e.target.value)} placeholder="Native (e.g. தமிழ்)" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold inline-flex items-center justify-center gap-1.5">
            <Plus className="w-3.5 h-3.5" /> Add Language
          </button>
        </form>
      </section>

      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-4">
        <h2 className="text-base font-bold">Translation Overrides</h2>
        <form onSubmit={saveTr} className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
          <select value={trLang} onChange={(e) => setTrLang(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
            {languages.map((l) => <option key={l.code} value={l.code}>{l.code.toUpperCase()} · {l.name}</option>)}
          </select>
          <select value={trKey} onChange={(e) => setTrKey(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
            {['discover', 'games', 'news', 'developers', 'signIn', 'searchPlaceholder', 'heroTitle', 'heroSubtitle', 'exploreCatalog', 'openConsole'].map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <input required value={trVal} onChange={(e) => setTrVal(e.target.value)} placeholder="Translated string..." className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white font-semibold">Save Override</button>
        </form>
        {translations.length > 0 && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {translations.map((tr) => (
              <div key={tr.id} className="py-2 flex items-center justify-between gap-3">
                <p className="min-w-0 truncate"><span className="font-mono font-semibold text-sky-500">{tr.langCode}.{tr.key}</span> → {tr.value}</p>
                <button type="button" onClick={() => void delTr(tr.id)} className="text-red-500 shrink-0"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function AdminAdsTab({ onAuthExpired }: AdminTabProps = {}) {
  const { showToast, refreshPublicConfig } = useApp();
  const [adsEnabled, setAdsEnabled] = useState(false);
  const [ads, setAds] = useState<Array<{ id: string; title: string; subtitle: string; placement: string; targetUrl: string; active: boolean; impressions: number; clicks: number; ctr: number; cpmCents: number; estimatedRevenueCents: number; startsAt: string; endsAt: string }>>([]);
  const [loadError, setLoadError] = useState('');
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [placement, setPlacement] = useState('homepage');
  const [targetUrl, setTargetUrl] = useState('');
  const [cpmCents, setCpmCents] = useState(0);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');

  const load = async () => {
    if (!getAuthToken()) {
      onAuthExpired?.('Authentication required. Please unlock the Super Admin Panel again.');
      return;
    }
    setLoadError('');
    try {
      const res = await apiFetch<{ adsEnabled: boolean; ads: typeof ads }>('/api/admin/ads');
      setAdsEnabled(res.adsEnabled);
      setAds(res.ads);
    } catch (err) {
      handleTabError(err, 'Failed to load ad campaigns.', showToast, onAuthExpired, setLoadError);
    }
  };

  useEffect(() => { void load(); }, []);

  const toggleGlobal = async () => {
    try {
      await apiFetch('/api/admin/settings', { method: 'PATCH', body: JSON.stringify({ adsEnabled: !adsEnabled }) });
      showToast(!adsEnabled ? 'Advertisements enabled globally.' : 'Advertisements disabled globally.', 'success');
      await load();
      await refreshPublicConfig();
    } catch (err) {
      handleTabError(err, 'Failed to update ad setting.', showToast, onAuthExpired);
    }
  };

  const createAd = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/ads', {
        method: 'POST',
        body: JSON.stringify({ title, subtitle, placement, targetUrl, cpmCents: Number(cpmCents), startsAt, endsAt, active: true }),
      });
      setTitle(''); setSubtitle(''); setTargetUrl('');
      showToast('Ad campaign created.', 'success');
      await load();
    } catch (err) {
      handleTabError(err, 'Failed to create ad.', showToast, onAuthExpired);
    }
  };

  const toggleAd = async (id: string, active: boolean) => {
    try {
      await apiFetch(`/api/admin/ads/${id}`, { method: 'PATCH', body: JSON.stringify({ active: !active }) });
      await load();
    } catch (err) {
      handleTabError(err, 'Failed to update ad status.', showToast, onAuthExpired);
    }
  };

  const deleteAd = async (id: string) => {
    try {
      await apiFetch(`/api/admin/ads/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      handleTabError(err, 'Failed to delete ad.', showToast, onAuthExpired);
    }
  };

  if (loadError) return <TabErrorState message={loadError} onRetry={() => void load()} />;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold">Advertisement System</h2>
          <p className="text-xs text-slate-500">Manage placements, scheduling, live impression/click tracking, and estimated CPM revenue.</p>
        </div>
        <button type="button" onClick={() => void toggleGlobal()} className={`px-4 py-2 rounded-lg text-xs font-semibold ${adsEnabled ? 'bg-emerald-600 text-white' : 'border border-slate-300 dark:border-slate-700'}`}>
          {adsEnabled ? 'Ads Enabled (Click to Disable)' : 'Ads Disabled (Click to Enable)'}
        </button>
      </div>

      <form onSubmit={createAd} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
        <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Campaign title" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
        <input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} placeholder="Short subtitle" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
        <select value={placement} onChange={(e) => setPlacement(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
          <option value="homepage">Homepage</option>
          <option value="banner">Banner</option>
          <option value="app_page">App Page</option>
          <option value="discovery">Discovery</option>
        </select>
        <input required value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} placeholder="https://..." className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
        <input type="number" min={0} value={cpmCents} onChange={(e) => setCpmCents(Number(e.target.value))} placeholder="CPM (cents)" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
        <div className="flex gap-2">
          <input type="date" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-2" />
          <input type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-2" />
        </div>
        <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold">Create Ad Campaign</button>
      </form>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto">
        {ads.length === 0 ? (
          <p className="p-6 text-xs text-slate-500 text-center">No ad campaigns configured yet.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr><th className="py-3 px-4">Title</th><th className="py-3 px-4">Placement</th><th className="py-3 px-4">Impressions</th><th className="py-3 px-4">Clicks / CTR</th><th className="py-3 px-4">Est. Rev</th><th className="py-3 px-4 text-right">Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {ads.map((a) => (
                <tr key={a.id}>
                  <td className="py-2.5 px-4 font-semibold">{a.title}</td>
                  <td className="py-2.5 px-4 capitalize">{a.placement}</td>
                  <td className="py-2.5 px-4 tabular-nums">{a.impressions}</td>
                  <td className="py-2.5 px-4 tabular-nums">{a.clicks} ({a.ctr}%)</td>
                  <td className="py-2.5 px-4 tabular-nums">${(a.estimatedRevenueCents / 100).toFixed(2)}</td>
                  <td className="py-2.5 px-4 text-right space-x-2">
                    <button type="button" onClick={() => void toggleAd(a.id, a.active)} className="text-blue-600 dark:text-blue-400 hover:underline">{a.active ? 'Pause' : 'Enable'}</button>
                    <button type="button" onClick={() => void deleteAd(a.id)} className="text-red-500"><Trash2 className="w-3.5 h-3.5 inline" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function AdminBillingTab({ onAuthExpired }: AdminTabProps = {}) {
  const { showToast } = useApp();
  const [data, setData] = useState<{
    paymentGatewayStatus: string;
    revenue: { totalPaidCents: number; totalRefundedCents: number; netCents: number };
    plans: Array<{ id: string; name: string; monthlyPriceCents: number; currency: string; maxApps: number; active: boolean }>;
    payments: Array<Record<string, unknown>>;
    refunds: Array<Record<string, unknown>>;
  } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [planName, setPlanName] = useState('');
  const [priceCents, setPriceCents] = useState(0);
  const [maxApps, setMaxApps] = useState(10);

  const load = async () => {
    if (!getAuthToken()) {
      onAuthExpired?.('Authentication required. Please unlock the Super Admin Panel again.');
      return;
    }
    setLoadError('');
    try {
      const res = await apiFetch<NonNullable<typeof data>>('/api/admin/billing');
      setData(res);
    } catch (err) {
      handleTabError(err, 'Failed to load billing data.', showToast, onAuthExpired, setLoadError);
    }
  };

  useEffect(() => { void load(); }, []);

  const addPlan = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/plans', { method: 'POST', body: JSON.stringify({ name: planName, monthlyPriceCents: Number(priceCents), maxApps: Number(maxApps) }) });
      setPlanName(''); setPriceCents(0);
      showToast('Subscription plan created.', 'success');
      await load();
    } catch (err) {
      handleTabError(err, 'Failed to create plan.', showToast, onAuthExpired);
    }
  };

  const delPlan = async (id: string) => {
    try {
      await apiFetch(`/api/admin/plans/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      handleTabError(err, 'Failed to delete plan.', showToast, onAuthExpired);
    }
  };

  const updatePayment = async (id: string, status: string) => {
    try {
      await apiFetch(`/api/admin/payments/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await load();
    } catch (err) {
      handleTabError(err, 'Failed to update payment.', showToast, onAuthExpired);
    }
  };

  const updateRefund = async (id: string, status: string) => {
    try {
      await apiFetch(`/api/admin/refunds/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await load();
    } catch (err) {
      handleTabError(err, 'Failed to update refund.', showToast, onAuthExpired);
    }
  };

  if (loadError) return <TabErrorState message={loadError} onRetry={() => void load()} />;
  if (!data) return <div className="h-32 animate-pulse bg-slate-200/50 dark:bg-slate-800/40 rounded-xl" />;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-300">
        Payment Gateway Status: <strong>{data.paymentGatewayStatus}</strong>. Live card/UPI charges remain intentionally disabled until Stripe or Razorpay credentials and compliance checks are configured in server secrets.
      </div>

      <div className="grid grid-cols-3 gap-4 text-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 tabular-nums">
        <div><p className="text-xl font-bold">${(data.revenue.totalPaidCents / 100).toFixed(2)}</p><p className="text-xs text-slate-500">Paid revenue</p></div>
        <div><p className="text-xl font-bold">${(data.revenue.totalRefundedCents / 100).toFixed(2)}</p><p className="text-xs text-slate-500">Refunded</p></div>
        <div><p className="text-xl font-bold">${(data.revenue.netCents / 100).toFixed(2)}</p><p className="text-xs text-slate-500">Net revenue</p></div>
      </div>

      <form onSubmit={addPlan} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
        <input required value={planName} onChange={(e) => setPlanName(e.target.value)} placeholder="Plan name (e.g. Pro Studio)" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
        <input type="number" min={0} value={priceCents} onChange={(e) => setPriceCents(Number(e.target.value))} placeholder="Price cents/mo" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
        <input type="number" min={1} value={maxApps} onChange={(e) => setMaxApps(Number(e.target.value))} placeholder="Max apps" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
        <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold">Add Plan</button>
      </form>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-2 text-xs">
        <h3 className="font-bold text-sm">Subscription Plans</h3>
        {data.plans.length === 0 ? <p className="text-slate-500">No subscription plans created yet.</p> : data.plans.map((p) => (
          <div key={p.id} className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
            <span><strong>{p.name}</strong> · ${(p.monthlyPriceCents / 100).toFixed(2)}/mo · Max {p.maxApps} apps</span>
            <button type="button" onClick={() => void delPlan(p.id)} className="text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-2">
          <h3 className="font-bold text-sm">Payments & Invoices</h3>
          {data.payments.length === 0 ? <p className="text-slate-500">No payment records.</p> : data.payments.map((p) => (
            <div key={String(p.id)} className="py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0 truncate">
                <p className="font-mono font-semibold">{String(p.invoice_number)}</p>
                <p className="text-slate-500">{String(p.user_email)} · ${(Number(p.amount_cents) / 100).toFixed(2)}</p>
              </div>
              <select value={String(p.status)} onChange={(e) => void updatePayment(String(p.id), e.target.value)} className="rounded border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1">
                {['pending_gateway', 'paid', 'refunded', 'failed', 'cancelled'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          ))}
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-2">
          <h3 className="font-bold text-sm">Refund Requests</h3>
          {data.refunds.length === 0 ? <p className="text-slate-500">No refund requests.</p> : data.refunds.map((r) => (
            <div key={String(r.id)} className="py-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
              <div className="min-w-0 truncate">
                <p className="font-medium">{String(r.user_email)} · ${(Number(r.amount_cents) / 100).toFixed(2)}</p>
                <p className="text-slate-500">{String(r.reason)}</p>
              </div>
              <select value={String(r.status)} onChange={(e) => void updateRefund(String(r.id), e.target.value)} className="rounded border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1">
                {['requested', 'approved', 'rejected', 'processed'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function AdminCmsTab({ onAuthExpired }: AdminTabProps = {}) {
  const { showToast } = useApp();
  const [cms, setCms] = useState<{ news: Array<Record<string, unknown>>; collections: Array<Record<string, unknown>>; banners: Array<Record<string, unknown>>; faqs: Array<Record<string, unknown>> } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [colTitle, setColTitle] = useState('');
  const [colSub, setColSub] = useState('');
  const [faqCat, setFaqCat] = useState('General');
  const [faqQ, setFaqQ] = useState('');
  const [faqA, setFaqA] = useState('');

  const load = async () => {
    if (!getAuthToken()) {
      onAuthExpired?.('Authentication required. Please unlock the Super Admin Panel again.');
      return;
    }
    setLoadError('');
    try {
      setCms(await apiFetch('/api/admin/cms'));
    } catch (err) {
      handleTabError(err, 'Failed to load CMS content.', showToast, onAuthExpired, setLoadError);
    }
  };
  useEffect(() => { void load(); }, []);

  if (loadError) return <TabErrorState message={loadError} onRetry={() => void load()} />;
  if (!cms) return <div className="h-32 animate-pulse bg-slate-200/50 dark:bg-slate-800/40 rounded-xl" />;

  return (
    <div className="space-y-6 text-xs">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
        <h3 className="text-sm font-bold">Homepage Banners</h3>
        <form onSubmit={async (e) => { e.preventDefault(); try { await apiFetch('/api/admin/banners', { method: 'POST', body: JSON.stringify({ title: bannerTitle, targetUrl: bannerUrl }) }); setBannerTitle(''); setBannerUrl(''); showToast('Banner added.', 'success'); await load(); } catch (err) { handleTabError(err, 'Failed to add banner.', showToast, onAuthExpired); } }} className="flex flex-wrap gap-2">
          <input required value={bannerTitle} onChange={(e) => setBannerTitle(e.target.value)} placeholder="Banner title" className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <input value={bannerUrl} onChange={(e) => setBannerUrl(e.target.value)} placeholder="Target URL" className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold">Add Banner</button>
        </form>
        {cms.banners.map((b) => (
          <div key={String(b.id)} className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
            <span><strong>{String(b.title)}</strong> · {String(b.target_url || 'No link')}</span>
            <button type="button" onClick={async () => { try { await apiFetch(`/api/admin/banners/${String(b.id)}`, { method: 'DELETE' }); await load(); } catch (err) { handleTabError(err, 'Failed to delete banner.', showToast, onAuthExpired); } }} className="text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
        <h3 className="text-sm font-bold">App Collections</h3>
        <form onSubmit={async (e) => { e.preventDefault(); try { await apiFetch('/api/admin/collections', { method: 'POST', body: JSON.stringify({ title: colTitle, subtitle: colSub }) }); setColTitle(''); setColSub(''); showToast('Collection created.', 'success'); await load(); } catch (err) { handleTabError(err, 'Failed to create collection.', showToast, onAuthExpired); } }} className="flex flex-wrap gap-2">
          <input required value={colTitle} onChange={(e) => setColTitle(e.target.value)} placeholder="Collection title" className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <input value={colSub} onChange={(e) => setColSub(e.target.value)} placeholder="Subtitle" className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold">Add Collection</button>
        </form>
        {cms.collections.map((c) => (
          <div key={String(c.id)} className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
            <span><strong>{String(c.title)}</strong> · {String(c.subtitle || '')}</span>
            <button type="button" onClick={async () => { try { await apiFetch(`/api/admin/collections/${String(c.id)}`, { method: 'DELETE' }); await load(); } catch (err) { handleTabError(err, 'Failed to delete collection.', showToast, onAuthExpired); } }} className="text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
        <h3 className="text-sm font-bold">FAQ Management</h3>
        <form onSubmit={async (e) => { e.preventDefault(); try { await apiFetch('/api/admin/faqs', { method: 'POST', body: JSON.stringify({ category: faqCat, question: faqQ, answer: faqA }) }); setFaqQ(''); setFaqA(''); showToast('FAQ added.', 'success'); await load(); } catch (err) { handleTabError(err, 'Failed to add FAQ.', showToast, onAuthExpired); } }} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input value={faqCat} onChange={(e) => setFaqCat(e.target.value)} placeholder="Category" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <input required value={faqQ} onChange={(e) => setFaqQ(e.target.value)} placeholder="Question" className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <textarea required value={faqA} onChange={(e) => setFaqA(e.target.value)} placeholder="Answer" className="sm:col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white font-semibold sm:w-fit">Add FAQ</button>
        </form>
        {cms.faqs.map((f) => (
          <div key={String(f.id)} className="flex justify-between gap-3 py-2 border-b border-slate-100 dark:border-slate-800">
            <div><p className="font-semibold">[{String(f.category)}] {String(f.question)}</p><p className="text-slate-500">{String(f.answer)}</p></div>
            <button type="button" onClick={async () => { try { await apiFetch(`/api/admin/faqs/${String(f.id)}`, { method: 'DELETE' }); await load(); } catch (err) { handleTabError(err, 'Failed to delete FAQ.', showToast, onAuthExpired); } }} className="text-red-500 shrink-0"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminDmcaAndPrivacyTab({ onAuthExpired }: AdminTabProps = {}) {
  const { showToast } = useApp();
  const [complaints, setComplaints] = useState<Array<Record<string, unknown>>>([]);
  const [deletions, setDeletions] = useState<Array<Record<string, unknown>>>([]);
  const [loadError, setLoadError] = useState('');

  const load = async () => {
    if (!getAuthToken()) {
      onAuthExpired?.('Authentication required. Please unlock the Super Admin Panel again.');
      return;
    }
    setLoadError('');
    try {
      const [d, r] = await Promise.all([
        apiFetch<{ complaints: typeof complaints }>('/api/admin/dmca'),
        apiFetch<{ requests: typeof deletions }>('/api/admin/deletion-requests'),
      ]);
      setComplaints(d.complaints);
      setDeletions(r.requests);
    } catch (err) {
      handleTabError(err, 'Failed to load DMCA and privacy records.', showToast, onAuthExpired, setLoadError);
    }
  };
  useEffect(() => { void load(); }, []);

  const downloadEvidence = async (id: string, name: string) => {
    try {
      const token = getAuthToken();
      const resp = await fetch(apiUrl(`/api/admin/dmca/${id}/evidence`), { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (resp.status === 401) {
        onAuthExpired?.('Authentication required. Please unlock the Super Admin Panel again.');
        return;
      }
      if (!resp.ok) { showToast('Evidence unavailable.', 'error'); return; }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name || 'evidence';
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      handleTabError(err, 'Evidence download failed.', showToast, onAuthExpired);
    }
  };

  if (loadError) return <TabErrorState message={loadError} onRetry={() => void load()} />;

  return (
    <div className="space-y-6 text-xs">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
        <h3 className="text-sm font-bold">DMCA Complaints, Evidence & Appeals</h3>
        {complaints.length === 0 ? <p className="text-slate-500">No DMCA complaints submitted.</p> : complaints.map((c) => (
          <div key={String(c.id)} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-2">
            <div className="flex flex-wrap justify-between gap-2">
              <span className="font-semibold">{String(c.claimant_name)} ({String(c.claimant_email)}) · {String(c.package_name || 'General')}</span>
              <div className="flex items-center gap-2">
                <select value={String(c.status)} onChange={async (e) => { try { await apiFetch(`/api/admin/dmca/${String(c.id)}`, { method: 'PATCH', body: JSON.stringify({ status: e.target.value }) }); showToast('DMCA updated.', 'success'); await load(); } catch (err) { handleTabError(err, 'Failed to update DMCA status.', showToast, onAuthExpired); } }} className="rounded border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1">
                  {['open', 'reviewing', 'takedown_enforced', 'rejected', 'appealed', 'restored'].map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <button type="button" onClick={async () => { try { await apiFetch(`/api/admin/dmca/${String(c.id)}`, { method: 'DELETE' }); await load(); } catch (err) { handleTabError(err, 'Failed to delete DMCA record.', showToast, onAuthExpired); } }} className="text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            </div>
            <p className="text-slate-600 dark:text-slate-300">{String(c.details)}</p>
            {Boolean(c.evidence_path) && (
              <button type="button" onClick={() => void downloadEvidence(String(c.id), String(c.evidence_name))} className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline">
                <Download className="w-3.5 h-3.5" /> Download Evidence ({String(c.evidence_name)})
              </button>
            )}
            {Boolean(c.appeal_text) && <p className="p-2 rounded bg-amber-500/10 text-amber-700 dark:text-amber-300">Appeal: {String(c.appeal_text)}</p>}
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
        <h3 className="text-sm font-bold">Privacy Data Deletion Requests</h3>
        {deletions.length === 0 ? <p className="text-slate-500">No deletion requests pending.</p> : deletions.map((r) => (
          <div key={String(r.id)} className="flex items-center justify-between gap-2 py-2 border-b border-slate-100 dark:border-slate-800">
            <div><p className="font-semibold">{String(r.email)}</p><p className="text-slate-500">{String(r.reason || 'No reason provided')} · {formatDateShort(String(r.created_at))}</p></div>
            <select value={String(r.status)} onChange={async (e) => { try { await apiFetch(`/api/admin/deletion-requests/${String(r.id)}`, { method: 'PATCH', body: JSON.stringify({ status: e.target.value }) }); await load(); } catch (err) { handleTabError(err, 'Failed to update deletion request.', showToast, onAuthExpired); } }} className="rounded border border-slate-300 dark:border-slate-700 bg-transparent px-2 py-1">
              {['pending', 'reviewing', 'completed', 'rejected'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdminTraceabilityTab({ onAuthExpired }: AdminTabProps = {}) {
  const { showToast } = useApp();
  const [data, setData] = useState<{
    note: string;
    total: number;
    counts: Record<string, number>;
    items: Array<{ id: string; name: string; module: string; frontend: string; backend: string; database: string; api: string; permission: string; testStatus: string; status: string; adminNote: string }>;
  } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const load = async () => {
    if (!getAuthToken()) {
      onAuthExpired?.('Authentication required. Please unlock the Super Admin Panel again.');
      return;
    }
    setLoadError('');
    try {
      setData(await apiFetch('/api/admin/traceability'));
    } catch (err) {
      handleTabError(err, 'Failed to load traceability matrix.', showToast, onAuthExpired, setLoadError);
    }
  };
  useEffect(() => { void load(); }, []);

  if (loadError) return <TabErrorState message={loadError} onRetry={() => void load()} />;
  if (!data) return <div className="h-32 animate-pulse bg-slate-200/50 dark:bg-slate-800/40 rounded-xl" />;

  const completed = data.counts.COMPLETED || 0;
  const pct = data.total > 0 ? Math.round((completed / data.total) * 100) : 0;
  const visible = data.items.filter((i) => {
    if (statusFilter !== 'ALL' && i.status !== statusFilter) return false;
    if (filter && !`${i.id} ${i.name} ${i.module}`.toLowerCase().includes(filter.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="space-y-5 text-xs">
      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-amber-800 dark:text-amber-300">
        <strong>Specification Notice:</strong> {data.note}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">Project Integration Status Dashboard</h2>
            <p className="text-slate-500 tabular-nums">{completed} of {data.total} verified complete ({pct}%) · {data.counts.CONFIGURATION_REQUIRED || 0} requiring external credentials/binaries</p>
          </div>
          <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>
        </div>
        <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
          <div className="h-full bg-sky-500 transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search feature ID, name, or module..." className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2" />
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2">
          {['ALL', 'COMPLETED', 'CONFIGURATION_REQUIRED', 'TESTING', 'IN_PROGRESS', 'FRONTEND_ONLY', 'BACKEND_ONLY', 'BLOCKED', 'NOT_STARTED'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto">
        <table className="w-full text-left text-[11px]">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
            <tr>
              <th className="py-2.5 px-3">ID</th>
              <th className="py-2.5 px-3">Feature</th>
              <th className="py-2.5 px-3">Module</th>
              <th className="py-2.5 px-3">Frontend</th>
              <th className="py-2.5 px-3">Backend / API</th>
              <th className="py-2.5 px-3">DB</th>
              <th className="py-2.5 px-3">Perm</th>
              <th className="py-2.5 px-3">Test</th>
              <th className="py-2.5 px-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {visible.map((i) => (
              <tr key={i.id}>
                <td className="py-2 px-3 font-mono font-semibold whitespace-nowrap">{i.id}</td>
                <td className="py-2 px-3 font-medium">{i.name}</td>
                <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{i.module}</td>
                <td className="py-2 px-3 text-slate-500">{i.frontend}</td>
                <td className="py-2 px-3 text-slate-500">{i.backend}</td>
                <td className="py-2 px-3 text-slate-500">{i.database}</td>
                <td className="py-2 px-3 text-slate-500">{i.permission}</td>
                <td className="py-2 px-3 text-slate-500">{i.testStatus}</td>
                <td className="py-2 px-3 whitespace-nowrap">
                  <select
                    value={i.status}
                    onChange={async (e) => {
                      try {
                        await apiFetch(`/api/admin/traceability/${i.id}`, { method: 'PATCH', body: JSON.stringify({ statusOverride: e.target.value }) });
                        showToast(`${i.id} status updated.`, 'success');
                        await load();
                      } catch (err) {
                        handleTabError(err, 'Failed to update status.', showToast, onAuthExpired);
                      }
                    }}
                    className={`rounded border px-1.5 py-0.5 font-semibold ${i.status === 'COMPLETED' ? 'border-emerald-500/40 text-emerald-600 dark:text-emerald-400' : 'border-amber-500/40 text-amber-600 dark:text-amber-400'} bg-transparent`}
                  >
                    {['COMPLETED', 'CONFIGURATION_REQUIRED', 'TESTING', 'IN_PROGRESS', 'FRONTEND_ONLY', 'BACKEND_ONLY', 'BLOCKED', 'NOT_STARTED'].map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminAccountsTab({ onRefresh, onAuthExpired }: { onRefresh: () => void } & AdminTabProps) {
  const { user, showToast, setSession } = useApp();
  const [selfName, setSelfName] = useState(user?.name || '');
  const [selfEmail, setSelfEmail] = useState(user?.email || '');
  const [selfPassword, setSelfPassword] = useState('');
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'developer' | 'user'>('admin');
  const [errorLogs, setErrorLogs] = useState<Array<Record<string, unknown>>>([]);

  useEffect(() => {
    if (!getAuthToken()) {
      onAuthExpired?.('Authentication required. Please unlock the Super Admin Panel again.');
      return;
    }
    apiFetch<{ logs: typeof errorLogs }>('/api/admin/error-logs')
      .then((r) => setErrorLogs(r.logs))
      .catch((err) => {
        if (isUnauthorizedError(err)) onAuthExpired?.('Authentication required. Please unlock the Super Admin Panel again.');
      });
  }, []);

  const updateSelf = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/self/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name: selfName, email: selfEmail, ...(selfPassword ? { newPassword: selfPassword } : {}) }),
      });
      const me = await apiFetch<{ user: typeof user }>('/api/auth/me');
      if (me.user) setSession(getAuthToken(), me.user);
      setSelfPassword('');
      showToast('Admin profile updated.', 'success');
      onRefresh();
    } catch (err) {
      handleTabError(err, 'Update failed.', showToast, onAuthExpired);
    }
  };

  const createAcc = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/accounts', { method: 'POST', body: JSON.stringify({ name: newName, email: newEmail, password: newPassword, role: newRole }) });
      setNewName(''); setNewEmail(''); setNewPassword('');
      showToast('Account created.', 'success');
      onRefresh();
    } catch (err) {
      handleTabError(err, 'Creation failed.', showToast, onAuthExpired);
    }
  };

  const exportAudit = async () => {
    try {
      const token = getAuthToken();
      const resp = await fetch(apiUrl('/api/admin/audit-export'), { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (resp.status === 401) {
        onAuthExpired?.('Authentication required. Please unlock the Super Admin Panel again.');
        return;
      }
      if (!resp.ok) {
        showToast('Failed to export audit report.', 'error');
        return;
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `appnova-audit-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      handleTabError(err, 'Audit export failed.', showToast, onAuthExpired);
    }
  };

  return (
    <div className="space-y-6 text-xs">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={updateSelf} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
          <h3 className="text-sm font-bold">Edit My Super Admin Account</h3>
          <input required value={selfName} onChange={(e) => setSelfName(e.target.value)} placeholder="Name" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <input required type="email" value={selfEmail} onChange={(e) => setSelfEmail(e.target.value)} placeholder="Email" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <input type="password" minLength={8} value={selfPassword} onChange={(e) => setSelfPassword(e.target.value)} placeholder="New password (leave blank to keep)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <button type="submit" className="px-4 py-2 rounded-lg bg-sky-600 text-white font-semibold">Save My Profile</button>
        </form>

        <form onSubmit={createAcc} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
          <h3 className="text-sm font-bold">Create Account (Admin / Developer / User)</h3>
          <input required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Full name" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <input required type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="Email address" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <input required type="password" minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Password (8+ chars)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <select value={newRole} onChange={(e) => setNewRole(e.target.value as typeof newRole)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
            <option value="admin">Admin / Co-Admin</option>
            <option value="developer">Developer</option>
            <option value="user">Standard User</option>
          </select>
          <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white font-semibold">Create Account</button>
        </form>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold">Error Monitoring & Audit Report Export</h3>
          <div className="flex gap-2">
            <button type="button" onClick={() => void exportAudit()} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold inline-flex items-center gap-1"><Download className="w-3.5 h-3.5" /> Export Audit JSON</button>
            <button type="button" onClick={async () => { try { await apiFetch('/api/admin/error-logs', { method: 'DELETE' }); setErrorLogs([]); showToast('Error logs cleared.', 'info'); } catch (err) { handleTabError(err, 'Failed to clear error logs.', showToast, onAuthExpired); } }} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700">Clear Error Logs</button>
          </div>
        </div>
        {errorLogs.length === 0 ? <p className="text-slate-500">Zero runtime error logs recorded.</p> : errorLogs.map((l) => (
          <div key={String(l.id)} className="py-1.5 border-b border-slate-100 dark:border-slate-800 font-mono text-[11px]">
            [{String(l.level)}] {String(l.source)}: {String(l.message)}
          </div>
        ))}
      </div>
    </div>
  );
}

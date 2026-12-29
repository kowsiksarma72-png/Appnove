import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from '../lib/api';
import { useApp } from '../context/AppContext';
import type { NewsArticle } from '../types/appnova';
import { formatDateShort } from '../utils/marketplace';
import { WorkspaceCloseButton } from './WorkspaceCloseButton';

type SectionKey =
  | 'about'
  | 'contact'
  | 'privacy'
  | 'terms'
  | 'copyright'
  | 'cookies'
  | 'docs'
  | 'guidelines'
  | 'faq'
  | 'news'
  | 'dmca'
  | 'feedback'
  | 'notfound';

export function InfoPages({ section }: { section: SectionKey }) {
  const { navigate, showToast, user } = useApp();
  const [articles, setArticles] = useState<Array<NewsArticle & { contentType?: string }>>([]);
  const [newsFilter, setNewsFilter] = useState('all');
  const [dbFaqs, setDbFaqs] = useState<Array<{ id: string; category: string; question: string; answer: string }>>([]);

  // Forms state
  const [subject, setSubject] = useState('');
  const [details, setDetails] = useState('');
  const [email, setEmail] = useState(user?.email || '');
  const [claimantName, setClaimantName] = useState(user?.name || '');
  const [packageName, setPackageName] = useState('');
  const [originalWorkUrl, setOriginalWorkUrl] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [delEmail, setDelEmail] = useState(user?.email || '');
  const [delReason, setDelReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (section === 'news') {
      apiFetch<{ articles: typeof articles }>('/api/content/news')
        .then((res) => setArticles(res.articles))
        .catch(() => setArticles([]));
    }
    if (section === 'faq') {
      apiFetch<{ faqs: typeof dbFaqs }>('/api/content/faqs')
        .then((res) => setDbFaqs(res.faqs))
        .catch(() => setDbFaqs([]));
    }
  }, [section]);

  const submitForm = async (reportType: 'feedback', e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/reports', {
        method: 'POST',
        body: JSON.stringify({ reportType, subject, details, contactEmail: email }),
      });
      setSubject('');
      setDetails('');
      showToast('Submitted successfully to the APPNOVA team.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Submission failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitDmca = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      let evidenceBase64 = '';
      let evidenceName = '';
      if (evidenceFile) {
        evidenceName = evidenceFile.name;
        evidenceBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('Could not read file.'));
          reader.readAsDataURL(evidenceFile);
        });
      }
      await apiFetch('/api/dmca', {
        method: 'POST',
        body: JSON.stringify({ claimantName, claimantEmail: email, packageName, originalWorkUrl, details, evidenceName, evidenceBase64 }),
      });
      setPackageName('');
      setOriginalWorkUrl('');
      setDetails('');
      setEvidenceFile(null);
      showToast('DMCA complaint submitted with isolated evidence storage.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'DMCA submission failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitDeletion = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/privacy/deletion-request', { method: 'POST', body: JSON.stringify({ email: delEmail, reason: delReason }) });
      setDelReason('');
      showToast('Data deletion request logged for admin review.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Request failed.', 'error');
    }
  };

  if (section === 'notfound') {
    return (
      <main className="max-w-2xl mx-auto px-4 py-24 text-center space-y-4">
        <p className="text-sm font-mono text-blue-500">404</p>
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Page not found</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">The page or package link you followed does not exist.</p>
        <button type="button" onClick={() => navigate({ page: 'home' })} className="px-5 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-500">
          Return to Homepage
        </button>
      </main>
    );
  }

  if (section === 'news') {
    const filtered = newsFilter === 'all' ? articles : articles.filter((a) => (a.contentType || 'news') === newsFilter);
    return (
      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-slate-900 dark:text-white">News, Updates, Blog & Announcements</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Security guides, app updates, game news, and marketplace announcements.</p>
          </div>
          <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close" />
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          {[['all', 'All'], ['news', 'Latest News'], ['app_update', 'App Updates'], ['game_news', 'Game News'], ['blog', 'Blog'], ['announcement', 'Announcements']].map(([id, label]) => (
            <button key={id} type="button" onClick={() => setNewsFilter(id)} className={`px-3 py-1.5 rounded-lg border ${newsFilter === id ? 'bg-blue-600 text-white border-blue-600' : 'border-slate-300 dark:border-slate-700'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
          {filtered.length === 0 ? (
            <p className="py-12 text-sm text-slate-500 text-center">No published articles yet.</p>
          ) : (
            filtered.map((a) => (
              <article key={a.id} className="py-7 space-y-2.5">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {a.category} · {a.author} · {formatDateShort(a.publishedAt)} · {a.readTimeMin} min read
                </p>
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">{a.title}</h2>
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">{a.summary}</p>
                <p className="text-sm text-slate-600 dark:text-slate-400 whitespace-pre-line leading-relaxed pt-1">{a.body}</p>
              </article>
            ))
          )}
        </div>
      </main>
    );
  }

  if (section === 'dmca') {
    return (
      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Copyright & DMCA Takedown Notice</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Submit copyright complaints with supporting evidence stored strictly inside non-public administrator storage.
            </p>
          </div>
          <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close" />
        </div>
        <form onSubmit={submitDmca} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-4 text-sm">
          <input required value={claimantName} onChange={(e) => setClaimantName(e.target.value)} placeholder="Claimant / Rights holder name" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Contact email" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <input value={packageName} onChange={(e) => setPackageName(e.target.value)} placeholder="Infringing package name (optional, e.g. com.example.app)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-xs" />
          <input type="url" value={originalWorkUrl} onChange={(e) => setOriginalWorkUrl(e.target.value)} placeholder="Original work URL (optional)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs" />
          <textarea required rows={4} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Describe the copyrighted work and infringement claim..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <div>
            <label className="text-xs text-slate-500 block mb-1">Evidence Upload (PDF, PNG, JPG, TXT · max 4 MB · admin-only)</label>
            <input type="file" accept=".pdf,.png,.jpg,.jpeg,.txt" onChange={(e) => setEvidenceFile(e.target.files?.[0] || null)} className="text-xs" />
          </div>
          <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold">
            {busy ? 'Submitting...' : 'Submit DMCA Complaint'}
          </button>
        </form>
      </main>
    );
  }

  if (section === 'feedback' || section === 'contact') {
    const title = section === 'contact' ? 'Contact APPNOVA' : 'Website Feedback';
    return (
      <main className="max-w-2xl mx-auto px-4 sm:px-6 py-12 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-slate-900 dark:text-white">{title}</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Send questions, bug reports, or marketplace suggestions directly to APPNOVA moderators.</p>
          </div>
          <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close" />
        </div>
        <form onSubmit={(e) => void submitForm('feedback', e)} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-4">
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Contact email" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
          <input required value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
          <textarea required rows={5} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Include full details..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
          <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold">
            {busy ? 'Submitting...' : 'Submit'}
          </button>
        </form>
      </main>
    );
  }

  const copyMap: Record<'about' | 'privacy' | 'terms' | 'copyright' | 'cookies' | 'docs' | 'guidelines' | 'faq', { title: string; items: Array<{ h: string; p: string }> }> = {
    about: {
      title: 'About APPNOVA',
      items: [
        { h: 'Transparent Android distribution', p: 'APPNOVA distributes APK and XAPK packages with real SHA-256 checksums, certificate continuity tracking, and honest extraction metadata.' },
        { h: 'Separated Role Portals', p: 'Standard Users, Developers, and Super Administrators authenticate inside dedicated isolated portals protected by server-side RBAC.' },
      ],
    },
    privacy: {
      title: 'Privacy Policy',
      items: [
        { h: 'Account data isolation', p: 'Favorites, download history, reviews, and support tickets are scoped strictly to your authenticated account.' },
        { h: 'Security & Storage', p: 'Passwords use salted scrypt hashes. Evidence uploads and quarantined APKs stay strictly in non-public server directories.' },
      ],
    },
    terms: {
      title: 'Terms & Conditions',
      items: [
        { h: 'Publisher responsibility', p: 'Developers must own distribution rights for every APK or XAPK uploaded and accept automated malware scanning and quarantine terms.' },
        { h: 'Moderation and takedowns', p: 'APPNOVA blocks malicious, duplicate, or signature-mismatched packages and honors verified DMCA claims.' },
      ],
    },
    copyright: {
      title: 'Copyright Policy',
      items: [
        { h: 'Respect for intellectual property', p: 'APPNOVA prohibits unauthorized redistribution of copyrighted Android applications, modified clones, or cracked APKs.' },
        { h: 'Counter-notices & appeals', p: 'Developers affected by a takedown may file a formal appeal with ownership proof reviewed by administrators.' },
      ],
    },
    cookies: {
      title: 'Cookie & Local Storage Policy',
      items: [
        { h: 'Essential preferences only', p: 'APPNOVA uses local browser storage solely for theme mode (dark/light) and selected interface language.' },
        { h: 'No third-party ad tracking cookies', p: 'Ad impressions and clicks are tracked directly on the server without selling personal browsing profiles.' },
      ],
    },
    docs: {
      title: 'Developer Documentation',
      items: [
        { h: 'Resumable Chunked Upload Flow', p: 'Use the Developer Console Portal to upload .APK or .XAPK archives in 512 KB chunks. The server verifies archive integrity, checks zip-bomb guards, computes SHA-256, and runs static analysis.' },
        { h: 'Immutable Version History', p: 'Every uploaded version code must be unique per app package. Signing certificate fingerprints are compared against prior versions.' },
      ],
    },
    guidelines: {
      title: 'Publishing Guidelines',
      items: [
        { h: 'Pre-approval checklist', p: 'Apps must have an active developer account, valid privacy policy URL, support email, accepted publishing terms, valid integrity hash, acceptable risk score, and zero open malware/DMCA reports.' },
        { h: 'No deceptive listings', p: 'Review any AI-drafted descriptions thoroughly before submitting. Misleading claims or malware findings cause automatic publishing block.' },
      ],
    },
    faq: {
      title: 'Help Center & FAQ',
      items: [
        { h: 'How do I verify an APK or XAPK checksum?', p: 'Open any app detail page and copy the SHA-256 digest. Browser downloads also compute and compare the digest client-side.' },
        { h: 'Why are some manifest fields marked Unavailable?', p: 'Fields inside binary AndroidManifest.xml require Android SDK Build Tools (aapt2 / apksigner). APPNOVA reports them honestly instead of fabricating values.' },
        { h: 'How do I access the Developer Console?', p: 'Open the Developer Console Portal link in the footer under Developers & Support to sign in or register a studio account using Gmail and password.' },
      ],
    },
  };

  const page = copyMap[section];
  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-6 py-12 space-y-8">
      <div className="flex items-start justify-between gap-4">
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white">{page.title}</h1>
        <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close" />
      </div>
      <div className="space-y-6 divide-y divide-slate-200 dark:divide-slate-800">
        {page.items.map((item) => (
          <section key={item.h} className="pt-6 first:pt-0 space-y-2">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">{item.h}</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{item.p}</p>
          </section>
        ))}
        {section === 'faq' && dbFaqs.map((f) => (
          <section key={f.id} className="pt-6 space-y-2">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white">[{f.category}] {f.question}</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{f.answer}</p>
          </section>
        ))}
      </div>

      {section === 'privacy' && (
        <form onSubmit={submitDeletion} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-3 text-sm">
          <h2 className="text-lg font-bold">Request Data Deletion</h2>
          <input type="email" required value={delEmail} onChange={(e) => setDelEmail(e.target.value)} placeholder="Account email" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <textarea rows={2} value={delReason} onChange={(e) => setDelReason(e.target.value)} placeholder="Reason (optional)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2" />
          <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold">Submit Deletion Request</button>
        </form>
      )}
    </main>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, ChevronRight, Mail, ShieldCheck, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useApp } from '../context/AppContext';
import type { AppSummary, HomeData } from '../types/appnova';
import { AppCard } from './AppCard';
import { APP_CATEGORIES, formatCompactNumber, formatDateShort } from '../utils/marketplace';

interface AiRecItem extends AppSummary {
  recommendationReason?: string;
}

export function MarketplaceHome() {
  const { navigate, t, showToast } = useApp();
  const [data, setData] = useState<HomeData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<'trending' | 'latest' | 'updated' | 'rated'>('trending');
  const [newsletterEmail, setNewsletterEmail] = useState('');
  const [submittingNews, setSubmittingNews] = useState(false);
  const [aiRecs, setAiRecs] = useState<{ usedAi: boolean; model: string; note: string; items: AiRecItem[] } | null>(null);

  useEffect(() => {
    let active = true;
    apiFetch<HomeData>('/api/marketplace/home')
      .then((res) => {
        if (active) {
          setData(res);
          if (res.stats.publishedApps + res.stats.publishedGames > 0) {
            apiFetch<{ usedAi: boolean; model: string; note: string; items: AiRecItem[] }>('/api/recommendations', {
              method: 'POST',
              body: JSON.stringify({ mode: 'personalized' }),
            })
              .then((r) => {
                if (active) setAiRecs(r);
              })
              .catch(() => undefined);
          }
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load catalog.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleNewsletter = async (e: FormEvent) => {
    e.preventDefault();
    if (!newsletterEmail.trim()) return;
    setSubmittingNews(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/newsletter', {
        method: 'POST',
        body: JSON.stringify({ email: newsletterEmail.trim() }),
      });
      setNewsletterEmail('');
      showToast(res.message, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Subscription failed.', 'error');
    } finally {
      setSubmittingNews(false);
    }
  };

  if (loading) {
    return (
      <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-10">
        <div className="h-[340px] rounded-2xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-36 rounded-xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
          ))}
        </div>
      </main>
    );
  }

  if (error || !data) {
    return (
      <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-20 text-center">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Catalog temporarily unavailable</h1>
        <p className="text-slate-500 dark:text-slate-400 mt-2">{error || 'Please try again shortly.'}</p>
      </main>
    );
  }

  const totalCatalog = data.stats.publishedApps + data.stats.publishedGames;
  const activeFeed =
    activeTab === 'trending'
      ? data.trending
      : activeTab === 'latest'
        ? data.latest
        : activeTab === 'updated'
          ? data.recentlyUpdated
          : data.mostRated;

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-14">
      {/* Hero Banner */}
      <section className="relative overflow-hidden rounded-2xl bg-[#0B1528] border border-slate-800 min-h-[340px] flex items-center">
        <img
          src="/src/assets/images/hero_marketplace_1798022711670.jpg"
          alt="APPNOVA architectural backdrop"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-70"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#070D1A]/95 via-[#091224]/80 to-[#091224]/30" />
        <div className="relative z-10 max-w-3xl px-7 sm:px-12 py-12">
          <h1
            className="text-3xl sm:text-[44px] font-extrabold text-white tracking-tight leading-[1.12]"
            style={{ textWrap: 'balance' }}
          >
            {t('heroTitle')}
          </h1>
          <p className="text-slate-300 text-sm sm:text-base mt-4 leading-relaxed max-w-xl">
            {t('heroSubtitle')}
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => navigate({ page: 'discover' })}
              className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              {t('exploreCatalog')}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Real Database Stats Strip */}
      <section aria-label="Marketplace statistics" className="grid grid-cols-2 lg:grid-cols-4 gap-6 py-6 border-y border-slate-200 dark:border-slate-800">
        <div>
          <p className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{data.stats.publishedApps}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Published Android apps</p>
        </div>
        <div>
          <p className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{data.stats.publishedGames}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Published mobile games</p>
        </div>
        <div>
          <p className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{formatCompactNumber(data.stats.totalDownloads)}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Verified downloads</p>
        </div>
        <div>
          <p className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">{data.stats.verifiedDevelopers}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Verified developers</p>
        </div>
      </section>

      {/* Clean Honest Empty State when zero fake apps exist */}
      {totalCatalog === 0 ? (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-8 sm:p-12 text-center space-y-5">
          <div className="w-12 h-12 mx-auto rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div className="max-w-xl mx-auto">
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Clean marketplace ready for real releases</h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
              APPNOVA has zero pre-seeded fake apps and zero fake accounts. Every app, developer profile, download metric, and security scan is created live in the database.
            </p>
          </div>
        </section>
      ) : (
        <>
          {/* AI Recommendations (grounded strictly in real catalog) */}
          {aiRecs && aiRecs.items.length > 0 && (
            <section>
              <div className="flex items-end justify-between gap-4 mb-5">
                <div>
                  <h2 className="text-2xl font-bold text-slate-900 dark:text-white inline-flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-blue-500" />
                    Recommended for you
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{aiRecs.note}</p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {aiRecs.items.map((item) => (
                  <div key={item.id} className="space-y-1.5">
                    <AppCard app={item} />
                    {item.recommendationReason && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1">{item.recommendationReason}</p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Featured Apps */}
          {data.featured.length > 0 && (
            <section>
              <div className="flex items-end justify-between gap-4 mb-6">
                <div>
                  <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Featured & Editor's Choice</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Curated releases with transparent manifests and SHA-256 verification.</p>
                </div>
                <button type="button" onClick={() => navigate({ page: 'discover' })} className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                  View all <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {data.featured.slice(0, 6).map((app) => (
                  <AppCard key={app.id} app={app} />
                ))}
              </div>
            </section>
          )}

          {/* Games Spotlight */}
          {data.popularGames.length > 0 && (
            <section>
              <div className="flex items-end justify-between gap-4 mb-6">
                <div>
                  <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Popular & Trending Games</h2>
                  <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Verified Android gaming releases.</p>
                </div>
                <button type="button" onClick={() => navigate({ page: 'discover', type: 'game' })} className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                  All games <ChevronRight className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {data.popularGames.map((game) => (
                  <AppCard key={game.id} app={game} />
                ))}
              </div>
            </section>
          )}

          {/* Explore Releases Tabs */}
          <section>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Explore Releases</h2>
              <div role="tablist" aria-label="Release lists" className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
                {([
                  ['trending', 'Trending'],
                  ['latest', 'Latest'],
                  ['updated', 'Recently Updated'],
                  ['rated', 'Most Rated'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    role="tab"
                    aria-selected={activeTab === key}
                    type="button"
                    onClick={() => setActiveTab(key)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      activeTab === key
                        ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {activeFeed.map((app) => (
                <AppCard key={app.id} app={app} />
              ))}
            </div>
          </section>
        </>
      )}

      {/* Categories Directory */}
      <section>
        <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-5">Browse Categories</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
          {APP_CATEGORIES.map((cat) => {
            const count = data.categories.find((c) => c.name === cat)?.count || 0;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => navigate({ page: 'discover', category: cat })}
                className="text-left px-4 py-3.5 rounded-xl bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 hover:border-blue-500 transition-colors"
              >
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{cat}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">{count} {count === 1 ? 'package' : 'packages'}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* News & Developers when populated */}
      {(data.news.length > 0 || data.popularDevelopers.length > 0) && (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {data.news.length > 0 && (
            <div className="lg:col-span-2">
              <div className="flex items-end justify-between mb-5">
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white">Latest News & Guides</h2>
                <button type="button" onClick={() => navigate({ page: 'info', section: 'news' })} className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0">
                  Read all
                </button>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-b border-slate-200 dark:border-slate-800">
                {data.news.slice(0, 3).map((article) => (
                  <article key={article.id} className="py-5">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {article.category} · {formatDateShort(article.publishedAt)} · {article.readTimeMin} min read
                    </p>
                    <button type="button" onClick={() => navigate({ page: 'info', section: 'news' })} className="block text-left text-base font-semibold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 mt-1 transition-colors">
                      {article.title}
                    </button>
                    <p className="text-sm text-slate-600 dark:text-slate-400 mt-1.5 leading-relaxed">{article.summary}</p>
                  </article>
                ))}
              </div>
            </div>
          )}
          {data.popularDevelopers.length > 0 && (
            <div>
              <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-5">Active Developers</h2>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-b border-slate-200 dark:border-slate-800">
                {data.popularDevelopers.map((dev) => (
                  <button key={dev.name} type="button" onClick={() => navigate({ page: 'discover', query: dev.name })} className="w-full py-4 flex items-center justify-between text-left hover:text-blue-600 dark:hover:text-blue-400 transition-colors">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{dev.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {dev.appCount} {dev.appCount === 1 ? 'package' : 'packages'} · {dev.avgRating.toFixed(1)} avg rating
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Newsletter */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 px-6 sm:px-10 py-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">Release updates, straight to your inbox</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Security advisories, new APK/XAPK releases, and developer platform notes.</p>
        </div>
        <form onSubmit={handleNewsletter} className="flex flex-col sm:flex-row gap-2 w-full md:w-auto">
          <div className="flex items-center gap-2 border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 rounded-lg px-3 py-2 flex-1 sm:w-72">
            <Mail className="w-4 h-4 text-slate-400 shrink-0" />
            <label htmlFor="newsletter-email" className="sr-only">Email address</label>
            <input
              id="newsletter-email"
              type="email"
              required
              value={newsletterEmail}
              onChange={(e) => setNewsletterEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full bg-transparent text-sm text-slate-900 dark:text-white focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={submittingNews}
            className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors"
          >
            {submittingNews ? 'Subscribing...' : 'Subscribe'}
          </button>
        </form>
      </section>
    </main>
  );
}

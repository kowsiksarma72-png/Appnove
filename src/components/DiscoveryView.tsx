import { useState, useEffect } from 'react';
import { Search, SlidersHorizontal } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useApp } from '../context/AppContext';
import type { AppSummary } from '../types/appnova';
import { APP_CATEGORIES } from '../utils/marketplace';
import { AppCard } from './AppCard';
import { WorkspaceCloseButton } from './WorkspaceCloseButton';

export function DiscoveryView({
  initialType,
  initialCategory,
  initialQuery,
}: {
  initialType?: 'app' | 'game';
  initialCategory?: string;
  initialQuery?: string;
}) {
  const { navigate } = useApp();
  const [query, setQuery] = useState(initialQuery || '');
  const [type, setType] = useState<string>(initialType || '');
  const [category, setCategory] = useState<string>(initialCategory || 'All');
  const [format, setFormat] = useState<string>('');
  const [minRating, setMinRating] = useState<string>('0');
  const [sort, setSort] = useState<string>('trending');
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [popularKeywords, setPopularKeywords] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setType(initialType || '');
  }, [initialType]);

  useEffect(() => {
    if (initialCategory) setCategory(initialCategory);
  }, [initialCategory]);

  useEffect(() => {
    if (initialQuery !== undefined) setQuery(initialQuery);
  }, [initialQuery]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (type) params.set('type', type);
    if (category && category !== 'All') params.set('category', category);
    if (format) params.set('format', format);
    if (Number(minRating) > 0) params.set('minRating', minRating);
    if (sort) params.set('sort', sort);

    apiFetch<{ apps: AppSummary[]; popularKeywords: string[] }>(`/api/apps?${params.toString()}`)
      .then((res) => {
        if (active) {
          setApps(res.apps);
          setPopularKeywords(res.popularKeywords);
          setError('');
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Search failed.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [query, type, category, format, minRating, sort]);

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <nav aria-label="Breadcrumb" className="text-xs text-slate-500 dark:text-slate-400 mb-2">
            <button type="button" onClick={() => navigate({ page: 'home' })} className="hover:text-blue-500">Home</button>
            <span aria-hidden="true"> / </span>
            <span>{type === 'game' ? 'Games' : type === 'app' ? 'Apps' : 'Discover'}</span>
          </nav>
          <div className="flex items-start justify-between gap-4">
            <h1 className="text-3xl font-bold text-slate-900 dark:text-white">
              {type === 'game' ? 'Game Discovery' : 'App Discovery & Search'}
            </h1>
            <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close" />
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Filter published packages by name, developer, package ID, category, format, and rating.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start">
          {[
            ['', 'All'],
            ['app', 'Apps'],
            ['game', 'Games'],
          ].map(([val, label]) => (
            <button
              key={label}
              type="button"
              onClick={() => setType(val)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                type === val
                  ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 space-y-4">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="flex items-center gap-2 border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 rounded-lg px-3 py-2 flex-1">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <label htmlFor="discovery-search" className="sr-only">Search catalog</label>
            <input
              id="discovery-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search app name, developer, package ID, version, or tag..."
              className="w-full bg-transparent text-sm text-slate-900 dark:text-white focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-slate-400 hidden sm:block" aria-hidden="true" />
            <label htmlFor="filter-category" className="sr-only">Category</label>
            <select
              id="filter-category"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="All">All Categories</option>
              {APP_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>

            <label htmlFor="filter-format" className="sr-only">Format</label>
            <select
              id="filter-format"
              value={format}
              onChange={(e) => setFormat(e.target.value)}
              className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="">APK & XAPK</option>
              <option value="APK">APK only</option>
              <option value="XAPK">XAPK only</option>
            </select>

            <label htmlFor="filter-rating" className="sr-only">Minimum rating</label>
            <select
              id="filter-rating"
              value={minRating}
              onChange={(e) => setMinRating(e.target.value)}
              className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="0">Any rating</option>
              <option value="4">4.0+ stars</option>
              <option value="4.5">4.5+ stars</option>
              <option value="4.8">4.8+ stars</option>
            </select>

            <label htmlFor="filter-sort" className="sr-only">Sort order</label>
            <select
              id="filter-sort"
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="trending">Trending</option>
              <option value="downloads">Most Downloaded</option>
              <option value="rating">Highest Rated</option>
              <option value="latest">Recently Updated</option>
              <option value="name">Name (A-Z)</option>
            </select>
          </div>
        </div>

        {popularKeywords.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500 dark:text-slate-400">Popular:</span>
            {popularKeywords.map((kw) => (
              <button
                key={kw}
                type="button"
                onClick={() => setQuery(kw)}
                className="text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 underline decoration-slate-300 dark:decoration-slate-700 underline-offset-2"
              >
                {kw}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-40 rounded-xl bg-slate-200/70 dark:bg-slate-800/50 animate-pulse" />
          ))}
        </div>
      ) : apps.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-12 text-center">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white">No matching packages found</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Try clearing filters or searching another keyword.</p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setCategory('All');
              setFormat('');
              setMinRating('0');
              setType('');
            }}
            className="mt-4 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-500"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Showing {apps.length} published {apps.length === 1 ? 'package' : 'packages'}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {apps.map((app) => (
              <AppCard key={app.id} app={app} />
            ))}
          </div>
        </>
      )}
    </main>
  );
}

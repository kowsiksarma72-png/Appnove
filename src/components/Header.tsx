import { useState, useEffect, useRef } from 'react';
import { Search, Menu, X, Sun, Moon, User, LogOut, LayoutDashboard, ShieldAlert, Cpu } from 'lucide-react';
import { useApp, isAuthorizedSuperAdmin, type LanguageCode } from '../context/AppContext';
import { apiFetch } from '../lib/api';

interface Suggestion {
  id: string;
  slug: string;
  name: string;
  category: string;
  developerName: string;
  appType: string;
  packageName: string;
}

export function Header() {
  const {
    route,
    navigate,
    user,
    logout,
    theme,
    toggleTheme,
    language,
    setLanguage,
    languages,
    t,
    openAuthModal,
  } = useApp();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [trendingKeywords, setTrendingKeywords] = useState<string[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!searchOpen) return;
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<{ suggestions: Suggestion[]; trendingKeywords: string[] }>(
          `/api/search/autocomplete?q=${encodeURIComponent(query)}`,
        );
        setSuggestions(res.suggestions);
        setTrendingKeywords(res.trendingKeywords);
      } catch {
        setSuggestions([]);
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [query, searchOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 40);
      } else if (e.key === 'Escape') {
        setSearchOpen(false);
        setAccountOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const submitSearch = (text: string) => {
    setSearchOpen(false);
    setMobileOpen(false);
    navigate({ page: 'discover', query: text.trim() });
  };

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800/90 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text brand wordmark */}
          <button
            type="button"
            onClick={() => navigate({ page: 'home' })}
            className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-500 rounded"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            APPNOVA
          </button>

          {/* Zone 2: Concise single-line nav links */}
          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => navigate({ page: 'discover', type: 'app' })}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                route.page === 'discover' && route.type !== 'game'
                  ? 'border-blue-600 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t('discover')}
            </button>
            <button
              type="button"
              onClick={() => navigate({ page: 'discover', type: 'game' })}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                route.page === 'discover' && route.type === 'game'
                  ? 'border-blue-600 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t('games')}
            </button>
            <button
              type="button"
              onClick={() => navigate({ page: 'info', section: 'news' })}
              className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                route.page === 'info' && route.section === 'news'
                  ? 'border-blue-600 text-slate-900 dark:text-white'
                  : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t('news')}
            </button>
            <button
              type="button"
              onClick={() => {
                setSearchOpen(true);
                window.setTimeout(() => searchInputRef.current?.focus(), 40);
              }}
              className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white py-1 transition-colors"
              aria-label="Open search"
            >
              <Search className="w-4 h-4" />
              <span>Search</span>
            </button>
          </nav>

          {/* Zone 3: Single primary action or account menu */}
          <div className="flex items-center gap-2 shrink-0 relative">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              className="hidden sm:inline-flex p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <label className="sr-only" htmlFor="header-lang">Language</label>
            <select
              id="header-lang"
              value={language}
              onChange={(e) => setLanguage(e.target.value as LanguageCode)}
              className="hidden lg:block bg-transparent text-xs font-medium text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-md px-2 py-1.5 focus-visible:outline-2 focus-visible:outline-blue-500"
            >
              {languages.map((lang) => (
                <option key={lang.code} value={lang.code} className="text-slate-900">
                  {lang.code.toUpperCase()} · {lang.nativeName}
                </option>
              ))}
            </select>

            {user ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setAccountOpen((prev) => !prev)}
                  aria-expanded={accountOpen}
                  className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
                >
                  <User className="w-3.5 h-3.5" />
                  <span className="max-w-[110px] truncate">{user.name}</span>
                </button>
                {accountOpen && (
                  <div className="absolute right-0 mt-2 w-60 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl py-2 z-50">
                    <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{user.name}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{user.email} · {user.role}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setAccountOpen(false); navigate({ page: 'user' }); }}
                      className="w-full text-left px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                    >
                      <LayoutDashboard className="w-4 h-4 text-slate-400" />
                      User Dashboard
                    </button>
                    {isAuthorizedSuperAdmin(user) && (
                      <>
                        <button
                          type="button"
                          onClick={() => { setAccountOpen(false); navigate({ page: 'admin' }); }}
                          className="w-full text-left px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                        >
                          <ShieldAlert className="w-4 h-4 text-sky-500" />
                          Super Admin Panel
                        </button>
                        <button
                          type="button"
                          onClick={() => { setAccountOpen(false); navigate({ page: 'automation' }); }}
                          className="w-full text-left px-3.5 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                        >
                          <Cpu className="w-4 h-4 text-slate-400" />
                          Automation Center
                        </button>
                      </>
                    )}
                    <div className="border-t border-slate-100 dark:border-slate-800 mt-1 pt-1">
                      <button
                        type="button"
                        onClick={() => { setAccountOpen(false); void logout(); }}
                        className="w-full text-left px-3.5 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 flex items-center gap-2.5"
                      >
                        <LogOut className="w-4 h-4" />
                        Sign out
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('login')}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-500"
              >
                {t('signIn')}
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              aria-label="Toggle mobile navigation"
              aria-expanded={mobileOpen}
              className="md:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileOpen && (
          <div className="md:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] px-4 py-4 space-y-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitSearch(query);
              }}
              className="flex items-center gap-2 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2"
            >
              <Search className="w-4 h-4 text-slate-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('searchPlaceholder')}
                className="w-full bg-transparent text-sm focus:outline-none"
              />
            </form>
            <div className="grid grid-cols-2 gap-2 text-sm font-medium">
              <button type="button" onClick={() => { setMobileOpen(false); navigate({ page: 'discover', type: 'app' }); }} className="text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                {t('discover')}
              </button>
              <button type="button" onClick={() => { setMobileOpen(false); navigate({ page: 'discover', type: 'game' }); }} className="text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                {t('games')}
              </button>
              <button type="button" onClick={() => { setMobileOpen(false); navigate({ page: 'info', section: 'news' }); }} className="text-left px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                {t('news')}
              </button>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
              <button type="button" onClick={toggleTheme} className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                {theme === 'dark' ? 'Light theme' : 'Dark theme'}
              </button>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as LanguageCode)}
                className="bg-transparent text-xs border border-slate-300 dark:border-slate-700 rounded px-2 py-1"
              >
                {languages.map((lang) => (
                  <option key={lang.code} value={lang.code} className="text-slate-900">
                    {lang.nativeName}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </header>

      {/* Live Search & Autocomplete Overlay */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-start justify-center pt-20 px-4"
          onClick={() => setSearchOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Search APPNOVA catalog"
        >
          <div
            className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitSearch(query);
              }}
              className="flex items-center gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800"
            >
              <Search className="w-5 h-5 text-blue-500 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('searchPlaceholder')}
                className="w-full bg-transparent text-base text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-white px-2 py-1"
              >
                Esc
              </button>
            </form>

            <div className="p-4 max-h-[60vh] overflow-y-auto space-y-4">
              {suggestions.length > 0 && (
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2 px-1">Matching packages</p>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {suggestions.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          navigate({ page: 'app', slug: s.slug });
                        }}
                        className="w-full flex items-center justify-between gap-3 px-2 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/70 rounded-lg text-left transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{s.name}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate font-mono">
                            {s.packageName} · {s.developerName}
                          </p>
                        </div>
                        <span className="text-xs text-slate-500 dark:text-slate-400 shrink-0">{s.category}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2 px-1">Trending searches</p>
                <div className="flex flex-wrap gap-2">
                  {trendingKeywords.map((kw) => (
                    <button
                      key={kw}
                      type="button"
                      onClick={() => submitSearch(kw)}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-blue-600 hover:text-white transition-colors"
                    >
                      {kw}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

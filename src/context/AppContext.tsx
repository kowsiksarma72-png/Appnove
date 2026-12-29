import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import { apiFetch, setAuthToken } from '../lib/api';
import { subscribeFirebaseAuth, signOutFirebase } from '../lib/firebase';
import type { AppSummary, AppViewRoute, PublicUser } from '../types/appnova';

export type LanguageCode = string;

export function isAuthorizedSuperAdmin(user: PublicUser | null | undefined): boolean {
  return Boolean(user && user.role === 'admin');
}

export interface LanguageOption {
  code: string;
  name: string;
  nativeName: string;
  enabled: boolean;
  isDefault: boolean;
}

const DEFAULT_LANGUAGES: LanguageOption[] = [
  { code: 'en', name: 'English', nativeName: 'English', enabled: true, isDefault: true },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', enabled: true, isDefault: false },
  { code: 'as', name: 'Assamese', nativeName: 'অসমীয়া', enabled: true, isDefault: false },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', enabled: true, isDefault: false },
  { code: 'es', name: 'Spanish', nativeName: 'Español', enabled: true, isDefault: false },
];

const BUILTIN_TRANSLATIONS: Record<string, Record<string, string>> = {
  en: {
    discover: 'Discover',
    games: 'Games',
    news: 'News',
    developers: 'Developers',
    signIn: 'Sign In',
    searchPlaceholder: 'Search apps, games, packages...',
    heroTitle: 'Verified Android packages, built for clarity.',
    heroSubtitle: 'Discover APK and XAPK releases with transparent permissions, SHA-256 checksums, version history, and developer publishing workflows.',
    exploreCatalog: 'Explore Catalog',
    openConsole: 'Developer Console',
  },
  hi: {
    discover: 'खोजें',
    games: 'गेम्स',
    news: 'समाचार',
    developers: 'डेवलपर्स',
    signIn: 'साइन इन',
    searchPlaceholder: 'ऐप्स, गेम्स, पैकेज खोजें...',
    heroTitle: 'स्पष्टता के साथ सत्यापित Android पैकेज।',
    heroSubtitle: 'पारदर्शी अनुमतियों, SHA-256 चेकसम और वर्ज़न इतिहास के साथ APK और XAPK डाउनलोड करें।',
    exploreCatalog: 'कैटलॉग देखें',
    openConsole: 'डेवलपर कंसोल',
  },
  as: {
    discover: 'আৱিষ্কাৰ',
    games: 'গেমছ',
    news: 'বাতৰি',
    developers: 'ডেভেলপাৰ',
    signIn: 'ছাইন ইন',
    searchPlaceholder: 'এপ, গেম, পেকেজ বিচাৰক...',
    heroTitle: 'স্বচ্ছতাৰে সত্যাপিত Android পেকেজসমূহ।',
    heroSubtitle: 'স্পষ্ট অনুমতি, SHA-256 চেকছাম আৰু সংস্কৰণ ইতিহাসৰ সৈতে APK আৰু XAPK ডাউনলোড কৰক।',
    exploreCatalog: 'কেটালগ চাওক',
    openConsole: 'ডেভেলপাৰ কনছোল',
  },
  bn: {
    discover: 'আবিষ্কার করুন',
    games: 'গেমস',
    news: 'সংবাদ',
    developers: 'ডেভেলপার',
    signIn: 'সাইন ইন',
    searchPlaceholder: 'অ্যাপ, গেম, প্যাকেজ খুঁজুন...',
    heroTitle: 'স্বচ্ছতার সাথে যাচাইকৃত Android প্যাকেজ।',
    heroSubtitle: 'স্বচ্ছ অনুমতি, SHA-256 চেকসাম এবং সংস্করণ ইতিহাসসহ APK ও XAPK ডাউনলোড করুন।',
    exploreCatalog: 'ক্যাটালগ দেখুন',
    openConsole: 'ডেভেলপার কনসোল',
  },
  es: {
    discover: 'Explorar',
    games: 'Juegos',
    news: 'Noticias',
    developers: 'Desarrolladores',
    signIn: 'Entrar',
    searchPlaceholder: 'Buscar apps, juegos, paquetes...',
    heroTitle: 'Paquetes Android verificados, hechos con claridad.',
    heroSubtitle: 'Descubre lanzamientos APK y XAPK con permisos transparentes, sumas SHA-256 e historial de versiones.',
    exploreCatalog: 'Explorar catálogo',
    openConsole: 'Consola Dev',
  },
};

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
}

interface PublicConfig {
  siteName: string;
  defaultTheme: 'dark' | 'light';
  allowThemeOverride: boolean;
  defaultLanguage: string;
  defaultCurrency: string;
  timeZone: string;
  adsEnabled: boolean;
  seoSiteTitle: string;
  seoSiteDescription: string;
  languages: LanguageOption[];
}

interface AppContextValue {
  route: AppViewRoute;
  navigate: (next: AppViewRoute) => void;
  user: PublicUser | null;
  firebaseAuthReady: boolean;
  firebaseUserUid: string | null;
  setSession: (token: string | null, user: PublicUser | null) => void;
  logout: () => Promise<void>;
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  allowThemeOverride: boolean;
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  languages: LanguageOption[];
  refreshPublicConfig: () => Promise<void>;
  publicConfig: PublicConfig | null;
  t: (key: string) => string;
  authModalOpen: boolean;
  authModalMode: 'login' | 'register' | 'forgot';
  openAuthModal: (mode?: 'login' | 'register' | 'forgot') => void;
  closeAuthModal: () => void;
  compareList: AppSummary[];
  toggleCompare: (app: AppSummary) => void;
  clearCompare: () => void;
  toast: ToastMessage | null;
  showToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function parseHashToRoute(): AppViewRoute {
  const raw = window.location.hash.replace(/^#/, '');
  if (!raw || raw === '/') return { page: 'home' };
  const parts = raw.replace(/^\//, '').split('/').filter(Boolean);
  if (parts[0] === 'discover') return { page: 'discover' };
  if (parts[0] === 'games') return { page: 'discover', type: 'game' };
  if (parts[0] === 'app' && parts[1]) return { page: 'app', slug: decodeURIComponent(parts[1]) };
  if (parts[0] === 'user') return { page: 'user' };
  if (parts[0] === 'developer') return { page: 'developer' };
  if (parts[0] === 'admin' || parts[0] === 'admin-portal') return { page: 'admin' };
  if (parts[0] === 'automation') return { page: 'automation' };
  if (
    parts[0] === 'about' ||
    parts[0] === 'contact' ||
    parts[0] === 'privacy' ||
    parts[0] === 'terms' ||
    parts[0] === 'copyright' ||
    parts[0] === 'cookies' ||
    parts[0] === 'docs' ||
    parts[0] === 'guidelines' ||
    parts[0] === 'faq' ||
    parts[0] === 'news' ||
    parts[0] === 'dmca' ||
    parts[0] === 'feedback'
  ) {
    return { page: 'info', section: parts[0] };
  }
  return { page: 'notfound' };
}

function routeToHash(r: AppViewRoute): string {
  switch (r.page) {
    case 'home':
      return '#/';
    case 'discover':
      return r.type === 'game' ? '#/games' : '#/discover';
    case 'app':
      return `#/app/${encodeURIComponent(r.slug)}`;
    case 'user':
      return '#/user';
    case 'developer':
      return '#/developer';
    case 'admin':
      return '#/admin';
    case 'automation':
      return '#/automation';
    case 'info':
      return `#/${r.section}`;
    default:
      return '#/404';
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<AppViewRoute>(() => parseHashToRoute());
  const [user, setUser] = useState<PublicUser | null>(null);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [firebaseUserUid, setFirebaseUserUid] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('appnova_theme') : null;
    return saved === 'light' ? 'light' : 'dark';
  });
  const [allowThemeOverride, setAllowThemeOverride] = useState(true);
  const [publicConfig, setPublicConfig] = useState<PublicConfig | null>(null);
  const [languages, setLanguages] = useState<LanguageOption[]>(DEFAULT_LANGUAGES);
  const [language, setLanguageState] = useState<LanguageCode>(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('appnova_lang') : null;
    return saved || 'en';
  });
  const [customTranslations, setCustomTranslations] = useState<Record<string, string>>({});
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [compareList, setCompareList] = useState<AppSummary[]>([]);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const refreshPublicConfig = useCallback(async () => {
    try {
      const cfg = await apiFetch<PublicConfig>('/api/i18n/public-config');
      setPublicConfig(cfg);
      if (cfg.languages && cfg.languages.length > 0) {
        setLanguages(cfg.languages);
      }
      setAllowThemeOverride(cfg.allowThemeOverride !== false);
      const savedTheme = window.localStorage.getItem('appnova_theme');
      if (!savedTheme || cfg.allowThemeOverride === false) {
        setTheme(cfg.defaultTheme === 'light' ? 'light' : 'dark');
      }
      if (cfg.seoSiteTitle) document.title = cfg.seoSiteTitle;
    } catch {
      // Keep safe built-in defaults
    }
  }, []);

  useEffect(() => {
    void refreshPublicConfig();
  }, [refreshPublicConfig]);

  useEffect(() => {
    apiFetch<{ translations: Record<string, string> }>(`/api/i18n/translations/${encodeURIComponent(language)}`)
      .then((res) => setCustomTranslations(res.translations || {}))
      .catch(() => setCustomTranslations({}));
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((lang: LanguageCode) => {
    setLanguageState(lang);
    window.localStorage.setItem('appnova_lang', lang);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
    window.localStorage.setItem('appnova_theme', theme);
  }, [theme]);

  useEffect(() => {
    const unsub = subscribeFirebaseAuth((fbUser) => {
      setFirebaseUserUid(fbUser && fbUser.emailVerified ? fbUser.uid : null);
      setFirebaseAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    const onHashChange = () => setRoute(parseHashToRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((next: AppViewRoute) => {
    setRoute(next);
    window.location.hash = routeToHash(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const setSession = useCallback((token: string | null, nextUser: PublicUser | null) => {
    setAuthToken(token);
    setUser(nextUser);
  }, []);

  const showToast = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now();
    setToast({ id, text, tone });
    window.setTimeout(() => {
      setToast((prev) => (prev && prev.id === id ? null : prev));
    }, 3600);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    }
    try {
      await signOutFirebase();
    } catch {
      // Ignore Firebase sign-out cleanup errors
    }
    setAuthToken(null);
    setUser(null);
    try {
      window.sessionStorage.removeItem('appnova_admin_unlocked');
    } catch {
      // ignore storage errors
    }
    showToast('Signed out of APPNOVA.', 'info');
    if (route.page === 'user' || route.page === 'developer' || route.page === 'admin' || route.page === 'automation') {
      navigate({ page: 'home' });
    }
  }, [navigate, route.page, showToast]);

  const toggleTheme = useCallback(() => {
    if (!allowThemeOverride) {
      showToast('Theme is managed globally by the administrator.', 'info');
      return;
    }
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, [allowThemeOverride, showToast]);

  const openAuthModal = useCallback((mode: 'login' | 'register' | 'forgot' = 'login') => {
    setAuthModalMode(mode);
    setAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => setAuthModalOpen(false), []);

  const toggleCompare = useCallback(
    (app: AppSummary) => {
      setCompareList((prev) => {
        if (prev.some((x) => x.id === app.id)) {
          return prev.filter((x) => x.id !== app.id);
        }
        if (prev.length >= 3) {
          showToast('Compare up to 3 apps at a time.', 'info');
          return prev;
        }
        return [...prev, app];
      });
    },
    [showToast],
  );

  const clearCompare = useCallback(() => setCompareList([]), []);

  const t = useCallback(
    (key: string) =>
      customTranslations[key] ||
      BUILTIN_TRANSLATIONS[language]?.[key] ||
      BUILTIN_TRANSLATIONS.en[key] ||
      key,
    [customTranslations, language],
  );

  return (
    <AppContext.Provider
      value={{
        route,
        navigate,
        user,
        firebaseAuthReady,
        firebaseUserUid,
        setSession,
        logout,
        theme,
        toggleTheme,
        allowThemeOverride,
        language,
        setLanguage,
        languages,
        refreshPublicConfig,
        publicConfig,
        t,
        authModalOpen,
        authModalMode,
        openAuthModal,
        closeAuthModal,
        compareList,
        toggleCompare,
        clearCompare,
        toast,
        showToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

import { Lock } from 'lucide-react';
import { useApp, isAuthorizedSuperAdmin } from '../context/AppContext';

export function Footer() {
  const { navigate, user } = useApp();

  return (
    <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#080D1A] mt-20">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-12">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8 text-sm">
          <div className="col-span-2 md:col-span-1">
            <p className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white" style={{ fontFamily: 'var(--font-display)' }}>
              APPNOVA
            </p>
            <p className="text-slate-500 dark:text-slate-400 mt-2 text-xs leading-relaxed max-w-xs">
              Android APK and XAPK marketplace with SHA-256 package verification, version history, and developer publishing workflows.
            </p>
          </div>

          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100 mb-3 text-xs">Marketplace</p>
            <ul className="space-y-2 text-slate-600 dark:text-slate-400 text-xs">
              <li><button type="button" onClick={() => navigate({ page: 'discover', type: 'app' })} className="hover:text-blue-600 dark:hover:text-blue-400">Browse Apps</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'discover', type: 'game' })} className="hover:text-blue-600 dark:hover:text-blue-400">Browse Games</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'news' })} className="hover:text-blue-600 dark:hover:text-blue-400">News & Guides</button></li>
              <li><a href="/sitemap.xml" className="hover:text-blue-600 dark:hover:text-blue-400">XML Sitemap</a></li>
            </ul>
          </div>

          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100 mb-3 text-xs">Developers & Support</p>
            <ul className="space-y-2 text-slate-600 dark:text-slate-400 text-xs">
              <li><button type="button" onClick={() => navigate({ page: 'developer' })} className="hover:text-blue-600 dark:hover:text-blue-400">Developer Console Portal</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'docs' })} className="hover:text-blue-600 dark:hover:text-blue-400">Developer Documentation</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'guidelines' })} className="hover:text-blue-600 dark:hover:text-blue-400">Publishing Guidelines</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'faq' })} className="hover:text-blue-600 dark:hover:text-blue-400">Help Center & FAQ</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'feedback' })} className="hover:text-blue-600 dark:hover:text-blue-400">Submit Feedback</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'contact' })} className="hover:text-blue-600 dark:hover:text-blue-400">Contact Us</button></li>
              {(!user || isAuthorizedSuperAdmin(user)) && (
                <li className="pt-1.5 mt-1.5 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => navigate({ page: 'admin' })}
                    className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 hover:text-sky-500 font-medium transition-colors"
                    title="Super Admin Panel"
                  >
                    <Lock className="w-3 h-3" />
                    <span>Super Admin Panel</span>
                  </button>
                </li>
              )}
            </ul>
          </div>

          <div>
            <p className="font-semibold text-slate-900 dark:text-slate-100 mb-3 text-xs">Legal & Privacy</p>
            <ul className="space-y-2 text-slate-600 dark:text-slate-400 text-xs">
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'about' })} className="hover:text-blue-600 dark:hover:text-blue-400">About Us</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'privacy' })} className="hover:text-blue-600 dark:hover:text-blue-400">Privacy Policy</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'terms' })} className="hover:text-blue-600 dark:hover:text-blue-400">Terms & Conditions</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'copyright' })} className="hover:text-blue-600 dark:hover:text-blue-400">Copyright Policy</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'dmca' })} className="hover:text-blue-600 dark:hover:text-blue-400">DMCA & Takedowns</button></li>
              <li><button type="button" onClick={() => navigate({ page: 'info', section: 'cookies' })} className="hover:text-blue-600 dark:hover:text-blue-400">Cookie Policy</button></li>
            </ul>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-slate-200 dark:border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <p>© {new Date().getFullYear()} APPNOVA. All rights reserved.</p>
          <div className="flex items-center gap-4">
            <span>Always verify package SHA-256 digests before installing.</span>
          </div>
        </div>
      </div>
    </footer>
  );
}

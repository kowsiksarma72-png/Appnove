import { AppProvider, useApp } from './context/AppContext';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { MarketplaceHome } from './components/MarketplaceHome';
import { DiscoveryView } from './components/DiscoveryView';
import { AppDetailsView } from './components/AppDetailsView';
import { UserPanel } from './components/UserPanel';
import { DeveloperConsole } from './components/DeveloperConsole';
import { AdminPanel } from './components/AdminPanel';
import { AutomationCenter } from './components/AutomationCenter';
import { InfoPages } from './components/InfoPages';
import { AuthModal } from './components/AuthModal';
import { CompareBar } from './components/CompareBar';
import { ErrorBoundary } from './components/ErrorBoundary';

function AppShell() {
  const { route, toast } = useApp();

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-[#0B1120] dark:text-slate-100">
      <Header />
      <div className="flex-1">
        {route.page === 'home' && <MarketplaceHome />}
        {route.page === 'discover' && (
          <DiscoveryView
            initialType={route.type}
            initialCategory={route.category}
            initialQuery={route.query}
          />
        )}
        {route.page === 'app' && <AppDetailsView slug={route.slug} />}
        {route.page === 'user' && <UserPanel />}
        {route.page === 'developer' && <DeveloperConsole />}
        {route.page === 'admin' && <AdminPanel />}
        {route.page === 'automation' && <AutomationCenter />}
        {route.page === 'info' && <InfoPages section={route.section} />}
        {route.page === 'notfound' && <InfoPages section="notfound" />}
      </div>
      <Footer />
      <CompareBar />
      <AuthModal />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl text-xs font-semibold shadow-xl border ${
            toast.tone === 'error'
              ? 'bg-red-600 text-white border-red-500'
              : toast.tone === 'success'
                ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-700 dark:border-blue-500'
                : 'bg-slate-900 text-white border-slate-700'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <AppShell />
      </AppProvider>
    </ErrorBoundary>
  );
}

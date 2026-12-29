import { useEffect, useRef, useState } from 'react';
import { X, ShieldCheck, AlertCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useApp, isAuthorizedSuperAdmin } from '../context/AppContext';
import type { PublicUser } from '../types/appnova';

interface SetupStatus {
  googleAuthConfigured: boolean;
  googleClientId: string;
  firebaseConfigured: boolean;
  allowNewRegistrations: boolean;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
            auto_select?: boolean;
          }) => void;
          renderButton: (
            el: HTMLElement,
            opts: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
              text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
              width?: number;
            }
          ) => void;
        };
      };
    };
  }
}

export function AuthModal() {
  const { authModalOpen, closeAuthModal, setSession, showToast } = useApp();
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showSetupHint, setShowSetupHint] = useState(false);
  const googleBtnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!authModalOpen) return;
    setError('');
    setShowSetupHint(false);
    apiFetch<SetupStatus>('/api/auth/setup-status')
      .then(setSetupStatus)
      .catch(() => setSetupStatus(null));
  }, [authModalOpen]);

  useEffect(() => {
    if (!authModalOpen || !setupStatus?.googleAuthConfigured || !setupStatus.googleClientId) return;

    const handleCredential = async (response: { credential?: string }) => {
      if (!response.credential) {
        setError('Google did not return a valid sign-in credential.');
        return;
      }
      setBusy(true);
      setError('');
      try {
        const res = await apiFetch<{ token: string; user: PublicUser }>('/api/auth/google', {
          method: 'POST',
          body: JSON.stringify({ idToken: response.credential }),
        });
        setSession(res.token, res.user);
        const isOwner = isAuthorizedSuperAdmin(res.user);
        showToast(
          isOwner ? 'Signed in as Super Admin owner.' : `Welcome, ${res.user.name}.`,
          'success'
        );
        closeAuthModal();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
      } finally {
        setBusy(false);
      }
    };

    const initGoogleButton = () => {
      if (!window.google?.accounts?.id || !googleBtnRef.current) return;
      googleBtnRef.current.innerHTML = '';
      window.google.accounts.id.initialize({
        client_id: setupStatus.googleClientId,
        callback: (resp) => void handleCredential(resp),
      });
      window.google.accounts.id.renderButton(googleBtnRef.current, {
        theme: 'filled_blue',
        size: 'large',
        shape: 'rectangular',
        text: 'continue_with',
        width: 340,
      });
    };

    if (window.google?.accounts?.id) {
      initGoogleButton();
      return;
    }

    const scriptId = 'appnova-gsi-script';
    let script = document.getElementById(scriptId) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = initGoogleButton;
      script.onerror = () => setError('Unable to load Google Sign-In script. Check your network connection.');
      document.head.appendChild(script);
    } else {
      script.addEventListener('load', initGoogleButton);
      return () => script?.removeEventListener('load', initGoogleButton);
    }
  }, [authModalOpen, setupStatus, closeAuthModal, setSession, showToast]);

  if (!authModalOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={closeAuthModal}
      role="dialog"
      aria-modal="true"
      aria-label="Google user authentication"
    >
      <div
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-6 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Sign In with Google</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Standard user login &amp; registration via Google Authentication.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeAuthModal}
            aria-label="Close sign in dialog"
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="rounded-lg border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="py-2 flex flex-col items-center gap-4">
          {setupStatus?.googleAuthConfigured ? (
            <div className="w-full flex flex-col items-center gap-3">
              <div ref={googleBtnRef} className="min-h-[44px] flex items-center justify-center" />
              {busy && <p className="text-xs text-slate-500">Verifying your Google account...</p>}
            </div>
          ) : (
            <div className="w-full space-y-3">
              <button
                type="button"
                onClick={() => setShowSetupHint(true)}
                className="w-full py-2.5 px-4 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-sm font-semibold inline-flex items-center justify-center gap-2.5 transition-colors shadow-sm"
              >
                <svg viewBox="0 0 24 24" className="w-5 h-5" aria-hidden="true">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                  <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                </svg>
                Continue with Google
              </button>
              {showSetupHint && (
                <div className="rounded-lg border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                  Google OAuth is not connected yet. Add your Google Cloud Web OAuth Client ID as <code className="font-mono font-semibold">GOOGLE_CLIENT_ID</code> in environment secrets and authorize this site origin to activate live Google Sign-In.
                </div>
              )}
            </div>
          )}
        </div>

        <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center leading-relaxed">
          By continuing with Google, you agree to our Privacy Policy and Terms of Service. No password is created for standard user accounts.
        </p>
      </div>
    </div>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch, getAuthToken } from '../lib/api';
import { useApp } from '../context/AppContext';
import type { AppSummary, PublicUser } from '../types/appnova';
import { AppCard } from './AppCard';
import { formatBytes, formatDateShort } from '../utils/marketplace';
import { WorkspaceCloseButton } from './WorkspaceCloseButton';

interface UserDashboardData {
  user: PublicUser;
  downloads: Array<{
    id: string;
    appName: string;
    appSlug: string;
    versionName: string;
    format: string;
    sha256: string;
    bytesTransferred: number;
    androidVersion: string;
    createdAt: string;
  }>;
  favorites: Array<{ listType: string; savedAt: string; app: AppSummary }>;
  reviews: Array<{ id: string; appName: string; appSlug: string; rating: number; title: string; body: string; createdAt: string }>;
  followedDevelopers: Array<{ developerKey: string; developerName: string; createdAt: string }>;
  recentlyViewed: AppSummary[];
  notifications: Array<{ id: string; type: string; title: string; message: string; read: boolean; createdAt: string }>;
  tickets: Array<{ id: string; subject: string; category: string; status: string; response: string; created_at: string }>;
  recommended: AppSummary[];
}

export function UserPanel() {
  const { user, setSession, navigate, showToast, logout } = useApp();
  const [data, setData] = useState<UserDashboardData | null>(null);
  const [tab, setTab] = useState<'overview' | 'downloads' | 'saved' | 'reviews' | 'notifications' | 'profile'>('overview');
  const [name, setName] = useState(user?.name || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [companyName, setCompanyName] = useState(user?.companyName || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState(false);

  // 2FA & Active Sessions state
  const [twoFaSetup, setTwoFaSetup] = useState<{ secret: string; qrDataUrl: string } | null>(null);
  const [twoFaCode, setTwoFaCode] = useState('');
  const [disableTwoFaCode, setDisableTwoFaCode] = useState('');
  const [sessions, setSessions] = useState<Array<{
    sessionId: string;
    tokenHash: string;
    ipAddress: string;
    userAgent: string;
    createdAt: string;
    lastSeenAt: string;
    expiresAt: string;
    current: boolean;
  }>>([]);

  const loadSessions = async () => {
    try {
      const res = await apiFetch<{ sessions: typeof sessions }>('/api/auth/sessions');
      setSessions(res.sessions);
    } catch {
      // Ignore if unauthenticated
    }
  };

  const load = async () => {
    try {
      const res = await apiFetch<UserDashboardData>('/api/user/dashboard');
      setData(res);
      setName(res.user.name);
      setBio(res.user.bio);
      setCompanyName(res.user.companyName);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load dashboard.', 'error');
    }
  };

  useEffect(() => {
    if (user) {
      void load();
      void loadSessions();
    }
  }, [user]);

  if (!user) {
    return (
      <main className="max-w-xl mx-auto px-4 py-20 text-center space-y-4">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Personal Dashboard</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">Use the blue Sign In button in the top navigation bar to continue with Google.</p>
        <div className="pt-2">
          <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close" />
        </div>
      </main>
    );
  }

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ user: PublicUser }>('/api/user/profile', {
        method: 'PATCH',
        body: JSON.stringify({ name, bio, companyName }),
      });
      setSession(getAuthToken(), res.user);
      showToast('Profile saved.', 'success');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed.', 'error');
    }
  };

  const handlePasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/user/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      showToast('Password updated.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Password change failed.', 'error');
    }
  };

  const handleMarkNotifications = async () => {
    await apiFetch('/api/user/notifications/mark-read', { method: 'POST' });
    showToast('All notifications marked read.', 'success');
    await load();
  };

  const handleCreateTicket = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/user/tickets', {
        method: 'POST',
        body: JSON.stringify({ subject: ticketSubject, category: 'Account', message: ticketMessage }),
      });
      setTicketSubject('');
      setTicketMessage('');
      showToast('Support ticket submitted.', 'success');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to submit ticket.', 'error');
    }
  };

  const handleDeleteAccount = async () => {
    try {
      await apiFetch('/api/user/account', { method: 'DELETE' });
      showToast('Account permanently deleted.', 'info');
      await logout();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Deletion failed.', 'error');
    }
  };

  const handleStart2faSetup = async () => {
    try {
      const res = await apiFetch<{ secret: string; qrDataUrl: string }>('/api/auth/2fa/setup', { method: 'POST' });
      setTwoFaSetup({ secret: res.secret, qrDataUrl: res.qrDataUrl });
      setTwoFaCode('');
      showToast('Scan the QR code with your authenticator app, then enter the 6-digit code.', 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not start 2FA setup.', 'error');
    }
  };

  const handleVerify2fa = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ user: PublicUser }>('/api/auth/2fa/verify', {
        method: 'POST',
        body: JSON.stringify({ code: twoFaCode }),
      });
      setSession(getAuthToken(), res.user);
      setTwoFaSetup(null);
      setTwoFaCode('');
      showToast('Two-factor authentication enabled.', 'success');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Invalid 2FA code.', 'error');
    }
  };

  const handleDisable2fa = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ user: PublicUser }>('/api/auth/2fa/disable', {
        method: 'POST',
        body: JSON.stringify({ code: disableTwoFaCode }),
      });
      setSession(getAuthToken(), res.user);
      setDisableTwoFaCode('');
      showToast('Two-factor authentication disabled.', 'info');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not disable 2FA.', 'error');
    }
  };

  const handleRevokeSession = async (tokenHash: string) => {
    try {
      await apiFetch(`/api/auth/sessions/${encodeURIComponent(tokenHash)}`, { method: 'DELETE' });
      showToast('Session revoked.', 'success');
      await loadSessions();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not revoke session.', 'error');
    }
  };

  const tabs: Array<[typeof tab, string]> = [
    ['overview', 'Overview'],
    ['downloads', 'Downloads'],
    ['saved', 'Favorites & Wishlist'],
    ['reviews', 'My Reviews'],
    ['notifications', 'Notifications'],
    ['profile', 'Profile & Security'],
  ];

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Welcome, {user.name}</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">{user.email} · {user.role}</p>
          </div>
          <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close" />
        </div>
        <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                tab === id ? 'bg-white dark:bg-blue-600 text-slate-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {!data ? (
        <div className="h-48 rounded-xl bg-slate-200/60 dark:bg-slate-800/50 animate-pulse" />
      ) : (
        <>
          {tab === 'overview' && (
            <div className="space-y-8">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-5 py-5 border-y border-slate-200 dark:border-slate-800 tabular-nums">
                <div>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white">{data.downloads.length}</p>
                  <p className="text-xs text-slate-500">Downloads recorded</p>
                </div>
                <div>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white">{data.favorites.length}</p>
                  <p className="text-xs text-slate-500">Saved & wishlist</p>
                </div>
                <div>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white">{data.reviews.length}</p>
                  <p className="text-xs text-slate-500">Reviews posted</p>
                </div>
                <div>
                  <p className="text-2xl font-bold text-slate-900 dark:text-white">{data.followedDevelopers.length}</p>
                  <p className="text-xs text-slate-500">Followed developers</p>
                </div>
              </div>

              {data.recentlyViewed.length > 0 && (
                <section>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Recently Viewed</h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    {data.recentlyViewed.slice(0, 4).map((app) => (
                      <AppCard key={app.id} app={app} compact />
                    ))}
                  </div>
                </section>
              )}

              <section>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-4">Recommended for you</h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                  {data.recommended.map((app) => (
                    <AppCard key={app.id} app={app} compact />
                  ))}
                </div>
              </section>
            </div>
          )}

          {tab === 'downloads' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto">
              {data.downloads.length === 0 ? (
                <p className="p-8 text-sm text-slate-500 text-center">No downloads yet. Browse the catalog to download APK or XAPK packages.</p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <tr>
                      <th className="py-3 px-4">App</th>
                      <th className="py-3 px-4">Version</th>
                      <th className="py-3 px-4">Size</th>
                      <th className="py-3 px-4">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {data.downloads.map((d) => (
                      <tr key={d.id}>
                        <td className="py-3 px-4">
                          <button type="button" onClick={() => navigate({ page: 'app', slug: d.appSlug })} className="font-medium text-blue-600 dark:text-blue-400 hover:underline">
                            {d.appName}
                          </button>
                        </td>
                        <td className="py-3 px-4 font-mono">{d.versionName} · {d.format}</td>
                        <td className="py-3 px-4 tabular-nums">{formatBytes(d.bytesTransferred)}</td>
                        <td className="py-3 px-4 tabular-nums">{formatDateShort(d.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {tab === 'saved' && (
            <div className="space-y-6">
              {data.favorites.length === 0 ? (
                <p className="text-sm text-slate-500">No saved apps or wishlist items yet.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {data.favorites.map((item) => (
                    <AppCard key={`${item.app.id}-${item.listType}`} app={item.app} />
                  ))}
                </div>
              )}
              {data.followedDevelopers.length > 0 && (
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white mb-3">Followed Developers</h2>
                  <div className="flex flex-wrap gap-2">
                    {data.followedDevelopers.map((f) => (
                      <button
                        key={f.developerKey}
                        type="button"
                        onClick={() => navigate({ page: 'discover', query: f.developerName })}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:border-blue-500"
                      >
                        {f.developerName}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'reviews' && (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
              {data.reviews.length === 0 ? (
                <p className="py-8 text-sm text-slate-500">You have not posted any reviews yet.</p>
              ) : (
                data.reviews.map((r) => (
                  <div key={r.id} className="py-4 space-y-1">
                    <div className="flex justify-between text-xs">
                      <button type="button" onClick={() => navigate({ page: 'app', slug: r.appSlug })} className="font-semibold text-blue-600 dark:text-blue-400 hover:underline">
                        {r.appName}
                      </button>
                      <span className="text-slate-500 tabular-nums">{r.rating} / 5 · {formatDateShort(r.createdAt)}</span>
                    </div>
                    {r.title && <p className="text-sm font-semibold">{r.title}</p>}
                    <p className="text-sm text-slate-600 dark:text-slate-300">{r.body}</p>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'notifications' && (
            <div className="space-y-4">
              <div className="flex justify-end">
                <button type="button" onClick={() => void handleMarkNotifications()} className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline">
                  Mark all as read
                </button>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border-y border-slate-200 dark:border-slate-800">
                {data.notifications.length === 0 ? (
                  <p className="py-8 text-sm text-slate-500">No notifications.</p>
                ) : (
                  data.notifications.map((n) => (
                    <div key={n.id} className={`py-4 ${n.read ? 'opacity-70' : ''}`}>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">{n.title}</p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{n.message}</p>
                      <p className="text-[11px] text-slate-400 mt-1 tabular-nums">{formatDateShort(n.createdAt)}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'profile' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              <form onSubmit={handleSaveProfile} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-4">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">Profile Information</h2>
                <div>
                  <label className="text-xs font-medium text-slate-500 block mb-1">Display name</label>
                  <input value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500 block mb-1">Company / Studio</label>
                  <input value={companyName} onChange={(e) => setCompanyName(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-500 block mb-1">Bio</label>
                  <textarea rows={3} value={bio} onChange={(e) => setBio(e.target.value)} className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                </div>
                <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-500">Save Profile</button>
              </form>

              <div className="space-y-6">
                <form onSubmit={handlePasswordChange} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-3">
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">Change Password</h2>
                  <input type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Current password" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                  <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="New password (8+ chars)" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                  <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold">Update Password</button>
                </form>

                {/* Two-Factor Authentication (TOTP) */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">Two-Factor Authentication (TOTP)</h2>
                    <span className={`text-xs font-semibold ${user.twoFactorEnabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500'}`}>
                      {user.twoFactorEnabled ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Protect your account with RFC 6238 authenticator codes (Google Authenticator, Authy, 1Password).
                  </p>

                  {user.twoFactorEnabled ? (
                    <form onSubmit={handleDisable2fa} className="flex flex-col sm:flex-row gap-2 pt-1">
                      <input
                        required
                        inputMode="numeric"
                        maxLength={8}
                        value={disableTwoFaCode}
                        onChange={(e) => setDisableTwoFaCode(e.target.value.replace(/\D/g, ''))}
                        placeholder="6-digit code to disable"
                        className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono tracking-widest"
                      />
                      <button type="submit" className="px-4 py-2 rounded-lg border border-red-500/60 text-red-600 dark:text-red-400 text-xs font-semibold whitespace-nowrap">
                        Disable 2FA
                      </button>
                    </form>
                  ) : !twoFaSetup ? (
                    <button type="button" onClick={() => void handleStart2faSetup()} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold">
                      Set Up Authenticator 2FA
                    </button>
                  ) : (
                    <form onSubmit={handleVerify2fa} className="space-y-3 pt-2">
                      <div className="flex flex-col sm:flex-row items-center gap-4">
                        <img src={twoFaSetup.qrDataUrl} alt="TOTP 2FA QR Code" className="w-36 h-36 rounded-lg bg-white p-1.5 border border-slate-200 shrink-0" />
                        <div className="space-y-2 min-w-0 text-xs">
                          <p className="text-slate-600 dark:text-slate-300">Scan with your authenticator app or enter this manual secret key:</p>
                          <p className="font-mono text-[11px] break-all bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-2 text-slate-900 dark:text-white">
                            {twoFaSetup.secret}
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <input
                          required
                          inputMode="numeric"
                          maxLength={8}
                          value={twoFaCode}
                          onChange={(e) => setTwoFaCode(e.target.value.replace(/\D/g, ''))}
                          placeholder="Enter 6-digit code"
                          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono tracking-widest"
                        />
                        <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap">
                          Verify & Enable
                        </button>
                        <button type="button" onClick={() => setTwoFaSetup(null)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Active Sessions */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">Active Sessions</h2>
                    <button type="button" onClick={() => void loadSessions()} className="text-xs text-blue-600 dark:text-blue-400 hover:underline">
                      Refresh
                    </button>
                  </div>
                  {sessions.length === 0 ? (
                    <p className="text-xs text-slate-500">No active sessions found.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                      {sessions.map((s) => (
                        <div key={s.tokenHash} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 dark:text-white truncate">
                              {s.current ? 'Current session · ' : ''}{s.ipAddress || 'Unknown IP'}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">{s.userAgent || 'Browser session'}</p>
                            <p className="text-[11px] text-slate-400 tabular-nums">Last seen {formatDateShort(s.lastSeenAt)}</p>
                          </div>
                          {!s.current ? (
                            <button
                              type="button"
                              onClick={() => void handleRevokeSession(s.tokenHash)}
                              className="px-2.5 py-1 rounded border border-red-400/60 text-red-600 dark:text-red-400 font-medium shrink-0 hover:bg-red-500/10"
                            >
                              Revoke
                            </button>
                          ) : (
                            <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">Active</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <form onSubmit={handleCreateTicket} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-6 space-y-3">
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">Support Request</h2>
                  <input required value={ticketSubject} onChange={(e) => setTicketSubject(e.target.value)} placeholder="Ticket subject" className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                  <textarea required rows={2} value={ticketMessage} onChange={(e) => setTicketMessage(e.target.value)} placeholder="Describe your request..." className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm" />
                  <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">Open Ticket</button>
                </form>

                <div className="rounded-xl border border-red-300 dark:border-red-900/60 p-5 space-y-3">
                  <h3 className="text-sm font-bold text-red-700 dark:text-red-400">Delete Account</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">Permanently remove your profile, sessions, saved lists, and personal history.</p>
                  {!deleteConfirm ? (
                    <button type="button" onClick={() => setDeleteConfirm(true)} className="px-3 py-1.5 rounded-lg border border-red-500 text-red-600 dark:text-red-400 text-xs font-semibold">
                      Request Account Deletion
                    </button>
                  ) : (
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void handleDeleteAccount()} className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold">
                        Confirm Permanent Delete
                      </button>
                      <button type="button" onClick={() => setDeleteConfirm(false)} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </main>
  );
}

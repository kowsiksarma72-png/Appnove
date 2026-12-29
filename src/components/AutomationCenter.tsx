import { useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, Play, RotateCcw, XCircle, Settings2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useApp, isAuthorizedSuperAdmin } from '../context/AppContext';
import { formatDateShort } from '../utils/marketplace';
import { WorkspaceCloseButton } from './WorkspaceCloseButton';

interface JobRow {
  id: string;
  job_type: string;
  status: string;
  priority: number;
  progress: number;
  payload_json: string;
  result_json: string;
  logs_json: string;
  error_message: string;
  attempts: number;
  max_attempts: number;
  scheduled_at: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

interface AutomationResp {
  stats: Record<string, number>;
  jobs: JobRow[];
  settings: Record<string, unknown>;
}

const JOB_TYPES = [
  'backup',
  'security_report',
  'duplicate_check',
  'auto_publish',
  'update_check',
  'cdn_sync',
  'notify_users',
  'notify_developers',
] as const;

export function AutomationCenter() {
  const { user, showToast, navigate } = useApp();
  const [data, setData] = useState<AutomationResp | null>(null);
  const [settingsForm, setSettingsForm] = useState<Record<string, unknown>>({});
  const [filter, setFilter] = useState<string>('all');
  const [selectedJob, setSelectedJob] = useState<JobRow | null>(null);
  const [newJobType, setNewJobType] = useState<string>('security_report');
  const [newPriority, setNewPriority] = useState<number>(2);
  const [showSettings, setShowSettings] = useState(false);

  const loadJobs = async () => {
    try {
      const res = await apiFetch<AutomationResp>('/api/automation/jobs');
      setData(res);
      setSettingsForm(res.settings);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load automation queue.', 'error');
    }
  };

  useEffect(() => {
    if (user && (user.role === 'admin' || user.role === 'developer')) {
      void loadJobs();
      const t = setInterval(() => void loadJobs(), 4000);
      return () => clearInterval(t);
    }
  }, [user]);

  if (!user || (!isAuthorizedSuperAdmin(user) && user.role !== 'developer')) {
    return (
      <main className="max-w-lg mx-auto px-4 py-20 text-center space-y-2">
        <p className="text-sm font-mono uppercase tracking-[0.25em] text-slate-400">404</p>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Page not found</h1>
        <div className="pt-2">
          <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close" />
        </div>
      </main>
    );
  }

  const triggerJob = async () => {
    try {
      await apiFetch('/api/automation/jobs', { method: 'POST', body: JSON.stringify({ jobType: newJobType, priority: newPriority }) });
      showToast(`Queued ${newJobType} job.`, 'success');
      void loadJobs();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not enqueue job.', 'error');
    }
  };

  const saveSettings = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/automation/settings', { method: 'PATCH', body: JSON.stringify(settingsForm) });
      showToast('Automation settings updated.', 'success');
      setShowSettings(false);
      void loadJobs();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Save failed.', 'error');
    }
  };

  const stats = data?.stats || {};
  const visibleJobs = (data?.jobs || []).filter((j) => filter === 'all' || j.status === filter);

  return (
    <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-slate-900 dark:text-white">Automation Center</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">Persistent background queue surviving refreshes and restarts — zero simulated jobs.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {user.role === 'admin' && (
            <button type="button" onClick={() => setShowSettings(!showSettings)} className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-1.5">
              <Settings2 className="w-3.5 h-3.5" /> Settings
            </button>
          )}
          <button type="button" onClick={() => void loadJobs()} className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
          <WorkspaceCloseButton onClose={() => navigate({ page: 'home' })} label="Close" />
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          ['Total Jobs', stats.totalJobs],
          ['Running', stats.runningJobs],
          ['Pending', stats.pendingJobs],
          ['Completed', stats.completedJobs],
          ['Failed', stats.failedJobs],
          ['Scheduled', stats.scheduledJobs],
          ['APK Extract', stats.apkProcessingJobs],
          ['Security Scans', stats.malwareScanningJobs],
          ['Publishing Jobs', stats.publishingJobs],
          ['Backup Jobs', stats.backupJobs],
          ['Failed Uploads', stats.failedUploads],
          ['Security Reports', stats.securityReports],
        ].map(([label, val]) => (
          <div key={String(label)} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-3.5">
            <p className="text-[11px] text-slate-500">{String(label)}</p>
            <p className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">{String(val ?? 0)}</p>
          </div>
        ))}
      </div>

      {showSettings && user.role === 'admin' && (
        <form onSubmit={saveSettings} className="rounded-xl border border-blue-500/40 bg-white dark:bg-slate-900/70 p-5 space-y-3 text-xs">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Automation Settings</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {([
              ['autoScanOnUpload', 'Auto APK security scan on upload'],
              ['autoVersionCheck', 'Auto version & cert continuity check'],
              ['autoNotifications', 'Auto user/developer notifications'],
              ['autoBackups', 'Enable scheduled DB backups'],
              ['autoApproveEligible', 'Auto-approve eligible pending apps'],
            ] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2">
                <input type="checkbox" checked={Boolean(settingsForm[key])} onChange={(e) => setSettingsForm((p) => ({ ...p, [key]: e.target.checked }))} />
                <span>{label}</span>
              </label>
            ))}
          </div>
          <div className="flex items-center gap-4 pt-2">
            <label>Max retries: <input type="number" min={1} max={5} value={Number(settingsForm.maxRetryAttempts ?? 3)} onChange={(e) => setSettingsForm((p) => ({ ...p, maxRetryAttempts: Number(e.target.value) }))} className="w-16 ml-1 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1" /></label>
            <button type="submit" className="px-4 py-1.5 rounded-lg bg-blue-600 text-white font-semibold">Save</button>
          </div>
        </form>
      )}

      {user.role === 'admin' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 flex flex-wrap items-center gap-3 text-xs">
          <select value={newJobType} onChange={(e) => setNewJobType(e.target.value)} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
            {JOB_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select value={newPriority} onChange={(e) => setNewPriority(Number(e.target.value))} className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2">
            <option value={1}>Priority 1 (High)</option>
            <option value={2}>Priority 2 (Normal)</option>
            <option value={3}>Priority 3 (Low)</option>
          </select>
          <button type="button" onClick={() => void triggerJob()} className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold inline-flex items-center gap-1.5">
            <Play className="w-3.5 h-3.5" /> Queue Job Now
          </button>
        </div>
      )}

      <div className="flex items-center gap-1.5 text-xs overflow-x-auto">
        {['all', 'queued', 'running', 'completed', 'skipped', 'failed', 'cancelled'].map((st) => (
          <button key={st} type="button" onClick={() => setFilter(st)} className={`px-3 py-1.5 rounded-lg capitalize font-medium ${filter === st ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'}`}>
            {st}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 overflow-x-auto">
        {visibleJobs.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">No automation jobs in this view yet.</p>
        ) : (
          <table className="w-full text-xs">
            <thead className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr><th className="py-2 pr-3">Job ID</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Prio</th><th className="py-2 pr-3">Progress</th><th className="py-2 pr-3">Retries</th><th className="py-2 pr-3">Created</th><th className="py-2">Actions</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {visibleJobs.map((j) => (
                <tr key={j.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer" onClick={() => setSelectedJob(j)}>
                  <td className="py-2 pr-3 font-mono">{j.id}</td>
                  <td className="py-2 pr-3 font-medium">{j.job_type}</td>
                  <td className="py-2 pr-3 capitalize">{j.status}</td>
                  <td className="py-2 pr-3 tabular-nums">P{j.priority}</td>
                  <td className="py-2 pr-3 tabular-nums">{j.progress}%</td>
                  <td className="py-2 pr-3 tabular-nums">{j.attempts}/{j.max_attempts}</td>
                  <td className="py-2 pr-3">{formatDateShort(j.created_at)}</td>
                  <td className="py-2 space-x-2 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    {user.role === 'admin' && j.status === 'failed' && (
                      <button type="button" onClick={() => void apiFetch(`/api/automation/jobs/${j.id}/retry`, { method: 'POST' }).then(() => loadJobs())} className="text-blue-600 inline-flex items-center gap-1"><RotateCcw className="w-3 h-3" /> Retry</button>
                    )}
                    {user.role === 'admin' && (j.status === 'queued' || j.status === 'running') && (
                      <button type="button" onClick={() => void apiFetch(`/api/automation/jobs/${j.id}/cancel`, { method: 'POST' }).then(() => loadJobs())} className="text-red-500 inline-flex items-center gap-1"><XCircle className="w-3 h-3" /> Cancel</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {selectedJob && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white font-mono">{selectedJob.id} — {selectedJob.job_type}</h3>
            <button type="button" onClick={() => setSelectedJob(null)} className="text-slate-400 hover:text-slate-900 dark:hover:text-white">Close</button>
          </div>
          {selectedJob.error_message && <p className="text-red-600 dark:text-red-400">Error: {selectedJob.error_message}</p>}
          <pre className="bg-slate-100 dark:bg-slate-950 p-3 rounded-lg overflow-x-auto text-[11px]">{selectedJob.result_json || '{}'}</pre>
          <div>
            <p className="font-semibold mb-1">Job Logs</p>
            <div className="space-y-1 font-mono text-[11px] text-slate-600 dark:text-slate-300">
              {(() => {
                try {
                  const logs = JSON.parse(selectedJob.logs_json || '[]') as Array<{ at: string; level: string; message: string }>;
                  return logs.map((l, i) => <p key={i}>[{l.at.slice(11, 19)}] [{l.level}] {l.message}</p>);
                } catch {
                  return <p>No structured logs recorded.</p>;
                }
              })()}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

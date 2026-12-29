import fs from 'node:fs';
import path from 'node:path';
import {
  db,
  BACKUPS_DIR,
  DB_PATH,
  PACKAGES_DIR,
  newId,
  logAudit,
  getSetting,
  DEFAULT_AUTOMATION_SETTINGS,
  type AutomationSettings,
} from './db.ts';
import { inspectPackageFile } from './apk-inspector.ts';
import { runFullSecurityScan } from './apk-scanner.ts';
import { lookupVirusTotalHash } from './integrations.ts';
import { executeBulkApproval, getAutoApprovalSettings } from './approval-engine.ts';
import { resolveSafePath } from './security.ts';

export type AutomationJobType =
  | 'apk_extract'
  | 'security_scan'
  | 'virustotal_scan'
  | 'duplicate_check'
  | 'ai_check'
  | 'auto_publish'
  | 'notify_users'
  | 'notify_developers'
  | 'security_report'
  | 'cdn_sync'
  | 'backup'
  | 'update_check';

export function getAutomationSettings(): AutomationSettings {
  return getSetting<AutomationSettings>('automation', DEFAULT_AUTOMATION_SETTINGS);
}

function appendJobLog(jobId: string, message: string, level: 'info' | 'warn' | 'error' = 'info'): void {
  const row = db.prepare(`SELECT logs_json FROM automation_jobs WHERE id = ?`).get(jobId) as { logs_json: string } | undefined;
  let logs: Array<{ at: string; level: string; message: string }> = [];
  if (row?.logs_json) {
    try {
      logs = JSON.parse(row.logs_json);
    } catch {
      logs = [];
    }
  }
  logs.push({ at: new Date().toISOString(), level, message });
  db.prepare(`UPDATE automation_jobs SET logs_json = ? WHERE id = ?`).run(JSON.stringify(logs.slice(-60)), jobId);
}

export function enqueueJob(params: {
  jobType: AutomationJobType;
  payload: Record<string, unknown>;
  createdBy?: string | null;
  priority?: 1 | 2 | 3;
  scheduledAt?: string | null;
}): string {
  const settings = getAutomationSettings();
  const id = newId('job');
  const now = new Date().toISOString();
  const priority = params.priority ?? settings.defaultPriority ?? 2;
  const maxAttempts = Math.max(1, Math.min(5, settings.maxRetryAttempts || 3));
  const initialLog = [{ at: now, level: 'info', message: `Job queued (${params.jobType}, priority ${priority}).` }];
  db.prepare(
    `INSERT INTO automation_jobs (
      id, job_type, status, priority, progress, payload_json, result_json, logs_json,
      error_message, attempts, max_attempts, scheduled_at, created_by, created_at
    ) VALUES (?, ?, 'queued', ?, 0, ?, '{}', ?, '', 0, ?, ?, ?, ?)`,
  ).run(
    id,
    params.jobType,
    priority,
    JSON.stringify(params.payload),
    JSON.stringify(initialLog),
    maxAttempts,
    params.scheduledAt ?? null,
    params.createdBy ?? null,
    now,
  );
  return id;
}

let workerBusy = false;

export function recoverStuckJobs(): number {
  const res = db
    .prepare(
      `UPDATE automation_jobs SET status = 'queued', error_message = 'Recovered after server restart.'
       WHERE status = 'running'`,
    )
    .run();
  return Number(res.changes || 0);
}

export async function processNextQueuedJob(): Promise<boolean> {
  if (workerBusy) return false;
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT * FROM automation_jobs
       WHERE status = 'queued' AND (scheduled_at IS NULL OR scheduled_at <= ?)
       ORDER BY priority ASC, created_at ASC LIMIT 1`,
    )
    .get(nowIso) as
    | {
        id: string;
        job_type: AutomationJobType;
        payload_json: string;
        attempts: number;
        max_attempts: number;
        created_by: string | null;
      }
    | undefined;
  if (!row) return false;

  workerBusy = true;
  db.prepare(`UPDATE automation_jobs SET status = 'running', progress = 10, attempts = attempts + 1, started_at = ? WHERE id = ?`).run(
    nowIso,
    row.id,
  );
  appendJobLog(row.id, `Starting execution attempt ${row.attempts + 1}/${row.max_attempts}.`);

  try {
    const payload = JSON.parse(row.payload_json || '{}') as Record<string, unknown>;
    let result: Record<string, unknown> = {};
    let finalStatus: 'completed' | 'skipped' = 'completed';

    if (row.job_type === 'apk_extract') {
      const versionId = String(payload.versionId || '');
      const ver = db.prepare(`SELECT * FROM app_versions WHERE id = ?`).get(versionId) as
        | { id: string; file_path: string; format: string }
        | undefined;
      if (!ver || !ver.file_path) {
        throw new Error('Version record or package file not found.');
      }
      const absPath = resolveSafePath(PACKAGES_DIR, ver.file_path);
      if (!fs.existsSync(absPath)) throw new Error('Package file is missing from storage.');
      db.prepare(`UPDATE automation_jobs SET progress = 45 WHERE id = ?`).run(row.id);
      const report = inspectPackageFile(absPath, ver.file_path);
      db.prepare(
        `UPDATE app_versions SET sha256 = ?, file_size_bytes = ?, supported_android = ?, abis_json = ?,
         permissions_json = ?, native_libs_json = ?, split_apks_json = ?, framework_detected = ?,
         signing_cert_json = ?, cert_fingerprint = ?, extraction_metadata_json = ? WHERE id = ?`,
      ).run(
        report.sha256,
        report.fileSizeBytes,
        report.supportedAndroid,
        JSON.stringify(report.cpuArchitectures),
        JSON.stringify(report.permissions),
        JSON.stringify(report.nativeLibraries),
        JSON.stringify(report.splitApks),
        report.frameworkDetected,
        JSON.stringify(report.signingCertificate),
        report.signingCertificate.sha256Fingerprint || '',
        JSON.stringify(report),
        versionId,
      );
      result = {
        versionId,
        sha256: report.sha256,
        format: report.format,
        validArchive: report.validArchive,
        frameworkDetected: report.frameworkDetected,
        unavailableFieldsCount: report.unavailableFields.length,
      };
      appendJobLog(row.id, `Extracted metadata (${report.format}, SHA-256 ${report.sha256.slice(0, 12)}…).`);
    } else if (row.job_type === 'security_scan') {
      const versionId = String(payload.versionId || '');
      appendJobLog(row.id, `Running static analysis, continuity check, and VirusTotal lookup for ${versionId}.`);
      db.prepare(`UPDATE automation_jobs SET progress = 50 WHERE id = ?`).run(row.id);
      const report = await runFullSecurityScan({
        versionId,
        scannedBy: row.created_by,
        runVirusTotal: true,
      });
      result = {
        scanId: report.scanId,
        versionId,
        verdict: report.verdict,
        riskScore: report.riskScore,
        findingsCount: report.findings.length,
        quarantined: report.quarantined,
        certContinuity: report.certContinuity,
      };
      appendJobLog(row.id, `Scan complete: verdict=${report.verdict}, risk=${report.riskScore}/100, quarantined=${report.quarantined}.`, report.quarantined ? 'error' : 'info');
    } else if (row.job_type === 'virustotal_scan') {
      const versionId = String(payload.versionId || '');
      const ver = db.prepare(`SELECT id, sha256 FROM app_versions WHERE id = ?`).get(versionId) as
        | { id: string; sha256: string }
        | undefined;
      if (!ver || !ver.sha256) throw new Error('Version record or SHA-256 digest not found.');
      const vt = await lookupVirusTotalHash(ver.sha256);
      const nextStatus = vt.status === 'not_configured' ? 'not_configured' : vt.status;
      db.prepare(`UPDATE app_versions SET scan_status = ? WHERE id = ?`).run(nextStatus, versionId);
      result = { versionId, ...vt };
      if (vt.status === 'not_configured') {
        finalStatus = 'skipped';
        appendJobLog(row.id, 'VirusTotal API key not configured; job marked skipped.', 'warn');
      } else {
        appendJobLog(row.id, `VirusTotal lookup returned: ${vt.status}.`);
      }
    } else if (row.job_type === 'duplicate_check') {
      const dups = db
        .prepare(
          `SELECT sha256, COUNT(*) as cnt FROM app_versions WHERE sha256 != '' GROUP BY sha256 HAVING COUNT(*) > 1`,
        )
        .all() as Array<{ sha256: string; cnt: number }>;
      result = { duplicateHashGroups: dups.length, groups: dups };
      appendJobLog(row.id, `Duplicate check scanned all stored versions: ${dups.length} duplicate hash group(s).`);
    } else if (row.job_type === 'ai_check') {
      const appId = String(payload.appId || '');
      const app = db
        .prepare(`SELECT id, name, short_description, long_description, privacy_url, support_email, website_url, ai_draft_flag, terms_accepted FROM apps WHERE id = ?`)
        .get(appId) as Record<string, unknown> | undefined;
      if (!app) throw new Error('App record not found.');
      const missing: string[] = [];
      if (!app.privacy_url) missing.push('Privacy Policy URL');
      if (!app.support_email) missing.push('Support Email');
      if (!app.website_url) missing.push('Website URL');
      if (!app.short_description) missing.push('Short Description');
      if (!app.long_description) missing.push('Long Description');
      if (!app.terms_accepted) missing.push('Publishing Terms Acceptance');
      result = {
        appId,
        appName: app.name,
        aiDraftNeedsReview: Boolean(app.ai_draft_flag),
        missingFields: missing,
      };
      appendJobLog(row.id, `Listing completeness check found ${missing.length} missing field(s).`);
    } else if (row.job_type === 'auto_publish') {
      const policy = getAutoApprovalSettings();
      if (!policy.enabled) {
        finalStatus = 'skipped';
        result = { note: 'Auto-approval is currently disabled in Auto Approval Settings.' };
        appendJobLog(row.id, 'Auto-approval disabled; skipped.', 'warn');
      } else {
        const exec = executeBulkApproval({ mode: 'auto_policy', actorUserId: row.created_by });
        result = exec as unknown as Record<string, unknown>;
        appendJobLog(row.id, `Auto-approval run complete: published=${exec.publishedCount}, blocked=${exec.blockedCount}.`);
      }
    } else if (row.job_type === 'notify_users' || row.job_type === 'notify_developers') {
      const roleFilter = row.job_type === 'notify_developers' ? 'developer' : 'user';
      const title = String(payload.title || 'APPNOVA Platform Notice');
      const message = String(payload.message || 'Check your APPNOVA dashboard for new updates.');
      const targets = db.prepare(`SELECT id FROM users WHERE role = ? AND suspended = 0 AND banned = 0`).all(roleFilter) as Array<{ id: string }>;
      const now = new Date().toISOString();
      const stmt = db.prepare(
        `INSERT INTO notifications (id, user_id, type, title, message, read_flag, link_target, created_at) VALUES (?, ?, 'system', ?, ?, 0, '', ?)`,
      );
      for (const u of targets) stmt.run(newId('ntf'), u.id, title, message, now);
      result = { recipientsNotified: targets.length, roleFilter };
      appendJobLog(row.id, `Delivered notification to ${targets.length} ${roleFilter}(s).`);
    } else if (row.job_type === 'security_report') {
      const totalScans = (db.prepare(`SELECT COUNT(*) as cnt FROM security_scans`).get() as { cnt: number }).cnt;
      const flagged = (db.prepare(`SELECT COUNT(*) as cnt FROM security_scans WHERE verdict IN ('flagged', 'quarantined')`).get() as { cnt: number }).cnt;
      const quarantined = (db.prepare(`SELECT COUNT(*) as cnt FROM app_versions WHERE quarantined = 1`).get() as { cnt: number }).cnt;
      result = { generatedAt: new Date().toISOString(), totalScans, flaggedScans: flagged, quarantinedFiles: quarantined };
      appendJobLog(row.id, `Security report generated: ${totalScans} scans, ${flagged} flagged, ${quarantined} quarantined.`);
    } else if (row.job_type === 'update_check') {
      const outdated = db
        .prepare(
          `SELECT a.id, a.name, v.version_name, v.version_code, v.target_sdk
           FROM apps a LEFT JOIN app_versions v ON v.id = a.latest_version_id
           WHERE a.status = 'published' AND (v.target_sdk IS NOT NULL AND v.target_sdk < 34)`,
        )
        .all();
      result = { appsBelowApi34: outdated.length, items: outdated };
      appendJobLog(row.id, `Update check found ${outdated.length} published app(s) below API 34.`);
    } else if (row.job_type === 'cdn_sync') {
      const gcsConfigured = Boolean(process.env.GCS_BUCKET_NAME?.trim());
      if (!gcsConfigured) {
        finalStatus = 'skipped';
        result = { note: 'GCS_BUCKET_NAME is not configured. Packages are served from local confined server storage.' };
        appendJobLog(row.id, 'GCS bucket not configured; CDN sync skipped.', 'warn');
      } else {
        result = {
          bucket: process.env.GCS_BUCKET_NAME,
          note: 'External GCS sync requires service account credentials attached to the deployment environment.',
        };
        appendJobLog(row.id, `GCS bucket ${process.env.GCS_BUCKET_NAME} detected.`);
      }
    } else if (row.job_type === 'backup') {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `appnova-backup-${stamp}.db`;
      const targetPath = path.join(BACKUPS_DIR, filename);
      fs.copyFileSync(DB_PATH, targetPath);
      const stat = fs.statSync(targetPath);
      result = { filename, sizeBytes: stat.size, createdAt: new Date().toISOString() };
      appendJobLog(row.id, `Created database backup ${filename} (${stat.size} bytes).`);
      logAudit({
        actorUserId: row.created_by,
        action: 'database.backup_created',
        resourceType: 'backup',
        resourceId: filename,
        details: { sizeBytes: stat.size },
      });
    }

    db.prepare(
      `UPDATE automation_jobs SET status = ?, progress = 100, result_json = ?, error_message = '', finished_at = ? WHERE id = ?`,
    ).run(finalStatus, JSON.stringify(result), new Date().toISOString(), row.id);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Job execution failed.';
    const shouldRetry = row.attempts + 1 < row.max_attempts;
    if (shouldRetry) {
      const retryAt = new Date(Date.now() + 5000 * (row.attempts + 1)).toISOString();
      db.prepare(
        `UPDATE automation_jobs SET status = 'queued', progress = 0, error_message = ?, scheduled_at = ? WHERE id = ?`,
      ).run(msg, retryAt, row.id);
      appendJobLog(row.id, `Attempt failed (${msg}); scheduled automatic retry at ${retryAt}.`, 'warn');
    } else {
      db.prepare(
        `UPDATE automation_jobs SET status = 'failed', progress = 0, error_message = ?, finished_at = ? WHERE id = ?`,
      ).run(msg, new Date().toISOString(), row.id);
      appendJobLog(row.id, `Job permanently failed: ${msg}`, 'error');
    }
  } finally {
    workerBusy = false;
  }
  return true;
}

let intervalHandle: NodeJS.Timeout | null = null;

export function startAutomationWorker(): void {
  if (intervalHandle) return;
  const recovered = recoverStuckJobs();
  if (recovered > 0) {
    logAudit({ action: 'automation.recovered_jobs', resourceType: 'system', details: { recovered } });
  }
  intervalHandle = setInterval(() => {
    void processNextQueuedJob();
  }, 1500);
  intervalHandle.unref?.();
}

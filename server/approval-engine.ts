import fs from 'node:fs';
import {
  db,
  PACKAGES_DIR,
  newId,
  logAudit,
  getSetting,
  DEFAULT_AUTO_APPROVAL_SETTINGS,
  type AutoApprovalSettings,
} from './db.ts';
import { resolveSafePath } from './security.ts';

export interface AppEligibilityEvaluation {
  appId: string;
  appName: string;
  packageName: string;
  developerName: string;
  versionId: string | null;
  versionName: string | null;
  eligible: boolean;
  checks: Array<{ check: string; passed: boolean; reason: string }>;
  blockReasons: string[];
  scanStatus: string;
  riskScore: number;
}

export interface BulkApprovalPreview {
  totalPending: number;
  eligible: AppEligibilityEvaluation[];
  blocked: AppEligibilityEvaluation[];
  settings: AutoApprovalSettings;
}

export interface BulkApprovalExecutionResult {
  runId: string;
  mode: 'bulk_manual' | 'auto_policy';
  eligibleCount: number;
  approvedCount: number;
  publishedCount: number;
  skippedCount: number;
  blockedCount: number;
  failedCount: number;
  details: Array<{
    appId: string;
    appName: string;
    outcome: 'published' | 'skipped' | 'blocked' | 'failed';
    reasons: string[];
  }>;
}

export function getAutoApprovalSettings(): AutoApprovalSettings {
  return getSetting<AutoApprovalSettings>('auto_approval', DEFAULT_AUTO_APPROVAL_SETTINGS);
}

export function evaluatePendingApp(appRow: Record<string, unknown>, settings: AutoApprovalSettings): AppEligibilityEvaluation {
  const appId = String(appRow.id);
  const appName = String(appRow.name);
  const packageName = String(appRow.package_name);
  const developerId = appRow.developer_id ? String(appRow.developer_id) : null;
  const developerName = String(appRow.developer_name || '');
  const checks: Array<{ check: string; passed: boolean; reason: string }> = [];

  // 1. Developer account status
  let devRow: { suspended: number; banned: number; kyc_status: string; role: string } | undefined;
  if (developerId) {
    devRow = db
      .prepare(`SELECT suspended, banned, kyc_status, role FROM users WHERE id = ?`)
      .get(developerId) as { suspended: number; banned: number; kyc_status: string; role: string } | undefined;
  }
  const devActive = Boolean(devRow && !devRow.suspended && !devRow.banned);
  checks.push({
    check: 'Developer account active',
    passed: devActive,
    reason: devActive ? 'Account is active.' : 'Developer account is missing, suspended, or banned.',
  });

  // 2. Developer KYC verification
  const kycOk = !settings.requireVerifiedKyc || devRow?.kyc_status === 'verified' || devRow?.role === 'admin';
  checks.push({
    check: 'Developer KYC verification',
    passed: kycOk,
    reason: kycOk ? `KYC status: ${devRow?.kyc_status || 'admin'}` : `KYC is "${devRow?.kyc_status || 'unverified'}" (verified required).`,
  });

  // 3. Ownership conflict check
  const conflict = db
    .prepare(`SELECT id FROM apps WHERE package_name = ? AND id != ?`)
    .get(packageName, appId);
  checks.push({
    check: 'Package ownership unique',
    passed: !conflict,
    reason: conflict ? `Package name ${packageName} conflicts with another listing.` : 'No ownership conflict.',
  });

  // 4. Minimal listing info (only App Name & Package Name are mandatory; all other fields are optional)
  const hasPrivacyAndSupport =
    !settings.requirePrivacyAndSupport ||
    (Boolean(String(appRow.privacy_url || '').trim()) && Boolean(String(appRow.support_email || '').trim()));
  const aiOk = settings.allowAiDraftUnreviewed || !appRow.ai_draft_flag;
  const listingOk = Boolean(appName && packageName && hasPrivacyAndSupport && aiOk);
  const listingMissing: string[] = [];
  if (!appName) listingMissing.push('app name missing');
  if (!packageName) listingMissing.push('package name missing');
  if (!hasPrivacyAndSupport) listingMissing.push('privacy URL or support email missing');
  if (!aiOk) listingMissing.push('AI draft not marked reviewed');
  checks.push({
    check: 'Required listing fields (name & package)',
    passed: listingOk,
    reason: listingOk ? 'Required app name and package name present.' : listingMissing.join('; '),
  });

  // 5. Latest version file integrity & archive validation
  const ver = appRow.latest_version_id
    ? (db.prepare(`SELECT * FROM app_versions WHERE id = ?`).get(String(appRow.latest_version_id)) as Record<string, unknown> | undefined)
    : undefined;

  let fileExists = false;
  if (ver && ver.file_path && !ver.quarantined) {
    try {
      const abs = resolveSafePath(PACKAGES_DIR, String(ver.file_path));
      fileExists = fs.existsSync(abs);
    } catch {
      fileExists = false;
    }
  }
  const hasValidFile = Boolean(ver && fileExists && String(ver.sha256 || '').length === 64);
  checks.push({
    check: 'Package file & SHA-256 integrity',
    passed: hasValidFile,
    reason: hasValidFile
      ? 'Package present on confined storage with SHA-256 digest.'
      : ver?.quarantined
        ? 'Package file is quarantined due to critical findings.'
        : 'Package file missing or SHA-256 digest unavailable.',
  });

  // 6. Signature & certificate continuity
  const certContinuity = String(ver?.cert_continuity_status || 'unknown');
  const hasCert = Boolean(String(ver?.cert_fingerprint || ''));
  const sigOk =
    certContinuity !== 'mismatch' &&
    (!settings.requireValidSignature || hasCert);
  checks.push({
    check: 'APK signature & cert continuity',
    passed: sigOk,
    reason:
      certContinuity === 'mismatch'
        ? 'Signing certificate mismatch against prior release (modified APK block).'
        : sigOk
          ? `Signature verified (${certContinuity}).`
          : 'No v1 signing certificate fingerprint extracted (required by policy).',
  });

  // 7. Malware scan status (never treat inconclusive/pending/error as clean!)
  const scanStatus = String(ver?.scan_status || 'pending');
  const riskScore = Number(ver?.risk_score || 0);
  const blockedScan = scanStatus === 'flagged' || scanStatus === 'quarantined' || scanStatus === 'error';
  const inconclusiveScan = scanStatus === 'pending' || scanStatus === 'not_configured';
  const scanOk = !blockedScan && (!settings.requireCleanVirusTotal || scanStatus === 'clean') && riskScore <= settings.maxRiskScore;
  checks.push({
    check: 'Malware scan & risk score',
    passed: scanOk,
    reason: blockedScan
      ? `Blocked by security scan status "${scanStatus}" (risk ${riskScore}/100).`
      : inconclusiveScan && settings.requireCleanVirusTotal
        ? `Scan status is "${scanStatus}" (inconclusive — clean VirusTotal scan required).`
        : riskScore > settings.maxRiskScore
          ? `Risk score ${riskScore}/100 exceeds policy threshold (${settings.maxRiskScore}).`
          : `Scan status "${scanStatus}" (risk ${riskScore}/100).`,
  });

  // 8. Critical unresolved security findings in latest scan
  let criticalCount = 0;
  if (ver) {
    const latestScan = db
      .prepare(`SELECT findings_json FROM security_scans WHERE version_id = ? ORDER BY created_at DESC LIMIT 1`)
      .get(String(ver.id)) as { findings_json: string } | undefined;
    if (latestScan?.findings_json) {
      try {
        const parsed = JSON.parse(latestScan.findings_json) as Array<{ severity?: string }>;
        criticalCount = parsed.filter((f) => f.severity === 'critical').length;
      } catch {
        criticalCount = 0;
      }
    }
  }
  checks.push({
    check: 'No critical security findings',
    passed: criticalCount === 0,
    reason: criticalCount === 0 ? 'Zero critical findings.' : `${criticalCount} critical unresolved security finding(s).`,
  });

  // 9. Unresolved DMCA / malware / fake_app reports
  const openBlocks = (
    db
      .prepare(
        `SELECT COUNT(*) as cnt FROM reports
         WHERE app_id = ? AND report_type IN ('dmca', 'malware', 'fake_app') AND status IN ('open', 'reviewing')`,
      )
      .get(appId) as { cnt: number }
  ).cnt;
  checks.push({
    check: 'No open DMCA / malware reports',
    passed: openBlocks === 0,
    reason: openBlocks === 0 ? 'No open compliance reports.' : `${openBlocks} unresolved DMCA, malware, or fake-app report(s).`,
  });

  const blockReasons = checks.filter((c) => !c.passed).map((c) => `${c.check}: ${c.reason}`);

  return {
    appId,
    appName,
    packageName,
    developerName,
    versionId: ver ? String(ver.id) : null,
    versionName: ver ? String(ver.version_name) : null,
    eligible: blockReasons.length === 0,
    checks,
    blockReasons,
    scanStatus,
    riskScore,
  };
}

export function previewBulkApproval(appIds?: string[]): BulkApprovalPreview {
  const settings = getAutoApprovalSettings();
  const rows = (
    appIds && appIds.length > 0
      ? db
          .prepare(
            `SELECT * FROM apps WHERE status = 'pending' AND id IN (${appIds.map(() => '?').join(',')}) ORDER BY updated_at ASC`,
          )
          .all(...appIds)
      : db.prepare(`SELECT * FROM apps WHERE status = 'pending' ORDER BY updated_at ASC`).all()
  ) as Record<string, unknown>[];

  const evals = rows.map((r) => evaluatePendingApp(r, settings));
  return {
    totalPending: evals.length,
    eligible: evals.filter((e) => e.eligible),
    blocked: evals.filter((e) => !e.eligible),
    settings,
  };
}

export function executeBulkApproval(params: {
  mode: 'bulk_manual' | 'auto_policy';
  actorUserId?: string | null;
  actorEmail?: string;
  appIds?: string[];
}): BulkApprovalExecutionResult {
  const preview = previewBulkApproval(params.appIds);
  const runId = newId('run');
  const now = new Date().toISOString();
  const details: BulkApprovalExecutionResult['details'] = [];

  let approvedCount = 0;
  let publishedCount = 0;
  let skippedCount = 0;
  let blockedCount = 0;
  let failedCount = 0;

  for (const blockedItem of preview.blocked) {
    blockedCount += 1;
    details.push({
      appId: blockedItem.appId,
      appName: blockedItem.appName,
      outcome: 'blocked',
      reasons: blockedItem.blockReasons,
    });
  }

  for (const eligibleItem of preview.eligible) {
    try {
      // Idempotent conditional update: never publish twice
      const result = db
        .prepare(
          `UPDATE apps SET status = 'published', rejection_reason = '', published_at = COALESCE(published_at, ?), updated_at = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(now, now, eligibleItem.appId);

      if (result.changes === 0) {
        skippedCount += 1;
        details.push({
          appId: eligibleItem.appId,
          appName: eligibleItem.appName,
          outcome: 'skipped',
          reasons: ['App is no longer pending (already processed).'],
        });
        continue;
      }

      approvedCount += 1;
      publishedCount += 1;

      // Ensure verified primary download mirror is active
      if (eligibleItem.versionId) {
        const existingMirror = db
          .prepare(`SELECT id FROM download_mirrors WHERE version_id = ? LIMIT 1`)
          .get(eligibleItem.versionId);
        if (!existingMirror) {
          db.prepare(
            `INSERT INTO download_mirrors (id, version_id, label, region, url, protocol, active, failure_count)
             VALUES (?, ?, 'APPNOVA Primary Origin', 'Global', ?, 'HTTPS', 1, 0)`,
          ).run(newId('mir'), eligibleItem.versionId, `/api/downloads/${eligibleItem.versionId}/file`);
        } else {
          db.prepare(`UPDATE download_mirrors SET active = 1 WHERE version_id = ?`).run(eligibleItem.versionId);
        }
      }

      // Notify developer
      const appRow = db.prepare(`SELECT developer_id, slug FROM apps WHERE id = ?`).get(eligibleItem.appId) as
        | { developer_id: string | null; slug: string }
        | undefined;
      if (appRow?.developer_id && preview.settings.notifyDeveloper) {
        db.prepare(
          `INSERT INTO notifications (id, user_id, type, title, message, read_flag, link_target, created_at)
           VALUES (?, ?, 'publish', ?, ?, 0, ?, ?)`,
        ).run(
          newId('ntf'),
          appRow.developer_id,
          `${eligibleItem.appName} is now published`,
          params.mode === 'auto_policy'
            ? 'Your app passed every automated verification rule and is now live.'
            : 'Your app was approved in the Super Admin Bulk Approval Center and is now live.',
          `#/app/${appRow.slug}`,
          now,
        );
      }

      logAudit({
        actorUserId: params.actorUserId ?? null,
        actorEmail: params.actorEmail ?? (params.mode === 'auto_policy' ? 'auto-approval-engine' : 'admin'),
        action: params.mode === 'auto_policy' ? 'app.auto_published' : 'app.bulk_published',
        resourceType: 'app',
        resourceId: eligibleItem.appId,
        details: { appName: eligibleItem.appName, versionId: eligibleItem.versionId, riskScore: eligibleItem.riskScore },
      });

      details.push({
        appId: eligibleItem.appId,
        appName: eligibleItem.appName,
        outcome: 'published',
        reasons: ['Passed all mandatory verification rules and published.'],
      });
    } catch (err) {
      failedCount += 1;
      details.push({
        appId: eligibleItem.appId,
        appName: eligibleItem.appName,
        outcome: 'failed',
        reasons: [err instanceof Error ? err.message : 'Unexpected publishing error.'],
      });
    }
  }

  db.prepare(
    `INSERT INTO approval_runs (
      id, mode, actor_user_id, eligible_count, approved_count, published_count,
      skipped_count, blocked_count, failed_count, details_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    runId,
    params.mode,
    params.actorUserId ?? null,
    preview.eligible.length,
    approvedCount,
    publishedCount,
    skippedCount,
    blockedCount,
    failedCount,
    JSON.stringify(details),
    now,
  );

  return {
    runId,
    mode: params.mode,
    eligibleCount: preview.eligible.length,
    approvedCount,
    publishedCount,
    skippedCount,
    blockedCount,
    failedCount,
    details,
  };
}

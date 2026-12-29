import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import AdmZip from 'adm-zip';
import { db, PACKAGES_DIR, QUARANTINE_DIR, newId, logAudit } from './db.ts';
import { inspectPackageBuffer, type ApkInspectionResult } from './apk-inspector.ts';
import { lookupVirusTotalHash, type VirusTotalResult } from './integrations.ts';
import { resolveSafePath } from './security.ts';

export type SecuritySeverity = 'info' | 'low' | 'medium' | 'high' | 'critical';

export interface SecurityFinding {
  code: string;
  severity: SecuritySeverity;
  category:
    | 'integrity'
    | 'signature'
    | 'continuity'
    | 'permissions'
    | 'static_api'
    | 'dropper'
    | 'malware_signature'
    | 'duplicate'
    | 'virustotal';
  title: string;
  detail: string;
  evidence?: string;
}

export type SecurityVerdict =
  | 'clean'
  | 'static_passed'
  | 'warning'
  | 'flagged'
  | 'quarantined'
  | 'pending'
  | 'not_configured'
  | 'error';

export interface SecurityScanReport {
  scanId: string;
  versionId: string;
  appId: string | null;
  engine: string;
  verdict: SecurityVerdict;
  riskScore: number;
  sha256: string;
  fileSizeBytes: number;
  validArchive: boolean;
  certFingerprint: string;
  certContinuity: 'first_release' | 'matched' | 'mismatch' | 'unavailable';
  duplicateMatches: Array<{ versionId: string; appId: string; appName: string; versionName: string; sha256: string }>;
  findings: SecurityFinding[];
  virusTotal: VirusTotalResult;
  quarantined: boolean;
  quarantinePath: string;
  reportRef: string;
  scannedAt: string;
}

const MAX_ARCHIVE_ENTRIES = 12_000;
const MAX_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024; // 1 GB safety cap against zip bombs
const MAX_SCANNABLE_ENTRY_BYTES = 8 * 1024 * 1024; // 8 MB per entry for in-memory pattern scanning

const DANGEROUS_PERMISSIONS: Record<string, { severity: SecuritySeverity; note: string }> = {
  'android.permission.BIND_ACCESSIBILITY_SERVICE': {
    severity: 'high',
    note: 'Can inspect screen content and automate UI input; heavily abused by banking trojans.',
  },
  'android.permission.REQUEST_INSTALL_PACKAGES': {
    severity: 'high',
    note: 'Allows installing additional APKs (potential dropper behavior).',
  },
  'android.permission.INSTALL_PACKAGES': {
    severity: 'critical',
    note: 'System-level silent package install permission.',
  },
  'android.permission.SEND_SMS': {
    severity: 'high',
    note: 'Can send SMS messages and trigger premium-rate charges.',
  },
  'android.permission.READ_SMS': {
    severity: 'high',
    note: 'Can read OTP codes and private SMS messages.',
  },
  'android.permission.RECEIVE_SMS': {
    severity: 'high',
    note: 'Can intercept incoming SMS messages.',
  },
  'android.permission.SYSTEM_ALERT_WINDOW': {
    severity: 'medium',
    note: 'Can draw overlay windows above other apps (tapjacking/phishing risk).',
  },
  'android.permission.QUERY_ALL_PACKAGES': {
    severity: 'medium',
    note: 'Enumerates every installed app on the device.',
  },
  'android.permission.READ_CALL_LOG': {
    severity: 'medium',
    note: 'Reads user call history.',
  },
  'android.permission.READ_CONTACTS': {
    severity: 'low',
    note: 'Reads saved contacts.',
  },
  'android.permission.RECORD_AUDIO': {
    severity: 'low',
    note: 'Can record microphone audio.',
  },
  'android.permission.CAMERA': {
    severity: 'low',
    note: 'Can capture camera imagery.',
  },
  'android.permission.WRITE_SETTINGS': {
    severity: 'medium',
    note: 'Modifies global device settings.',
  },
};

const SUSPICIOUS_CODE_PATTERNS: Array<{
  code: string;
  regex: RegExp;
  severity: SecuritySeverity;
  title: string;
  detail: string;
}> = [
  {
    code: 'DYN_DEX_LOADER',
    regex: /Ldalvik\/system\/DexClassLoader;|DexClassLoader/,
    severity: 'high',
    title: 'Dynamic DEX code loading detected',
    detail: 'Archive references DexClassLoader, which can execute dynamically fetched code at runtime.',
  },
  {
    code: 'PROC_EXEC',
    regex: /Ljava\/lang\/Runtime;->exec|ProcessBuilder/,
    severity: 'medium',
    title: 'Shell command execution API detected',
    detail: 'Archive references Runtime.exec or ProcessBuilder; verify legitimate purpose.',
  },
  {
    code: 'ROOT_BINARY_REF',
    regex: /\/system\/bin\/su|\/system\/xbin\/su/,
    severity: 'medium',
    title: 'Root binary path referenced',
    detail: 'Code checks for or attempts to invoke su binaries.',
  },
  {
    code: 'SMS_SEND_API',
    regex: /sendTextMessage|sendMultipartTextMessage/,
    severity: 'high',
    title: 'SMS dispatch API detected',
    detail: 'Archive references Android SmsManager sending APIs.',
  },
  {
    code: 'DEVICE_ID_TRACKING',
    regex: /getDeviceId|getSubscriberId|getImei/,
    severity: 'low',
    title: 'Hardware identifier access detected',
    detail: 'Archive references legacy telephony device identifiers.',
  },
  {
    code: 'COMPONENT_HIDING',
    regex: /setComponentEnabledSetting/,
    severity: 'medium',
    title: 'App icon/component visibility toggle detected',
    detail: 'Can hide launcher icon or dynamically disable components.',
  },
  {
    code: 'SUSPICIOUS_SHELL_SCRIPT',
    regex: /#!\s*\/(system\/bin\/sh|bin\/sh|bin\/bash)/,
    severity: 'medium',
    title: 'Embedded shell script header detected',
    detail: 'Archive contains text resembling an executable shell script.',
  },
];

const SEVERITY_WEIGHT: Record<SecuritySeverity, number> = {
  info: 0,
  low: 5,
  medium: 15,
  high: 30,
  critical: 60,
};

export function evaluateStaticFindings(params: {
  buffer: Buffer;
  filename: string;
  inspection: ApkInspectionResult;
}): SecurityFinding[] {
  const { buffer, inspection } = params;
  const findings: SecurityFinding[] = [];

  if (!inspection.validArchive) {
    findings.push({
      code: 'INVALID_ARCHIVE',
      severity: 'critical',
      category: 'integrity',
      title: 'Corrupted or invalid APK/XAPK archive',
      detail: 'File could not be parsed as a valid ZIP-based Android package.',
    });
    return findings;
  }

  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    findings.push({
      code: 'ARCHIVE_PARSE_ERROR',
      severity: 'critical',
      category: 'integrity',
      title: 'Archive parsing failed during security scan',
      detail: 'Unable to safely enumerate package entries.',
    });
    return findings;
  }

  const entries = zip.getEntries();
  if (entries.length > MAX_ARCHIVE_ENTRIES) {
    findings.push({
      code: 'ZIP_BOMB_ENTRIES',
      severity: 'critical',
      category: 'integrity',
      title: 'Excessive archive entry count',
      detail: `Archive contains ${entries.length} entries (safety limit: ${MAX_ARCHIVE_ENTRIES}).`,
    });
    return findings;
  }

  let totalUncompressed = 0;
  let scannedBytes = 0;
  const matchedCodes = new Set<string>();
  const dropperFiles: string[] = [];
  const cleartextUrls = new Set<string>();

  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const uncompressedSize = entry.header?.size || 0;
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
      findings.push({
        code: 'ZIP_BOMB_SIZE',
        severity: 'critical',
        category: 'integrity',
        title: 'Potential zip-bomb expansion ratio detected',
        detail: 'Uncompressed archive size exceeds the 1 GB worker safety cap.',
      });
      return findings;
    }

    const lower = entry.entryName.toLowerCase();
    // Path traversal inside archive entries
    if (entry.entryName.includes('..') || entry.entryName.startsWith('/')) {
      findings.push({
        code: 'ZIP_SLIP_ENTRY',
        severity: 'critical',
        category: 'integrity',
        title: 'Unsafe archive entry path detected (Zip Slip)',
        detail: `Entry "${entry.entryName.slice(0, 100)}" attempts relative path traversal.`,
      });
    }

    // Embedded executable payloads / droppers inside assets/ or res/raw/
    if (
      (lower.startsWith('assets/') || lower.startsWith('res/raw/')) &&
      /\.(apk|dex|jar|sh|elf|exe|bat|ps1)$/.test(lower)
    ) {
      dropperFiles.push(entry.entryName);
    }

    // Static string scan on DEX, manifest.json, and small text/xml assets
    const isScannable =
      (/^classes\d*\.dex$/i.test(lower) || lower === 'manifest.json' || lower.endsWith('.xml') || lower.endsWith('.sh') || lower.endsWith('.js')) &&
      uncompressedSize > 0 &&
      uncompressedSize <= MAX_SCANNABLE_ENTRY_BYTES &&
      scannedBytes < 24 * 1024 * 1024;

    if (isScannable) {
      try {
        const data = entry.getData();
        scannedBytes += data.length;
        const text = data.toString('latin1');
        for (const pat of SUSPICIOUS_CODE_PATTERNS) {
          if (!matchedCodes.has(pat.code) && pat.regex.test(text)) {
            matchedCodes.add(pat.code);
            findings.push({
              code: pat.code,
              severity: pat.severity,
              category: 'static_api',
              title: pat.title,
              detail: pat.detail,
              evidence: entry.entryName,
            });
          }
        }
        const httpHits = text.match(/http:\/\/(?!(?:schemas\.android\.com|www\.w3\.org|ns\.adobe\.com|localhost|127\.0\.0\.1))[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s"'<>]{0,40})?/g);
        if (httpHits) {
          for (const url of httpHits.slice(0, 5)) cleartextUrls.add(url);
        }
      } catch {
        // Skip unreadable entry without crashing scanner
      }
    }
  }

  if (dropperFiles.length > 0) {
    findings.push({
      code: 'EMBEDDED_PAYLOAD',
      severity: 'high',
      category: 'dropper',
      title: `Embedded executable/archive files in assets (${dropperFiles.length})`,
      detail: 'Found embedded APK, DEX, JAR, or script files inside assets/ or res/raw/.',
      evidence: dropperFiles.slice(0, 5).join(', '),
    });
  }

  if (cleartextUrls.size > 0) {
    findings.push({
      code: 'CLEARTEXT_HTTP_ENDPOINTS',
      severity: 'low',
      category: 'static_api',
      title: 'Cleartext HTTP URLs detected in package',
      detail: `Found ${cleartextUrls.size} non-HTTPS endpoint reference(s). Prefer HTTPS for transport security.`,
      evidence: Array.from(cleartextUrls).slice(0, 3).join(', '),
    });
  }

  // Permission risk assessment
  for (const perm of inspection.permissions) {
    const info = DANGEROUS_PERMISSIONS[perm];
    if (info) {
      findings.push({
        code: `PERM_${perm.split('.').pop()}`,
        severity: info.severity,
        category: 'permissions',
        title: `Sensitive permission: ${perm.split('.').pop()}`,
        detail: info.note,
        evidence: perm,
      });
    }
  }

  // Signature presence check
  if (!inspection.signingCertificate.available) {
    findings.push({
      code: 'NO_V1_SIGNATURE',
      severity: inspection.buildToolsStatus.apksignerAvailable ? 'high' : 'medium',
      category: 'signature',
      title: 'No v1 META-INF certificate extracted',
      detail: inspection.signingCertificate.note,
    });
  }

  // Check if APK lacks AndroidManifest.xml and isn't an XAPK with manifest.json
  if (!inspection.hasAndroidManifest && inspection.splitApks.length === 0 && !entries.some((e) => e.entryName === 'manifest.json')) {
    findings.push({
      code: 'MISSING_MANIFEST',
      severity: 'high',
      category: 'integrity',
      title: 'No AndroidManifest.xml or XAPK manifest.json found',
      detail: 'Valid Android packages must contain either AndroidManifest.xml or an XAPK manifest.json.',
    });
  }

  return findings;
}

export function computeRiskScore(findings: SecurityFinding[]): number {
  let score = 0;
  for (const f of findings) {
    score += SEVERITY_WEIGHT[f.severity];
  }
  return Math.min(100, score);
}

export async function runFullSecurityScan(params: {
  versionId: string;
  scannedBy?: string | null;
  runVirusTotal?: boolean;
}): Promise<SecurityScanReport> {
  const ver = db
    .prepare(
      `SELECT v.*, a.id as app_id, a.name as app_name, a.package_name as app_package_name
       FROM app_versions v
       LEFT JOIN apps a ON a.id = v.app_id
       WHERE v.id = ?`,
    )
    .get(params.versionId) as (Record<string, unknown> & { app_id: string | null; app_name: string | null; app_package_name: string | null }) | undefined;

  if (!ver) {
    throw new Error('App version not found for security scan.');
  }

  const fileRel = String(ver.quarantined ? ver.quarantine_path : ver.file_path || '');
  const baseDir = ver.quarantined ? QUARANTINE_DIR : PACKAGES_DIR;
  if (!fileRel) {
    throw new Error('No package file is attached to this version.');
  }

  const absPath = resolveSafePath(baseDir, fileRel);
  if (!fs.existsSync(absPath)) {
    throw new Error('Package file could not be located on server storage.');
  }

  const buffer = fs.readFileSync(absPath);
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const inspection = inspectPackageBuffer(buffer, fileRel);
  const findings = evaluateStaticFindings({ buffer, filename: fileRel, inspection });

  // 1. Known local malware signature blocklist check
  const knownSig = db
    .prepare(`SELECT id, label, severity, source FROM malware_signatures WHERE LOWER(sha256) = LOWER(?)`)
    .get(sha256) as { id: string; label: string; severity: string; source: string } | undefined;
  if (knownSig) {
    findings.push({
      code: 'KNOWN_MALWARE_SIGNATURE',
      severity: 'critical',
      category: 'malware_signature',
      title: `Matched known malware signature: ${knownSig.label}`,
      detail: `SHA-256 digest matches blocklist entry (${knownSig.source}).`,
      evidence: sha256,
    });
  }

  // 2. Duplicate APK detection across all other versions
  const dupRows = db
    .prepare(
      `SELECT v.id as version_id, v.app_id, a.name as app_name, v.version_name, v.sha256
       FROM app_versions v
       INNER JOIN apps a ON a.id = v.app_id
       WHERE LOWER(v.sha256) = LOWER(?) AND v.id != ?`,
    )
    .all(sha256, params.versionId) as Array<{
    version_id: string;
    app_id: string;
    app_name: string;
    version_name: string;
    sha256: string;
  }>;

  const duplicateMatches = dupRows.map((d) => ({
    versionId: d.version_id,
    appId: d.app_id,
    appName: d.app_name,
    versionName: d.version_name,
    sha256: d.sha256,
  }));

  if (duplicateMatches.length > 0) {
    findings.push({
      code: 'DUPLICATE_APK_HASH',
      severity: 'medium',
      category: 'duplicate',
      title: `Duplicate package digest found (${duplicateMatches.length} match)`,
      detail: `Identical SHA-256 already exists in ${duplicateMatches.map((m) => `${m.appName} v${m.versionName}`).join(', ')}.`,
      evidence: sha256,
    });
  }

  // 3. Signing certificate continuity check against previous versions of same app
  const certFingerprint = inspection.signingCertificate.sha256Fingerprint || '';
  let certContinuity: 'first_release' | 'matched' | 'mismatch' | 'unavailable' = 'unavailable';

  if (ver.app_id) {
    const priorCert = db
      .prepare(
        `SELECT version_name, cert_fingerprint FROM app_versions
         WHERE app_id = ? AND id != ? AND cert_fingerprint != ''
         ORDER BY version_code DESC LIMIT 1`,
      )
      .get(ver.app_id, params.versionId) as { version_name: string; cert_fingerprint: string } | undefined;

    if (!priorCert) {
      certContinuity = certFingerprint ? 'first_release' : 'unavailable';
    } else if (!certFingerprint) {
      certContinuity = 'unavailable';
      findings.push({
        code: 'CERT_CONTINUITY_UNKNOWN',
        severity: 'high',
        category: 'continuity',
        title: 'Signing certificate missing on update',
        detail: `Prior version v${priorCert.version_name} had a verified certificate fingerprint, but this upload has none.`,
      });
    } else if (priorCert.cert_fingerprint.toLowerCase() === certFingerprint.toLowerCase()) {
      certContinuity = 'matched';
    } else {
      certContinuity = 'mismatch';
      findings.push({
        code: 'CERT_CONTINUITY_MISMATCH',
        severity: 'critical',
        category: 'continuity',
        title: 'Signing certificate mismatch (possible modified APK)',
        detail: `Certificate does not match previous release v${priorCert.version_name}. Modified or spoofed APKs are blocked from publishing.`,
        evidence: `${certFingerprint.slice(0, 16)}… vs ${priorCert.cert_fingerprint.slice(0, 16)}…`,
      });
    }
  }

  // 4. VirusTotal v3 lookup (honest status when not configured/pending/error)
  let virusTotal: VirusTotalResult = {
    status: process.env.VIRUSTOTAL_API_KEY?.trim() ? 'pending' : 'not_configured',
    message: process.env.VIRUSTOTAL_API_KEY?.trim()
      ? 'VirusTotal lookup deferred; re-run scan to query VirusTotal.'
      : 'VIRUSTOTAL_API_KEY is not configured on this server. External malware intelligence is unavailable.',
    checkedAt: new Date().toISOString(),
  };

  if (params.runVirusTotal !== false) {
    virusTotal = await lookupVirusTotalHash(sha256);
    if (virusTotal.status === 'flagged') {
      findings.push({
        code: 'VIRUSTOTAL_FLAGGED',
        severity: 'critical',
        category: 'virustotal',
        title: 'VirusTotal flagged malware/suspicious detections',
        detail: virusTotal.message,
        evidence: virusTotal.permalink,
      });
    }
  }

  // 5. Risk score & honest verdict (never show CLEAN unless VirusTotal actually returned clean AND no high/critical findings)
  const riskScore = computeRiskScore(findings);
  const hasCritical = findings.some((f) => f.severity === 'critical');
  const hasHigh = findings.some((f) => f.severity === 'high');
  const hasMedium = findings.some((f) => f.severity === 'medium');

  let verdict: SecurityVerdict = 'static_passed';
  if (hasCritical && (findings.some((f) => f.category === 'malware_signature' || f.category === 'virustotal' || f.code === 'ZIP_SLIP_ENTRY' || f.code === 'ZIP_BOMB_SIZE' || f.code === 'ZIP_BOMB_ENTRIES'))) {
    verdict = 'quarantined';
  } else if (hasCritical || hasHigh || virusTotal.status === 'flagged') {
    verdict = 'flagged';
  } else if (virusTotal.status === 'error') {
    verdict = 'error';
  } else if (virusTotal.status === 'pending') {
    verdict = 'pending';
  } else if (virusTotal.status === 'not_configured') {
    verdict = hasMedium ? 'warning' : 'not_configured';
  } else if (virusTotal.status === 'clean' && !hasMedium) {
    verdict = 'clean';
  } else {
    verdict = 'warning';
  }

  // 6. Automatic malware quarantine (move file out of public packages dir into isolated quarantine dir)
  let quarantined = Boolean(ver.quarantined);
  let quarantinePath = String(ver.quarantine_path || '');
  if (verdict === 'quarantined' && !quarantined) {
    const qFilename = `${path.basename(fileRel)}.quarantined`;
    const qAbs = resolveSafePath(QUARANTINE_DIR, qFilename);
    fs.renameSync(absPath, qAbs);
    quarantined = true;
    quarantinePath = qFilename;
    if (ver.app_id) {
      db.prepare(`UPDATE apps SET status = 'quarantined', rejection_reason = ?, updated_at = ? WHERE id = ?`).run(
        'Automatically quarantined due to critical malware or archive-exploit findings.',
        new Date().toISOString(),
        ver.app_id,
      );
    }
    logAudit({
      actorUserId: params.scannedBy ?? null,
      action: 'security.file_quarantined',
      resourceType: 'version',
      resourceId: params.versionId,
      details: { sha256, riskScore, reason: 'Critical malware/integrity finding' },
    });
  }

  const scanId = newId('scn');
  const scannedAt = new Date().toISOString();
  const reportRef = virusTotal.permalink || `internal://security-scans/${scanId}`;
  const engine = process.env.VIRUSTOTAL_API_KEY?.trim()
    ? 'APPNOVA Static Analyzer v2 + VirusTotal API v3'
    : 'APPNOVA Static Analyzer v2 (VirusTotal not configured)';

  const report: SecurityScanReport = {
    scanId,
    versionId: params.versionId,
    appId: ver.app_id,
    engine,
    verdict,
    riskScore,
    sha256,
    fileSizeBytes: buffer.length,
    validArchive: inspection.validArchive,
    certFingerprint,
    certContinuity,
    duplicateMatches,
    findings,
    virusTotal,
    quarantined,
    quarantinePath,
    reportRef,
    scannedAt,
  };

  db.prepare(
    `INSERT INTO security_scans (
      id, version_id, app_id, engine, verdict, risk_score, sha256, cert_fingerprint,
      cert_continuity, duplicate_matches_json, findings_json, virustotal_json,
      quarantined, report_ref, scanned_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    scanId,
    params.versionId,
    ver.app_id,
    engine,
    verdict,
    riskScore,
    sha256,
    certFingerprint,
    certContinuity,
    JSON.stringify(duplicateMatches),
    JSON.stringify(findings),
    JSON.stringify(virusTotal),
    quarantined ? 1 : 0,
    reportRef,
    params.scannedBy ?? null,
    scannedAt,
  );

  db.prepare(
    `UPDATE app_versions SET
      sha256 = ?,
      file_size_bytes = ?,
      supported_android = ?,
      abis_json = ?,
      permissions_json = ?,
      native_libs_json = ?,
      split_apks_json = ?,
      framework_detected = ?,
      signing_cert_json = ?,
      cert_fingerprint = ?,
      cert_continuity_status = ?,
      duplicate_of_version_id = ?,
      extraction_metadata_json = ?,
      scan_status = ?,
      risk_score = ?,
      scan_report_json = ?,
      quarantined = ?,
      quarantine_path = ?
     WHERE id = ?`,
  ).run(
    sha256,
    inspection.fileSizeBytes,
    inspection.supportedAndroid,
    JSON.stringify(inspection.cpuArchitectures),
    JSON.stringify(inspection.permissions),
    JSON.stringify(inspection.nativeLibraries),
    JSON.stringify(inspection.splitApks),
    inspection.frameworkDetected,
    JSON.stringify(inspection.signingCertificate),
    certFingerprint,
    certContinuity,
    duplicateMatches[0]?.versionId ?? null,
    JSON.stringify(inspection),
    verdict,
    riskScore,
    JSON.stringify(report),
    quarantined ? 1 : 0,
    quarantinePath,
    params.versionId,
  );

  logAudit({
    actorUserId: params.scannedBy ?? null,
    action: 'security.scan_completed',
    resourceType: 'version',
    resourceId: params.versionId,
    details: { scanId, verdict, riskScore, findingsCount: findings.length, quarantined },
  });

  return report;
}

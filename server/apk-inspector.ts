import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import AdmZip from 'adm-zip';

export interface SigningCertInfo {
  available: boolean;
  entryName?: string;
  subject?: string;
  issuer?: string;
  sha256Fingerprint?: string;
  note: string;
}

export interface ApkInspectionResult {
  validArchive: boolean;
  format: 'APK' | 'XAPK';
  fileSizeBytes: number;
  sha256: string;
  appName: string | null;
  packageName: string | null;
  versionName: string | null;
  versionCode: number | null;
  minSdk: number | null;
  targetSdk: number | null;
  supportedAndroid: string;
  cpuArchitectures: string[];
  permissions: string[];
  launchActivity: string | null;
  activities: string[];
  services: string[];
  receivers: string[];
  providers: string[];
  nativeLibraries: string[];
  splitApks: Array<{ name: string; sizeBytes: number }>;
  frameworkDetected: string;
  dexCount: number;
  hasAndroidManifest: boolean;
  resourcesArscPresent: boolean;
  adaptiveIconDetected: boolean;
  legacyIconDetected: boolean;
  embeddedAssetsCount: number;
  signingCertificate: SigningCertInfo;
  buildToolsStatus: {
    aapt2Available: boolean;
    apksignerAvailable: boolean;
    opensslAvailable: boolean;
  };
  unavailableFields: string[];
  entriesPreview: string[];
}

const SDK_TO_ANDROID: Record<number, string> = {
  21: 'Android 5.0 (Lollipop)',
  22: 'Android 5.1 (Lollipop)',
  23: 'Android 6.0 (Marshmallow)',
  24: 'Android 7.0 (Nougat)',
  25: 'Android 7.1 (Nougat)',
  26: 'Android 8.0 (Oreo)',
  27: 'Android 8.1 (Oreo)',
  28: 'Android 9.0 (Pie)',
  29: 'Android 10',
  30: 'Android 11',
  31: 'Android 12',
  32: 'Android 12L',
  33: 'Android 13',
  34: 'Android 14',
  35: 'Android 15',
  36: 'Android 16',
};

export function sdkToAndroidLabel(minSdk: number | null, targetSdk: number | null): string {
  if (!minSdk && !targetSdk) return 'Unavailable (requires aapt2 to decode binary manifest)';
  const minLabel = minSdk ? SDK_TO_ANDROID[minSdk] || `API ${minSdk}` : 'Unknown';
  const targetLabel = targetSdk ? SDK_TO_ANDROID[targetSdk] || `API ${targetSdk}` : 'Unknown';
  return `${minLabel}+ (target ${targetLabel})`;
}

export function detectFrameworkFromEntries(entryNames: string[]): string {
  const lower = entryNames.map((n) => n.toLowerCase());
  if (lower.some((n) => n.includes('libflutter.so'))) return 'Flutter';
  if (lower.some((n) => n.includes('libreactnativejni.so') || n.endsWith('assets/index.android.bundle'))) {
    return 'React Native';
  }
  if (lower.some((n) => n.includes('libunity.so') || n.includes('assets/bin/data/'))) return 'Unity';
  if (lower.some((n) => n.includes('libgodot_android.so'))) return 'Godot';
  if (lower.some((n) => n.includes('libxamarin') || n.includes('assemblies/'))) return '.NET / Xamarin';
  if (lower.some((n) => n.startsWith('kotlin/'))) return 'Native Android (Kotlin)';
  if (lower.some((n) => n.includes('androidx'))) return 'Native Android (AndroidX)';
  return 'Unavailable (not detectable from archive entries)';
}

function hasBinary(binName: string): boolean {
  try {
    execFileSync('which', [binName], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function extractSigningCert(zip: AdmZip, entryNames: string[]): SigningCertInfo {
  const certEntry = entryNames.find((n) => /^META-INF\/[^/]+\.(RSA|DSA|EC)$/i.test(n));
  if (!certEntry) {
    return {
      available: false,
      note: 'No v1 META-INF signature block found (APK may use v2/v3 signing which requires apksigner).',
    };
  }
  const opensslAvailable = hasBinary('openssl');
  if (!opensslAvailable) {
    return {
      available: false,
      entryName: certEntry,
      note: 'Signature entry found, but openssl/apksigner is unavailable on this host.',
    };
  }
  try {
    const rawDer = zip.getEntry(certEntry)?.getData();
    if (!rawDer) {
      return { available: false, entryName: certEntry, note: 'Unable to read certificate entry bytes.' };
    }
    const output = execFileSync(
      'openssl',
      ['pkcs7', '-inform', 'DER', '-print_certs', '-text', '-noout'],
      { input: rawDer, encoding: 'utf8', maxBuffer: 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const subjectMatch = output.match(/Subject:\s*(.+)/);
    const issuerMatch = output.match(/Issuer:\s*(.+)/);
    const fp = crypto.createHash('sha256').update(rawDer).digest('hex');
    return {
      available: true,
      entryName: certEntry,
      subject: subjectMatch?.[1]?.trim() || 'Unknown',
      issuer: issuerMatch?.[1]?.trim() || 'Unknown',
      sha256Fingerprint: fp,
      note: 'Extracted from META-INF PKCS#7 certificate via openssl (v2/v3 verification still requires apksigner).',
    };
  } catch {
    return {
      available: false,
      entryName: certEntry,
      note: 'Signature file could not be parsed via openssl pkcs7.',
    };
  }
}

export function inspectPackageBuffer(buffer: Buffer, originalFilename: string): ApkInspectionResult {
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const fileSizeBytes = buffer.length;
  const isXapkExt = originalFilename.toLowerCase().endsWith('.xapk');
  const buildToolsStatus = {
    aapt2Available: hasBinary('aapt2'),
    apksignerAvailable: hasBinary('apksigner'),
    opensslAvailable: hasBinary('openssl'),
  };

  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    return {
      validArchive: false,
      format: isXapkExt ? 'XAPK' : 'APK',
      fileSizeBytes,
      sha256,
      appName: null,
      packageName: null,
      versionName: null,
      versionCode: null,
      minSdk: null,
      targetSdk: null,
      supportedAndroid: 'Unavailable (not a valid ZIP/APK/XAPK archive)',
      cpuArchitectures: [],
      permissions: [],
      launchActivity: null,
      activities: [],
      services: [],
      receivers: [],
      providers: [],
      nativeLibraries: [],
      splitApks: [],
      frameworkDetected: 'Unavailable',
      dexCount: 0,
      hasAndroidManifest: false,
      resourcesArscPresent: false,
      adaptiveIconDetected: false,
      legacyIconDetected: false,
      embeddedAssetsCount: 0,
      signingCertificate: { available: false, note: 'Archive could not be opened.' },
      buildToolsStatus,
      unavailableFields: ['all manifest fields (invalid archive)'],
      entriesPreview: [],
    };
  }

  const entries = zip.getEntries();
  const entryNames = entries.filter((e) => !e.isDirectory).map((e) => e.entryName);
  const splitApks = entries
    .filter((e) => !e.isDirectory && e.entryName.toLowerCase().endsWith('.apk'))
    .map((e) => ({ name: e.entryName, sizeBytes: e.header.size || e.getData().length }));

  const detectedFormat: 'APK' | 'XAPK' =
    isXapkExt || splitApks.length > 0 || entryNames.includes('manifest.json') ? 'XAPK' : 'APK';

  const abisSet = new Set<string>();
  const nativeLibraries: string[] = [];
  let dexCount = 0;
  let embeddedAssetsCount = 0;
  let adaptiveIconDetected = false;
  let legacyIconDetected = false;

  for (const name of entryNames) {
    const libMatch = name.match(/^lib\/([^/]+)\/(.+\.so)$/);
    if (libMatch) {
      abisSet.add(libMatch[1]);
      nativeLibraries.push(`${libMatch[1]}/${libMatch[2]}`);
    }
    if (/^classes\d*\.dex$/i.test(name)) dexCount += 1;
    if (name.startsWith('assets/')) embeddedAssetsCount += 1;
    if (/res\/mipmap-anydpi-v26\/.*\.xml$/i.test(name)) adaptiveIconDetected = true;
    if (/res\/mipmap-.*\/ic_launcher.*\.(png|webp)$/i.test(name)) legacyIconDetected = true;
  }

  // Also inspect nested split APKs inside XAPK for ABIs & libs if top level has none
  if (detectedFormat === 'XAPK' && splitApks.length > 0 && nativeLibraries.length === 0) {
    for (const split of splitApks.slice(0, 6)) {
      const abiHint = split.name.match(/(arm64_v8a|arm64-v8a|armeabi_v7a|armeabi-v7a|x86_64|x86)/i);
      if (abiHint) {
        abisSet.add(abiHint[1].replace('_', '-'));
      }
    }
  }

  let appName: string | null = null;
  let packageName: string | null = null;
  let versionName: string | null = null;
  let versionCode: number | null = null;
  let minSdk: number | null = null;
  let targetSdk: number | null = null;
  let permissions: string[] = [];

  // Parse XAPK manifest.json if present (real structured JSON inside XAPK bundles)
  const manifestJsonEntry = zip.getEntry('manifest.json');
  if (manifestJsonEntry) {
    try {
      const parsed = JSON.parse(manifestJsonEntry.getData().toString('utf8')) as Record<string, unknown>;
      if (typeof parsed.name === 'string') appName = parsed.name;
      if (typeof parsed.package_name === 'string') packageName = parsed.package_name;
      if (typeof parsed.version_name === 'string') versionName = parsed.version_name;
      if (parsed.version_code !== undefined) {
        const parsedCode = Number(parsed.version_code);
        if (Number.isFinite(parsedCode)) versionCode = parsedCode;
      }
      if (parsed.min_sdk_version !== undefined) {
        const parsedMin = Number(parsed.min_sdk_version);
        if (Number.isFinite(parsedMin)) minSdk = parsedMin;
      }
      if (parsed.target_sdk_version !== undefined) {
        const parsedTarget = Number(parsed.target_sdk_version);
        if (Number.isFinite(parsedTarget)) targetSdk = parsedTarget;
      }
      if (Array.isArray(parsed.permissions)) {
        permissions = parsed.permissions.filter((p): p is string => typeof p === 'string').slice(0, 120);
      }
    } catch {
      // Malformed manifest.json — leave fields null rather than guessing
    }
  }

  const hasAndroidManifest = entryNames.includes('AndroidManifest.xml');
  const resourcesArscPresent = entryNames.includes('resources.arsc');
  const signingCertificate = extractSigningCert(zip, entryNames);
  const frameworkDetected = detectFrameworkFromEntries(entryNames);

  const unavailableFields: string[] = [];
  if (!appName) unavailableFields.push('application name (requires aapt2 or XAPK manifest.json)');
  if (!packageName) unavailableFields.push('package name (requires aapt2 or XAPK manifest.json)');
  if (!versionName) unavailableFields.push('version name (requires aapt2 or XAPK manifest.json)');
  if (versionCode === null) unavailableFields.push('version code (requires aapt2 or XAPK manifest.json)');
  if (minSdk === null) unavailableFields.push('minimum SDK (requires aapt2 or XAPK manifest.json)');
  if (targetSdk === null) unavailableFields.push('target SDK (requires aapt2 or XAPK manifest.json)');
  if (permissions.length === 0) unavailableFields.push('permissions list (requires aapt2 or XAPK manifest.json)');
  unavailableFields.push('launch activity, activities, services, receivers, providers (requires aapt2)');
  if (!buildToolsStatus.apksignerAvailable) {
    unavailableFields.push('APK Signature Scheme v2/v3/v4 cryptographic verification (requires apksigner)');
  }

  return {
    validArchive: true,
    format: detectedFormat,
    fileSizeBytes,
    sha256,
    appName,
    packageName,
    versionName,
    versionCode,
    minSdk,
    targetSdk,
    supportedAndroid: sdkToAndroidLabel(minSdk, targetSdk),
    cpuArchitectures: Array.from(abisSet).sort(),
    permissions,
    launchActivity: null,
    activities: [],
    services: [],
    receivers: [],
    providers: [],
    nativeLibraries: nativeLibraries.slice(0, 80),
    splitApks,
    frameworkDetected,
    dexCount,
    hasAndroidManifest,
    resourcesArscPresent,
    adaptiveIconDetected,
    legacyIconDetected,
    embeddedAssetsCount,
    signingCertificate,
    buildToolsStatus,
    unavailableFields,
    entriesPreview: entryNames.slice(0, 40),
  };
}

export function inspectPackageFile(filePath: string, originalFilename: string): ApkInspectionResult {
  const buf = fs.readFileSync(filePath);
  return inspectPackageBuffer(buf, originalFilename);
}

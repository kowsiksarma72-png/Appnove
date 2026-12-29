export const APP_CATEGORIES = [
  'Education',
  'Entertainment',
  'Social Media',
  'Business',
  'Productivity',
  'Photography',
  'Music',
  'Video',
  'Tools',
  'Security',
  'Lifestyle',
  'Games',
] as const;

export type AppCategory = (typeof APP_CATEGORIES)[number];

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatCompactNumber(num: number): string {
  if (!Number.isFinite(num) || num < 0) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(Math.round(num));
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return 'Unavailable';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unavailable';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function detectVisitorAndroidHint(userAgent: string): {
  isAndroid: boolean;
  label: string;
  estimatedSdk: number | null;
} {
  const match = userAgent.match(/Android\s+(\d+)(?:\.(\d+))?/i);
  if (!match) {
    return {
      isAndroid: false,
      label: 'Desktop / Non-Android browser (APK/XAPK files download for sideloading)',
      estimatedSdk: null,
    };
  }
  const major = Number(match[1]);
  const map: Record<number, number> = {
    7: 24,
    8: 26,
    9: 28,
    10: 29,
    11: 30,
    12: 31,
    13: 33,
    14: 34,
    15: 35,
    16: 36,
  };
  const estimatedSdk = map[major] ?? null;
  return {
    isAndroid: true,
    label: `Android ${major}${estimatedSdk ? ` (API ${estimatedSdk})` : ''}`,
    estimatedSdk,
  };
}

export function isCompatibleWithSdk(minSdk: number | null | undefined, deviceSdk: number | null): 'compatible' | 'incompatible' | 'unknown' {
  if (!minSdk || !deviceSdk) return 'unknown';
  return deviceSdk >= minSdk ? 'compatible' : 'incompatible';
}

export function compareVersionCodes(currentCode: number | null, incomingCode: number | null): {
  status: 'upgrade' | 'same' | 'downgrade' | 'unknown';
  message: string;
} {
  if (currentCode === null || incomingCode === null) {
    return { status: 'unknown', message: 'Version code unavailable for comparison.' };
  }
  if (incomingCode > currentCode) {
    return { status: 'upgrade', message: `Upgrade detected (${currentCode} → ${incomingCode}).` };
  }
  if (incomingCode === currentCode) {
    return { status: 'same', message: `Duplicate version code (${incomingCode}) already exists.` };
  }
  return { status: 'downgrade', message: `Downgrade warning (${incomingCode} is lower than ${currentCode}).` };
}

export function scanStatusLabel(status: string): string {
  switch (status) {
    case 'clean':
      return 'Clean (Static + VirusTotal)';
    case 'static_passed':
      return 'Static Checks Passed (VT Pending / Unconfigured)';
    case 'warning':
      return 'Review Warning (Static Findings)';
    case 'flagged':
      return 'Flagged (Security Risk)';
    case 'quarantined':
      return 'Quarantined (Blocked)';
    case 'pending':
      return 'Scan Pending';
    case 'error':
      return 'Scan Error';
    default:
      return 'Scan Not Configured';
  }
}

export function safeHref(url: string | null | undefined): string {
  if (!url) return '#';
  const trimmed = url.trim();
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : '#';
  } catch {
    return '#';
  }
}

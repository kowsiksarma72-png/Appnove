export interface PublicUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string;
  role: 'user' | 'developer' | 'admin';
  adminRole?: string;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  companyName: string;
  website: string;
  kycStatus: string;
  kycNotes?: string;
  bio: string;
  suspended: boolean;
  banned?: boolean;
  createdAt: string;
}

export interface AppSummary {
  id: string;
  slug: string;
  packageName: string;
  name: string;
  appType: 'app' | 'game';
  category: string;
  subcategory: string;
  developerId: string | null;
  developerName: string;
  shortDescription: string;
  longDescription: string;
  iconUrl: string;
  bannerUrl: string;
  promoVideoUrl: string;
  screenshots: string[];
  tags: string[];
  keywords: string[];
  seoTitle: string;
  seoDescription: string;
  privacyUrl: string;
  supportEmail: string;
  websiteUrl: string;
  ageRating: string;
  contentDeclaration: string;
  termsAccepted?: boolean;
  status: string;
  rejectionReason: string;
  featured: boolean;
  editorsChoice: boolean;
  recommendedFlag?: boolean;
  trendingScore: number;
  ratingAvg: number;
  ratingCount: number;
  downloadCount: number;
  uniqueDownloadCount: number;
  viewCount: number;
  aiDraftFlag: boolean;
  latestVersionId: string | null;
  versionName: string | null;
  versionCode: number | null;
  format: string;
  fileSizeBytes: number;
  minSdk: number | null;
  targetSdk: number | null;
  supportedAndroid: string;
  scanStatus: string;
  riskScore?: number;
  quarantined?: boolean;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface AppVersion {
  id: string;
  appId: string;
  versionName: string;
  versionCode: number;
  format: string;
  fileSizeBytes: number;
  sha256: string;
  minSdk: number | null;
  targetSdk: number | null;
  supportedAndroid: string;
  abis: string[];
  permissions: string[];
  launchActivity: string | null;
  activities: string[];
  services: string[];
  receivers: string[];
  providers: string[];
  nativeLibs: string[];
  splitApks: Array<{ name: string; sizeBytes: number }>;
  frameworkDetected: string;
  signingCertificate: Record<string, unknown>;
  certFingerprint?: string;
  certContinuityStatus?: string;
  duplicateOfVersionId?: string | null;
  quarantined?: boolean;
  releaseNotes: string;
  extractionMetadata: Record<string, unknown>;
  scanStatus: string;
  riskScore?: number;
  scanReport: Record<string, unknown>;
  downloadCount: number;
  isActive: boolean;
  createdAt: string;
}

export interface AppMirror {
  id: string;
  label: string;
  region: string;
  url: string;
  protocol: string;
}

export interface AppReview {
  id: string;
  userName: string;
  rating: number;
  title: string;
  body: string;
  helpfulCount: number;
  createdAt: string;
}

export interface NewsArticle {
  id: string;
  slug: string;
  title: string;
  category: string;
  summary: string;
  body: string;
  author: string;
  readTimeMin: number;
  publishedAt: string;
}

export interface HomeData {
  featured: AppSummary[];
  trending: AppSummary[];
  popular: AppSummary[];
  topDownloaded: AppSummary[];
  latest: AppSummary[];
  recentlyUpdated: AppSummary[];
  popularGames: AppSummary[];
  trendingGames: AppSummary[];
  newGames: AppSummary[];
  recommended: AppSummary[];
  editorsChoice: AppSummary[];
  mostRated: AppSummary[];
  categories: Array<{ name: string; count: number }>;
  collections: Array<{ id: string; slug: string; title: string; subtitle: string; apps: AppSummary[] }>;
  news: NewsArticle[];
  popularDevelopers: Array<{ name: string; appCount: number; downloads: number; avgRating: number }>;
  stats: {
    publishedApps: number;
    publishedGames: number;
    totalDownloads: number;
    totalReviews: number;
    verifiedDevelopers: number;
  };
  ads: Array<{ id: string; title: string; subtitle: string; placement: string; targetUrl: string; ctaLabel: string }>;
}

export interface ApkInspectionReport {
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
  nativeLibraries: string[];
  splitApks: Array<{ name: string; sizeBytes: number }>;
  frameworkDetected: string;
  dexCount: number;
  hasAndroidManifest: boolean;
  resourcesArscPresent: boolean;
  adaptiveIconDetected: boolean;
  legacyIconDetected: boolean;
  embeddedAssetsCount: number;
  signingCertificate: {
    available: boolean;
    entryName?: string;
    subject?: string;
    issuer?: string;
    sha256Fingerprint?: string;
    note: string;
  };
  buildToolsStatus: {
    aapt2Available: boolean;
    apksignerAvailable: boolean;
    opensslAvailable: boolean;
  };
  unavailableFields: string[];
  entriesPreview: string[];
}

export type AppViewRoute =
  | { page: 'home' }
  | { page: 'discover'; type?: 'app' | 'game'; category?: string; query?: string }
  | { page: 'app'; slug: string }
  | { page: 'user' }
  | { page: 'developer' }
  | { page: 'admin' }
  | { page: 'automation' }
  | {
      page: 'info';
      section:
        | 'about'
        | 'contact'
        | 'privacy'
        | 'terms'
        | 'copyright'
        | 'cookies'
        | 'docs'
        | 'guidelines'
        | 'faq'
        | 'news'
        | 'dmca'
        | 'feedback';
    }
  | { page: 'notfound' };

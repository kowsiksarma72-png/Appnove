import { GoogleGenAI } from '@google/genai';
import os from 'node:os';

export interface ListingDraftInput {
  appName: string;
  packageName: string;
  appType: 'app' | 'game';
  categoryHint?: string;
  versionName?: string;
  permissions?: string[];
  developerNotes?: string;
}

export interface ListingDraftOutput {
  shortDescription: string;
  longDescription: string;
  suggestedCategory: string;
  suggestedSubcategory: string;
  keywords: string[];
  tags: string[];
  seoTitle: string;
  seoDescription: string;
  missingFieldReport: string[];
  isAiDraft: true;
  generatedWithModel: string;
}

const AVAILABLE_CATEGORIES = [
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
];

function createGeminiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export async function generateListingDraft(input: ListingDraftInput): Promise<ListingDraftOutput> {
  const ai = createGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to generate AI drafts.');
  }

  const prompt = [
    'Generate a truthful, grounded Android marketplace listing DRAFT strictly from the provided package metadata and developer notes.',
    'Do not invent benchmark numbers, user counts, awards, or unverified features.',
    `App Name: ${input.appName || 'Untitled'}`,
    `Package Name: ${input.packageName || 'Not extracted yet'}`,
    `Type: ${input.appType}`,
    `Category Hint: ${input.categoryHint || 'None'}`,
    `Version: ${input.versionName || 'Unavailable'}`,
    `Permissions: ${input.permissions && input.permissions.length > 0 ? input.permissions.slice(0, 20).join(', ') : 'Unavailable'}`,
    `Developer Notes: ${input.developerNotes || 'None provided'}`,
    `Allowed Categories: ${AVAILABLE_CATEGORIES.join(', ')}`,
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    system_instruction:
      'You are a careful Android marketplace editor. Produce accurate, concise draft copy and flag every missing field the developer must still fill manually before publishing (privacy policy URL, support email, website URL, age rating, content declaration, screenshots, etc.).',
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          shortDescription: { type: 'string', description: 'Under 140 characters summary draft.' },
          longDescription: { type: 'string', description: '2-3 clear paragraphs describing the app.' },
          suggestedCategory: { type: 'string', description: 'One category from the allowed categories list.' },
          suggestedSubcategory: { type: 'string', description: 'Concise subcategory label.' },
          keywords: { type: 'array', items: { type: 'string' }, description: '6-10 search keywords.' },
          tags: { type: 'array', items: { type: 'string' }, description: '4-6 concise tags.' },
          seoTitle: { type: 'string', description: 'SEO page title under 65 characters.' },
          seoDescription: { type: 'string', description: 'SEO meta description under 160 characters.' },
          missingFieldReport: {
            type: 'array',
            items: { type: 'string' },
            description: 'Specific fields the developer still needs to supply manually before submission.',
          },
        },
        required: [
          'shortDescription',
          'longDescription',
          'suggestedCategory',
          'suggestedSubcategory',
          'keywords',
          'tags',
          'seoTitle',
          'seoDescription',
          'missingFieldReport',
        ],
      },
    },
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('Gemini returned an empty response for the listing draft.');
  }
  const parsed = JSON.parse(text) as Omit<ListingDraftOutput, 'isAiDraft' | 'generatedWithModel'>;
  return {
    ...parsed,
    suggestedCategory: AVAILABLE_CATEGORIES.includes(parsed.suggestedCategory)
      ? parsed.suggestedCategory
      : input.appType === 'game'
        ? 'Games'
        : 'Tools',
    isAiDraft: true,
    generatedWithModel: 'gemini-helium',
  };
}

export interface RecommendationCandidate {
  id: string;
  slug: string;
  name: string;
  category: string;
  appType: 'app' | 'game';
  shortDescription: string;
  tags: string[];
}

export interface AiRecommendationResult {
  usedAi: boolean;
  model: string;
  recommendations: Array<{ slug: string; reason: string }>;
  note: string;
}

export async function generateAiRecommendations(params: {
  catalog: RecommendationCandidate[];
  context: {
    mode: 'personalized' | 'similar' | 'alternatives' | 'games';
    currentAppName?: string;
    currentCategory?: string;
    userCategories?: string[];
  };
}): Promise<AiRecommendationResult> {
  if (params.catalog.length === 0) {
    return {
      usedAi: false,
      model: 'none',
      recommendations: [],
      note: 'No published apps are currently in the catalog to recommend.',
    };
  }

  const ai = createGeminiClient();
  if (!ai) {
    // Grounded metadata-only fallback (no fabricated metrics or fake apps)
    const preferred = new Set((params.context.userCategories || []).concat(params.context.currentCategory ? [params.context.currentCategory] : []));
    const ranked = [...params.catalog]
      .sort((a, b) => Number(preferred.has(b.category)) - Number(preferred.has(a.category)))
      .slice(0, 4);
    return {
      usedAi: false,
      model: 'metadata-matcher',
      recommendations: ranked.map((c) => ({
        slug: c.slug,
        reason: preferred.has(c.category) ? `Matches ${c.category} category interest.` : 'Published catalog release.',
      })),
      note: 'GEMINI_API_KEY not configured — using metadata category matching only.',
    };
  }

  try {
    const allowedSlugs = params.catalog.map((c) => c.slug);
    const prompt = [
      `Recommend up to 4 real Android apps strictly from the provided JSON catalog for mode "${params.context.mode}".`,
      'ONLY return slugs that appear verbatim in the catalog. Never invent apps, ratings, or download stats.',
      params.context.currentAppName ? `Anchor App: ${params.context.currentAppName} (${params.context.currentCategory || ''})` : '',
      params.context.userCategories?.length ? `User Preferred Categories: ${params.context.userCategories.join(', ')}` : '',
      `Catalog:\n${JSON.stringify(params.catalog.slice(0, 40))}`,
    ]
      .filter(Boolean)
      .join('\n');

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: prompt,
      system_instruction: 'Return grounded, concise app recommendation reasons strictly matching slugs from the provided catalog.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            recommendations: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  slug: { type: 'string' },
                  reason: { type: 'string', description: 'Under 100 chars plain factual reason.' },
                },
                required: ['slug', 'reason'],
              },
            },
          },
          required: ['recommendations'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text || '{}') as {
      recommendations?: Array<{ slug: string; reason: string }>;
    };
    const safeRecs = (parsed.recommendations || []).filter((r) => allowedSlugs.includes(r.slug)).slice(0, 4);
    return {
      usedAi: true,
      model: 'gemini-helium',
      recommendations: safeRecs,
      note: 'Generated with Gemini strictly from live published catalog metadata.',
    };
  } catch (err) {
    return {
      usedAi: false,
      model: 'metadata-fallback',
      recommendations: params.catalog.slice(0, 4).map((c) => ({ slug: c.slug, reason: `Published in ${c.category}.` })),
      note: err instanceof Error ? `AI ranking unavailable: ${err.message}` : 'AI ranking unavailable.',
    };
  }
}

export interface VirusTotalResult {
  status: 'not_configured' | 'clean' | 'flagged' | 'pending' | 'error';
  message: string;
  stats?: {
    harmless: number;
    malicious: number;
    suspicious: number;
    undetected: number;
  };
  permalink?: string;
  checkedAt: string;
}

export async function lookupVirusTotalHash(sha256: string): Promise<VirusTotalResult> {
  const checkedAt = new Date().toISOString();
  const apiKey = process.env.VIRUSTOTAL_API_KEY?.trim();
  if (!apiKey) {
    return {
      status: 'not_configured',
      message: 'VirusTotal API key is not configured on the server. Scan result is unavailable.',
      checkedAt,
    };
  }
  if (!/^[a-f0-9]{64}$/i.test(sha256)) {
    return {
      status: 'error',
      message: 'Invalid SHA-256 hash format for VirusTotal lookup.',
      checkedAt,
    };
  }

  try {
    const resp = await fetch(`https://www.virustotal.com/api/v3/files/${encodeURIComponent(sha256)}`, {
      headers: { 'x-apikey': apiKey, Accept: 'application/json' },
    });
    if (resp.status === 404) {
      return {
        status: 'pending',
        message: 'Hash has not been analyzed by VirusTotal yet. Upload package directly to VirusTotal or retry after submission.',
        checkedAt,
      };
    }
    if (!resp.ok) {
      return {
        status: 'error',
        message: `VirusTotal API returned HTTP ${resp.status}.`,
        checkedAt,
      };
    }
    const data = (await resp.json()) as {
      data?: {
        attributes?: {
          last_analysis_stats?: {
            harmless?: number;
            malicious?: number;
            suspicious?: number;
            undetected?: number;
          };
        };
      };
    };
    const stats = data.data?.attributes?.last_analysis_stats;
    if (!stats) {
      return { status: 'pending', message: 'Analysis stats not yet available from VirusTotal.', checkedAt };
    }
    const malicious = stats.malicious ?? 0;
    const suspicious = stats.suspicious ?? 0;
    return {
      status: malicious > 0 || suspicious > 0 ? 'flagged' : 'clean',
      message:
        malicious > 0 || suspicious > 0
          ? `VirusTotal flagged ${malicious} malicious and ${suspicious} suspicious detections.`
          : `VirusTotal returned 0 malicious/suspicious detections across ${Object.values(stats).reduce((a, b) => a + (b ?? 0), 0)} engines.`,
      stats: {
        harmless: stats.harmless ?? 0,
        malicious,
        suspicious,
        undetected: stats.undetected ?? 0,
      },
      permalink: `https://www.virustotal.com/gui/file/${sha256}`,
      checkedAt,
    };
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? `VirusTotal request failed: ${err.message}` : 'VirusTotal request failed.',
      checkedAt,
    };
  }
}

export function getIntegrationsStatus() {
  const mem = process.memoryUsage();
  return {
    database: {
      provider: 'SQLite (Local Persistent Server Store)',
      connected: true,
      cloudSqlConfigured: Boolean(process.env.SQL_HOST && process.env.SQL_DB_NAME),
      note: process.env.SQL_HOST
        ? 'Cloud SQL environment variables detected.'
        : 'Using persistent relational SQLite database at ./storage/appnova.db. Set Cloud SQL credentials for hosted PostgreSQL migration.',
    },
    authentication: {
      provider: 'Server-Verified Sessions (scrypt + HMAC Bearer + TOTP 2FA)',
      firebaseConfigured: Boolean(process.env.FIREBASE_PROJECT_ID),
      adminPasscodeConfigured: Boolean(process.env.ADMIN_PASSCODE?.trim()),
    },
    gemini: {
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      model: 'gemini-helium',
    },
    virusTotal: {
      configured: Boolean(process.env.VIRUSTOTAL_API_KEY?.trim()),
    },
    storage: {
      provider: process.env.GCS_BUCKET_NAME ? 'Google Cloud Storage' : 'Local Confined Server Storage',
      gcsBucketConfigured: Boolean(process.env.GCS_BUCKET_NAME?.trim()),
      quarantineIsolated: true,
    },
    buildTools: {
      note: 'Pure-JS ZIP/XAPK/SHA-256 static security analysis and OpenSSL PKCS#7 certificate parsing active. aapt2 and apksigner require Android SDK Build Tools on the worker host.',
    },
    runtime: {
      nodeVersion: process.version,
      uptimeSeconds: Math.floor(process.uptime()),
      rssMb: Math.round(mem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
      freeMemMb: Math.round(os.freemem() / (1024 * 1024)),
      cpuCount: os.cpus().length,
      loadAvg: os.loadavg().map((n) => Math.round(n * 100) / 100),
    },
  };
}

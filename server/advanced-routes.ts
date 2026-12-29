import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response, RequestHandler } from 'express';
import { z } from 'zod';
import {
  db,
  EVIDENCE_DIR,
  newId,
  logAudit,
  logError,
  getSetting,
  setSetting,
  DEFAULT_MARKETPLACE_SETTINGS,
  type MarketplaceSettings,
} from './db.ts';
import { hashPassword, resolveSafePath, sanitizeFilename, safeExternalUrl, slugify, getClientIp } from './security.ts';
import { TRACEABILITY_MATRIX, TRACEABILITY_NOTE } from './traceability.ts';


interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'user' | 'developer' | 'admin';
  admin_role?: string;
}

type AuthedRequest = Request & { authUser?: AuthUser };

interface RouteDeps {
  requireAuth: RequestHandler;
  requireRole: (...roles: Array<'user' | 'developer' | 'admin'>) => RequestHandler;
  hydrateSession: (req: Request) => AuthUser | null;
}

function safeJson<T>(raw: unknown, fallback: T): T {
  try {
    return typeof raw === 'string' ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function registerAdvancedRoutes(app: Express, deps: RouteDeps): void {
  const { requireAuth, requireRole, hydrateSession } = deps;

  // =========================================================================
  // PUBLIC CONFIG (Theme, Languages, SEO, Ads Toggle)
  // =========================================================================
  app.get('/api/i18n/public-config', (_req, res) => {
    const settings = getSetting<MarketplaceSettings>('marketplace', DEFAULT_MARKETPLACE_SETTINGS);
    const languages = db
      .prepare(`SELECT code, name, native_name, enabled, is_default FROM languages WHERE enabled = 1 ORDER BY is_default DESC, name ASC`)
      .all() as Array<Record<string, unknown>>;
    res.json({
      siteName: settings.siteName,
      defaultTheme: settings.defaultTheme,
      allowThemeOverride: settings.allowThemeOverride,
      defaultLanguage: settings.defaultLanguage,
      defaultCurrency: settings.defaultCurrency,
      timeZone: settings.timeZone,
      adsEnabled: settings.adsEnabled,
      seoSiteTitle: settings.seoSiteTitle,
      seoSiteDescription: settings.seoSiteDescription,
      languages: languages.map((l) => ({
        code: String(l.code),
        name: String(l.name),
        nativeName: String(l.native_name),
        enabled: Boolean(l.enabled),
        isDefault: Boolean(l.is_default),
      })),
    });
  });

  app.get('/api/i18n/translations/:lang', (req, res) => {
    const lang = String(req.params.lang || 'en').replace(/[^a-zA-Z_-]/g, '').slice(0, 12);
    const rows = db.prepare(`SELECT key, value FROM translations WHERE lang_code = ?`).all(lang) as Array<{ key: string; value: string }>;
    const map: Record<string, string> = {};
    for (const r of rows) map[r.key] = r.value;
    res.json({ lang, translations: map });
  });

  app.get('/api/admin/languages', requireRole('admin'), (_req, res) => {
    const languages = db.prepare(`SELECT * FROM languages ORDER BY is_default DESC, name ASC`).all() as Array<Record<string, unknown>>;
    const translations = db.prepare(`SELECT * FROM translations ORDER BY lang_code ASC, key ASC LIMIT 500`).all() as Array<Record<string, unknown>>;
    res.json({
      languages: languages.map((l) => ({
        code: String(l.code),
        name: String(l.name),
        nativeName: String(l.native_name),
        enabled: Boolean(l.enabled),
        isDefault: Boolean(l.is_default),
        createdAt: String(l.created_at),
      })),
      translations: translations.map((t) => ({
        id: String(t.id),
        langCode: String(t.lang_code),
        key: String(t.key),
        value: String(t.value),
        updatedAt: String(t.updated_at),
      })),
    });
  });

  app.post('/api/admin/languages', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        code: z.string().min(2).max(10).regex(/^[a-zA-Z_-]+$/),
        name: z.string().min(2).max(40),
        nativeName: z.string().min(1).max(60),
        enabled: z.boolean().optional().default(true),
        isDefault: z.boolean().optional().default(false),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide valid language code, name, and native name.' });
      return;
    }
    const code = parsed.data.code.toLowerCase();
    if (parsed.data.isDefault) db.prepare(`UPDATE languages SET is_default = 0`).run();
    db.prepare(
      `INSERT INTO languages (code, name, native_name, enabled, is_default, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(code) DO UPDATE SET name = excluded.name, native_name = excluded.native_name, enabled = excluded.enabled, is_default = excluded.is_default`,
    ).run(code, parsed.data.name, parsed.data.nativeName, parsed.data.enabled ? 1 : 0, parsed.data.isDefault ? 1 : 0, new Date().toISOString());
    if (parsed.data.isDefault) {
      const s = getSetting<MarketplaceSettings>('marketplace', DEFAULT_MARKETPLACE_SETTINGS);
      setSetting('marketplace', { ...s, defaultLanguage: code });
    }
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.language_saved', resourceType: 'language', resourceId: code });
    res.status(201).json({ ok: true });
  });

  app.delete('/api/admin/languages/:code', requireRole('admin'), (req: AuthedRequest, res) => {
    const code = String(req.params.code).toLowerCase();
    if (code === 'en') {
      res.status(400).json({ error: 'Base fallback language English (en) cannot be deleted.' });
      return;
    }
    db.prepare(`DELETE FROM translations WHERE lang_code = ?`).run(code);
    db.prepare(`DELETE FROM languages WHERE code = ?`).run(code);
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.language_deleted', resourceType: 'language', resourceId: code });
    res.json({ ok: true });
  });

  app.post('/api/admin/translations', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z.object({ langCode: z.string().min(2).max(10), key: z.string().min(1).max(80), value: z.string().min(1).max(500) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide language code, key, and translated text.' });
      return;
    }
    const langCode = parsed.data.langCode.toLowerCase();
    db.prepare(
      `INSERT INTO translations (id, lang_code, key, value, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(lang_code, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(newId('tr'), langCode, parsed.data.key.trim(), parsed.data.value.trim(), new Date().toISOString());
    res.status(201).json({ ok: true });
  });

  app.delete('/api/admin/translations/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    db.prepare(`DELETE FROM translations WHERE id = ?`).run(String(req.params.id));
    res.json({ ok: true });
  });

  // =========================================================================
  // ADVERTISEMENT SYSTEM
  // =========================================================================
  app.get('/api/ads/active', (req, res) => {
    const settings = getSetting<MarketplaceSettings>('marketplace', DEFAULT_MARKETPLACE_SETTINGS);
    if (!settings.adsEnabled) {
      res.json({ adsEnabled: false, ads: [] });
      return;
    }
    const placement = String(req.query.placement || '').slice(0, 40);
    const nowIso = new Date().toISOString();
    const rows = placement
      ? db
          .prepare(
            `SELECT id, title, subtitle, placement, target_url, cta_label FROM advertisements
             WHERE active = 1 AND placement = ?
               AND (starts_at IS NULL OR starts_at = '' OR starts_at <= ?)
               AND (ends_at IS NULL OR ends_at = '' OR ends_at >= ?)`,
          )
          .all(placement, nowIso, nowIso)
      : db
          .prepare(
            `SELECT id, title, subtitle, placement, target_url, cta_label FROM advertisements
             WHERE active = 1
               AND (starts_at IS NULL OR starts_at = '' OR starts_at <= ?)
               AND (ends_at IS NULL OR ends_at = '' OR ends_at >= ?)`,
          )
          .all(nowIso, nowIso);
    res.json({
      adsEnabled: true,
      ads: (rows as Array<Record<string, unknown>>).map((a) => ({
        id: String(a.id),
        title: String(a.title),
        subtitle: String(a.subtitle),
        placement: String(a.placement),
        targetUrl: String(a.target_url),
        ctaLabel: String(a.cta_label),
      })),
    });
  });

  app.post('/api/ads/:id/impression', (req, res) => {
    db.prepare(`UPDATE advertisements SET impressions = impressions + 1 WHERE id = ? AND active = 1`).run(String(req.params.id));
    res.json({ ok: true });
  });

  app.post('/api/ads/:id/click', (req, res) => {
    db.prepare(`UPDATE advertisements SET clicks = clicks + 1 WHERE id = ? AND active = 1`).run(String(req.params.id));
    res.json({ ok: true });
  });

  app.get('/api/admin/ads', requireRole('admin'), (_req, res) => {
    const rows = db.prepare(`SELECT * FROM advertisements ORDER BY created_at DESC, id DESC`).all() as Array<Record<string, unknown>>;
    const ads = rows.map((a) => {
      const impressions = Number(a.impressions || 0);
      const clicks = Number(a.clicks || 0);
      const cpmCents = Number(a.cpm_cents || 0);
      return {
        id: String(a.id),
        title: String(a.title),
        subtitle: String(a.subtitle || ''),
        placement: String(a.placement),
        targetUrl: String(a.target_url),
        ctaLabel: String(a.cta_label || 'Learn more'),
        active: Boolean(a.active),
        impressions,
        clicks,
        ctr: impressions > 0 ? Math.round((clicks / impressions) * 1000) / 10 : 0,
        cpmCents,
        estimatedRevenueCents: Math.round((impressions / 1000) * cpmCents),
        startsAt: String(a.starts_at || ''),
        endsAt: String(a.ends_at || ''),
      };
    });
    const settings = getSetting<MarketplaceSettings>('marketplace', DEFAULT_MARKETPLACE_SETTINGS);
    res.json({ adsEnabled: settings.adsEnabled, ads });
  });

  app.post('/api/admin/ads', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        title: z.string().min(2).max(120),
        subtitle: z.string().max(240).optional().default(''),
        placement: z.enum(['homepage', 'banner', 'app_page', 'discovery']),
        targetUrl: z.string().min(1).max(300),
        ctaLabel: z.string().max(40).optional().default('Learn more'),
        active: z.boolean().optional().default(true),
        cpmCents: z.number().int().min(0).max(1_000_000).optional().default(0),
        startsAt: z.string().max(40).optional().default(''),
        endsAt: z.string().max(40).optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide valid ad title, placement, and target URL.' });
      return;
    }
    const safeUrl = safeExternalUrl(parsed.data.targetUrl);
    if (!safeUrl) {
      res.status(400).json({ error: 'Target URL must start with https://, http://, or /.' });
      return;
    }
    const id = newId('ad');
    db.prepare(
      `INSERT INTO advertisements (id, title, subtitle, placement, target_url, cta_label, active, impressions, clicks, cpm_cents, starts_at, ends_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)`,
    ).run(
      id,
      parsed.data.title.trim(),
      parsed.data.subtitle.trim(),
      parsed.data.placement,
      safeUrl,
      parsed.data.ctaLabel.trim(),
      parsed.data.active ? 1 : 0,
      parsed.data.cpmCents,
      parsed.data.startsAt || null,
      parsed.data.endsAt || null,
      new Date().toISOString(),
    );
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.ad_created', resourceType: 'advertisement', resourceId: id });
    res.status(201).json({ ok: true, id });
  });

  app.patch('/api/admin/ads/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const existing = db.prepare(`SELECT * FROM advertisements WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Ad not found.' });
      return;
    }
    const parsed = z
      .object({
        title: z.string().min(2).max(120).optional(),
        subtitle: z.string().max(240).optional(),
        placement: z.enum(['homepage', 'banner', 'app_page', 'discovery']).optional(),
        targetUrl: z.string().max(300).optional(),
        active: z.boolean().optional(),
        cpmCents: z.number().int().min(0).max(1_000_000).optional(),
        startsAt: z.string().max(40).optional(),
        endsAt: z.string().max(40).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid ad update.' });
      return;
    }
    const nextUrl = parsed.data.targetUrl !== undefined ? safeExternalUrl(parsed.data.targetUrl) : String(existing.target_url);
    if (!nextUrl) {
      res.status(400).json({ error: 'Invalid target URL.' });
      return;
    }
    db.prepare(
      `UPDATE advertisements SET title = ?, subtitle = ?, placement = ?, target_url = ?, active = ?, cpm_cents = ?, starts_at = ?, ends_at = ? WHERE id = ?`,
    ).run(
      parsed.data.title ?? String(existing.title),
      parsed.data.subtitle ?? String(existing.subtitle || ''),
      parsed.data.placement ?? String(existing.placement),
      nextUrl,
      parsed.data.active !== undefined ? (parsed.data.active ? 1 : 0) : Number(existing.active || 0),
      parsed.data.cpmCents ?? Number(existing.cpm_cents || 0),
      parsed.data.startsAt !== undefined ? parsed.data.startsAt || null : (existing.starts_at as string | null),
      parsed.data.endsAt !== undefined ? parsed.data.endsAt || null : (existing.ends_at as string | null),
      id,
    );
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.ad_updated', resourceType: 'advertisement', resourceId: id });
    res.json({ ok: true });
  });

  app.delete('/api/admin/ads/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    db.prepare(`DELETE FROM advertisements WHERE id = ?`).run(String(req.params.id));
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.ad_deleted', resourceType: 'advertisement', resourceId: String(req.params.id) });
    res.json({ ok: true });
  });

  // =========================================================================
  // PAYMENT & SUBSCRIPTION PLANS (Honest Ledger — No Fake Gateway Charges)
  // =========================================================================
  app.get('/api/plans', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM subscription_plans WHERE active = 1 ORDER BY monthly_price_cents ASC`).all() as Array<Record<string, unknown>>;
    res.json({
      paymentGatewayStatus: process.env.STRIPE_SECRET_KEY || process.env.RAZORPAY_KEY_ID ? 'configured' : 'configuration_required',
      plans: rows.map((p) => ({
        id: String(p.id),
        slug: String(p.slug),
        name: String(p.name),
        description: String(p.description || ''),
        monthlyPriceCents: Number(p.monthly_price_cents || 0),
        currency: String(p.currency || 'USD'),
        maxApps: Number(p.max_apps || 10),
        features: safeJson<string[]>(p.features_json, []),
        active: Boolean(p.active),
      })),
    });
  });

  app.get('/api/dev/billing', requireRole('developer', 'admin'), (req: AuthedRequest, res) => {
    const userId = req.authUser!.id;
    const subscriptions = db.prepare(`SELECT * FROM subscriptions WHERE user_id = ? ORDER BY renewed_at DESC`).all(userId);
    const payments = db.prepare(`SELECT * FROM payments WHERE user_id = ? ORDER BY created_at DESC`).all(userId);
    const refunds = db.prepare(`SELECT * FROM refunds WHERE user_id = ? ORDER BY created_at DESC`).all(userId);
    res.json({
      paymentGatewayStatus: process.env.STRIPE_SECRET_KEY || process.env.RAZORPAY_KEY_ID ? 'configured' : 'configuration_required',
      subscriptions,
      payments,
      refunds,
    });
  });

  app.post('/api/dev/subscriptions/request', requireRole('developer', 'admin'), (req: AuthedRequest, res) => {
    const parsed = z.object({ planId: z.string().min(2).max(80) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Select a valid subscription plan.' });
      return;
    }
    const plan = db.prepare(`SELECT * FROM subscription_plans WHERE id = ? AND active = 1`).get(parsed.data.planId) as Record<string, unknown> | undefined;
    if (!plan) {
      res.status(404).json({ error: 'Subscription plan not found.' });
      return;
    }
    const now = new Date().toISOString();
    const payId = newId('pay');
    const invNo = `INV-${new Date().getFullYear()}-${payId.slice(-6).toUpperCase()}`;
    const gatewayConfigured = Boolean(process.env.STRIPE_SECRET_KEY || process.env.RAZORPAY_KEY_ID);
    const isFree = Number(plan.monthly_price_cents || 0) === 0;
    const status = isFree ? 'paid' : 'pending_gateway';
    db.prepare(
      `INSERT INTO payments (id, user_id, plan_id, amount_cents, currency, status, gateway, invoice_number, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      payId,
      req.authUser!.id,
      String(plan.id),
      Number(plan.monthly_price_cents || 0),
      String(plan.currency || 'USD'),
      status,
      isFree ? 'internal_free' : gatewayConfigured ? 'configured' : 'unconfigured',
      invNo,
      `Developer Plan: ${String(plan.name)}`,
      now,
      now,
    );
    if (isFree) {
      db.prepare(`INSERT INTO subscriptions (id, user_id, plan_name, status, monthly_price_cents, renewed_at) VALUES (?, ?, ?, 'active', 0, ?)`).run(
        newId('sub'),
        req.authUser!.id,
        String(plan.name),
        now,
      );
    }
    res.status(201).json({
      ok: true,
      paymentId: payId,
      invoiceNumber: invNo,
      status,
      message: isFree
        ? 'Free developer plan activated.'
        : 'Invoice created in pending_gateway state. Connect Stripe or Razorpay credentials in server secrets to capture live payments.',
    });
  });

  app.post('/api/dev/refunds', requireRole('developer', 'admin'), (req: AuthedRequest, res) => {
    const parsed = z.object({ paymentId: z.string().min(2).max(80), reason: z.string().min(5).max(500) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide payment ID and refund reason.' });
      return;
    }
    const pay = db.prepare(`SELECT * FROM payments WHERE id = ? AND user_id = ?`).get(parsed.data.paymentId, req.authUser!.id) as Record<string, unknown> | undefined;
    if (!pay) {
      res.status(404).json({ error: 'Payment record not found.' });
      return;
    }
    const now = new Date().toISOString();
    const id = newId('ref');
    db.prepare(
      `INSERT INTO refunds (id, payment_id, user_id, amount_cents, reason, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'requested', ?, ?)`,
    ).run(id, String(pay.id), req.authUser!.id, Number(pay.amount_cents || 0), parsed.data.reason.trim(), now, now);
    res.status(201).json({ ok: true, id });
  });

  app.get('/api/admin/billing', requireRole('admin'), (_req, res) => {
    const plans = db.prepare(`SELECT * FROM subscription_plans ORDER BY created_at DESC`).all() as Array<Record<string, unknown>>;
    const payments = db
      .prepare(`SELECT p.*, u.email as user_email FROM payments p LEFT JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT 200`)
      .all() as Array<Record<string, unknown>>;
    const refunds = db
      .prepare(`SELECT r.*, u.email as user_email FROM refunds r LEFT JOIN users u ON u.id = r.user_id ORDER BY r.created_at DESC LIMIT 100`)
      .all() as Array<Record<string, unknown>>;
    const totalPaidCents = (db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) as total FROM payments WHERE status = 'paid'`).get() as { total: number }).total;
    const totalRefundedCents = (db.prepare(`SELECT COALESCE(SUM(amount_cents), 0) as total FROM payments WHERE status = 'refunded'`).get() as { total: number }).total;
    res.json({
      paymentGatewayStatus: process.env.STRIPE_SECRET_KEY || process.env.RAZORPAY_KEY_ID ? 'configured' : 'configuration_required',
      revenue: { totalPaidCents, totalRefundedCents, netCents: totalPaidCents - totalRefundedCents },
      plans: plans.map((p) => ({
        id: String(p.id),
        slug: String(p.slug),
        name: String(p.name),
        description: String(p.description || ''),
        monthlyPriceCents: Number(p.monthly_price_cents || 0),
        currency: String(p.currency || 'USD'),
        maxApps: Number(p.max_apps || 10),
        features: safeJson<string[]>(p.features_json, []),
        active: Boolean(p.active),
      })),
      payments,
      refunds,
    });
  });

  app.post('/api/admin/plans', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(80),
        description: z.string().max(300).optional().default(''),
        monthlyPriceCents: z.number().int().min(0).max(10_000_000),
        currency: z.string().min(3).max(6).optional().default('USD'),
        maxApps: z.number().int().min(1).max(10000).optional().default(10),
        features: z.array(z.string().max(100)).max(20).optional().default([]),
        active: z.boolean().optional().default(true),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid plan fields.' });
      return;
    }
    const id = newId('pln');
    const slug = `${slugify(parsed.data.name) || id}-${id.slice(-4)}`;
    db.prepare(
      `INSERT INTO subscription_plans (id, slug, name, description, monthly_price_cents, currency, max_apps, features_json, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      slug,
      parsed.data.name.trim(),
      parsed.data.description.trim(),
      parsed.data.monthlyPriceCents,
      parsed.data.currency.toUpperCase(),
      parsed.data.maxApps,
      JSON.stringify(parsed.data.features),
      parsed.data.active ? 1 : 0,
      new Date().toISOString(),
    );
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.plan_created', resourceType: 'plan', resourceId: id });
    res.status(201).json({ ok: true, id });
  });

  app.patch('/api/admin/plans/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const existing = db.prepare(`SELECT * FROM subscription_plans WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Plan not found.' });
      return;
    }
    const parsed = z
      .object({
        name: z.string().min(2).max(80).optional(),
        monthlyPriceCents: z.number().int().min(0).max(10_000_000).optional(),
        active: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid plan update.' });
      return;
    }
    db.prepare(`UPDATE subscription_plans SET name = ?, monthly_price_cents = ?, active = ? WHERE id = ?`).run(
      parsed.data.name ?? String(existing.name),
      parsed.data.monthlyPriceCents ?? Number(existing.monthly_price_cents || 0),
      parsed.data.active !== undefined ? (parsed.data.active ? 1 : 0) : Number(existing.active || 0),
      id,
    );
    res.json({ ok: true });
  });

  app.delete('/api/admin/plans/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    db.prepare(`DELETE FROM subscription_plans WHERE id = ?`).run(String(req.params.id));
    res.json({ ok: true });
  });

  app.patch('/api/admin/payments/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z.object({ status: z.enum(['pending_gateway', 'paid', 'refunded', 'failed', 'cancelled']) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid payment status.' });
      return;
    }
    db.prepare(`UPDATE payments SET status = ?, updated_at = ? WHERE id = ?`).run(parsed.data.status, new Date().toISOString(), String(req.params.id));
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.payment_updated', resourceType: 'payment', resourceId: String(req.params.id), details: parsed.data });
    res.json({ ok: true });
  });

  app.patch('/api/admin/refunds/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z.object({ status: z.enum(['requested', 'approved', 'rejected', 'processed']), adminNote: z.string().max(400).optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid refund update.' });
      return;
    }
    const id = String(req.params.id);
    const refund = db.prepare(`SELECT * FROM refunds WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!refund) {
      res.status(404).json({ error: 'Refund not found.' });
      return;
    }
    const now = new Date().toISOString();
    db.prepare(`UPDATE refunds SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?`).run(
      parsed.data.status,
      parsed.data.adminNote ?? String(refund.admin_note || ''),
      now,
      id,
    );
    if (parsed.data.status === 'processed') {
      db.prepare(`UPDATE payments SET status = 'refunded', updated_at = ? WHERE id = ?`).run(now, String(refund.payment_id));
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // CONTENT CMS (News/Blog/Announcements, Collections, Banners, FAQs)
  // =========================================================================
  app.get('/api/content/news', (req, res) => {
    const type = String(req.query.type || '').slice(0, 32);
    const rows = type
      ? db.prepare(`SELECT * FROM news_articles WHERE published = 1 AND content_type = ? ORDER BY published_at DESC`).all(type)
      : db.prepare(`SELECT * FROM news_articles WHERE published = 1 ORDER BY published_at DESC`).all();
    res.json({
      articles: (rows as Array<Record<string, unknown>>).map((n) => ({
        id: String(n.id),
        slug: String(n.slug),
        title: String(n.title),
        category: String(n.category),
        contentType: String(n.content_type || 'news'),
        summary: String(n.summary),
        body: String(n.body),
        author: String(n.author),
        readTimeMin: Number(n.read_time_min || 3),
        seoTitle: String(n.seo_title || ''),
        seoDescription: String(n.seo_description || ''),
        publishedAt: String(n.published_at),
      })),
    });
  });

  app.get('/api/content/banners', (_req, res) => {
    const nowIso = new Date().toISOString();
    const rows = db
      .prepare(
        `SELECT * FROM homepage_banners WHERE active = 1
           AND (starts_at IS NULL OR starts_at = '' OR starts_at <= ?)
           AND (ends_at IS NULL OR ends_at = '' OR ends_at >= ?)
         ORDER BY sort_order ASC, created_at DESC`,
      )
      .all(nowIso, nowIso) as Array<Record<string, unknown>>;
    res.json({ banners: rows });
  });

  app.get('/api/content/faqs', (_req, res) => {
    const rows = db.prepare(`SELECT * FROM faqs WHERE published = 1 ORDER BY category ASC, sort_order ASC, created_at ASC`).all();
    res.json({ faqs: rows });
  });

  app.get('/api/admin/cms', requireRole('admin'), (_req, res) => {
    res.json({
      news: db.prepare(`SELECT * FROM news_articles ORDER BY published_at DESC`).all(),
      collections: db.prepare(`SELECT * FROM collections ORDER BY slug ASC`).all(),
      banners: db.prepare(`SELECT * FROM homepage_banners ORDER BY sort_order ASC, created_at DESC`).all(),
      faqs: db.prepare(`SELECT * FROM faqs ORDER BY category ASC, sort_order ASC`).all(),
    });
  });

  app.patch('/api/admin/news/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const existing = db.prepare(`SELECT * FROM news_articles WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Article not found.' });
      return;
    }
    const parsed = z
      .object({
        title: z.string().min(2).max(160).optional(),
        category: z.string().min(2).max(60).optional(),
        contentType: z.enum(['news', 'app_update', 'game_news', 'blog', 'announcement']).optional(),
        summary: z.string().max(400).optional(),
        body: z.string().max(15000).optional(),
        seoTitle: z.string().max(120).optional(),
        seoDescription: z.string().max(240).optional(),
        published: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid article update.' });
      return;
    }
    db.prepare(
      `UPDATE news_articles SET title = ?, category = ?, content_type = ?, summary = ?, body = ?, seo_title = ?, seo_description = ?, published = ? WHERE id = ?`,
    ).run(
      parsed.data.title ?? String(existing.title),
      parsed.data.category ?? String(existing.category),
      parsed.data.contentType ?? String(existing.content_type || 'news'),
      parsed.data.summary ?? String(existing.summary),
      parsed.data.body ?? String(existing.body),
      parsed.data.seoTitle ?? String(existing.seo_title || ''),
      parsed.data.seoDescription ?? String(existing.seo_description || ''),
      parsed.data.published !== undefined ? (parsed.data.published ? 1 : 0) : Number(existing.published ?? 1),
      id,
    );
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.news_updated', resourceType: 'news', resourceId: id });
    res.json({ ok: true });
  });

  app.post('/api/admin/collections', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z.object({ title: z.string().min(2).max(120), subtitle: z.string().max(240).optional().default(''), appIds: z.array(z.string()).optional().default([]), active: z.boolean().optional().default(true) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide collection title.' });
      return;
    }
    const id = newId('col');
    const slug = `${slugify(parsed.data.title) || id}-${id.slice(-4)}`;
    db.prepare(`INSERT INTO collections (id, slug, title, subtitle, app_ids_json, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      id,
      slug,
      parsed.data.title.trim(),
      parsed.data.subtitle.trim(),
      JSON.stringify(parsed.data.appIds),
      parsed.data.active ? 1 : 0,
      new Date().toISOString(),
    );
    res.status(201).json({ ok: true, id });
  });

  app.delete('/api/admin/collections/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    db.prepare(`DELETE FROM collections WHERE id = ?`).run(String(req.params.id));
    res.json({ ok: true });
  });

  app.post('/api/admin/banners', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        title: z.string().min(2).max(120),
        subtitle: z.string().max(240).optional().default(''),
        ctaLabel: z.string().max(40).optional().default('Explore'),
        targetUrl: z.string().max(300).optional().default(''),
        imageUrl: z.string().max(400).optional().default(''),
        sortOrder: z.number().int().min(0).max(999).optional().default(0),
        active: z.boolean().optional().default(true),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide valid banner title.' });
      return;
    }
    const id = newId('bnr');
    db.prepare(
      `INSERT INTO homepage_banners (id, title, subtitle, cta_label, target_url, image_url, active, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      parsed.data.title.trim(),
      parsed.data.subtitle.trim(),
      parsed.data.ctaLabel.trim(),
      safeExternalUrl(parsed.data.targetUrl),
      safeExternalUrl(parsed.data.imageUrl),
      parsed.data.active ? 1 : 0,
      parsed.data.sortOrder,
      new Date().toISOString(),
    );
    res.status(201).json({ ok: true, id });
  });

  app.delete('/api/admin/banners/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    db.prepare(`DELETE FROM homepage_banners WHERE id = ?`).run(String(req.params.id));
    res.json({ ok: true });
  });

  app.post('/api/admin/faqs', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z.object({ category: z.string().min(2).max(60), question: z.string().min(4).max(240), answer: z.string().min(4).max(4000), sortOrder: z.number().int().optional().default(0) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide FAQ category, question, and answer.' });
      return;
    }
    const now = new Date().toISOString();
    const id = newId('faq');
    db.prepare(`INSERT INTO faqs (id, category, question, answer, sort_order, published, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`).run(
      id,
      parsed.data.category.trim(),
      parsed.data.question.trim(),
      parsed.data.answer.trim(),
      parsed.data.sortOrder,
      now,
      now,
    );
    res.status(201).json({ ok: true, id });
  });

  app.delete('/api/admin/faqs/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    db.prepare(`DELETE FROM faqs WHERE id = ?`).run(String(req.params.id));
    res.json({ ok: true });
  });

  // =========================================================================
  // DMCA COMPLAINTS (with isolated evidence upload), APPEALS & DATA DELETION
  // =========================================================================
  app.post('/api/dmca', (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        claimantName: z.string().min(2).max(120),
        claimantEmail: z.string().email().max(160),
        packageName: z.string().max(160).optional().default(''),
        originalWorkUrl: z.string().max(300).optional().default(''),
        details: z.string().min(10).max(5000),
        evidenceName: z.string().max(120).optional().default(''),
        evidenceBase64: z.string().max(6 * 1024 * 1024).optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide claimant name, valid email, and detailed copyright claim.' });
      return;
    }
    const id = newId('dmca');
    let evidencePath = '';
    let cleanName = '';
    if (parsed.data.evidenceBase64 && parsed.data.evidenceName) {
      const allowedExt = ['.pdf', '.png', '.jpg', '.jpeg', '.txt'];
      cleanName = sanitizeFilename(parsed.data.evidenceName);
      const ext = path.extname(cleanName).toLowerCase();
      if (!allowedExt.includes(ext)) {
        res.status(400).json({ error: 'Evidence files must be PDF, PNG, JPG, or TXT.' });
        return;
      }
      const raw = parsed.data.evidenceBase64.replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(raw, 'base64');
      if (buf.length > 4 * 1024 * 1024) {
        res.status(400).json({ error: 'Evidence file exceeds 4 MB limit.' });
        return;
      }
      evidencePath = `${id}-${cleanName}`;
      fs.writeFileSync(resolveSafePath(EVIDENCE_DIR, evidencePath), buf);
    }
    const user = hydrateSession(req);
    const now = new Date().toISOString();
    const matchedApp = parsed.data.packageName
      ? (db.prepare(`SELECT id FROM apps WHERE package_name = ?`).get(parsed.data.packageName.trim()) as { id: string } | undefined)
      : undefined;
    db.prepare(
      `INSERT INTO dmca_complaints (id, reporter_user_id, app_id, claimant_name, claimant_email, package_name, original_work_url, details, evidence_path, evidence_name, status, appeal_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 'none', ?, ?)`,
    ).run(
      id,
      user?.id ?? null,
      matchedApp?.id ?? null,
      parsed.data.claimantName.trim(),
      parsed.data.claimantEmail.toLowerCase(),
      parsed.data.packageName.trim(),
      safeExternalUrl(parsed.data.originalWorkUrl),
      parsed.data.details.trim(),
      evidencePath,
      cleanName,
      now,
      now,
    );
    logAudit({ actorUserId: user?.id ?? null, actorEmail: parsed.data.claimantEmail.toLowerCase(), action: 'dmca.submitted', resourceType: 'dmca', resourceId: id, ipAddress: getClientIp(req) });
    res.status(201).json({ ok: true, id });
  });

  app.post('/api/dmca/:id/appeal', requireAuth, (req: AuthedRequest, res) => {
    const parsed = z.object({ appealText: z.string().min(10).max(3000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide detailed counter-notice / appeal justification.' });
      return;
    }
    const id = String(req.params.id);
    const row = db.prepare(`SELECT * FROM dmca_complaints WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }
    db.prepare(`UPDATE dmca_complaints SET appeal_text = ?, appeal_status = 'pending', status = 'appealed', updated_at = ? WHERE id = ?`).run(
      parsed.data.appealText.trim(),
      new Date().toISOString(),
      id,
    );
    res.json({ ok: true });
  });

  app.get('/api/admin/dmca', requireRole('admin'), (_req, res) => {
    res.json({ complaints: db.prepare(`SELECT * FROM dmca_complaints ORDER BY created_at DESC`).all() });
  });

  app.patch('/api/admin/dmca/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        status: z.enum(['open', 'reviewing', 'takedown_enforced', 'rejected', 'appealed', 'restored']).optional(),
        appealStatus: z.enum(['none', 'pending', 'approved', 'denied']).optional(),
        adminNote: z.string().max(600).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid DMCA status update.' });
      return;
    }
    const id = String(req.params.id);
    const row = db.prepare(`SELECT * FROM dmca_complaints WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Complaint not found.' });
      return;
    }
    const now = new Date().toISOString();
    const nextStatus = parsed.data.status ?? String(row.status);
    db.prepare(`UPDATE dmca_complaints SET status = ?, appeal_status = ?, admin_note = ?, updated_at = ? WHERE id = ?`).run(
      nextStatus,
      parsed.data.appealStatus ?? String(row.appeal_status || 'none'),
      parsed.data.adminNote ?? String(row.admin_note || ''),
      now,
      id,
    );
    if (nextStatus === 'takedown_enforced' && row.app_id) {
      db.prepare(`UPDATE apps SET status = 'suspended', rejection_reason = 'DMCA takedown enforced', updated_at = ? WHERE id = ?`).run(now, String(row.app_id));
    } else if (nextStatus === 'restored' && row.app_id) {
      db.prepare(`UPDATE apps SET status = 'published', rejection_reason = '', updated_at = ? WHERE id = ?`).run(now, String(row.app_id));
    }
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.dmca_updated', resourceType: 'dmca', resourceId: id, details: parsed.data });
    res.json({ ok: true });
  });

  app.get('/api/admin/dmca/:id/evidence', requireRole('admin'), (req: AuthedRequest, res) => {
    const row = db.prepare(`SELECT evidence_path, evidence_name FROM dmca_complaints WHERE id = ?`).get(String(req.params.id)) as { evidence_path: string; evidence_name: string } | undefined;
    if (!row || !row.evidence_path) {
      res.status(404).json({ error: 'Evidence file not found.' });
      return;
    }
    const abs = resolveSafePath(EVIDENCE_DIR, row.evidence_path);
    if (!fs.existsSync(abs)) {
      res.status(404).json({ error: 'Evidence file missing from storage.' });
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFilename(row.evidence_name || 'evidence.bin')}"`);
    res.sendFile(abs);
  });

  app.delete('/api/admin/dmca/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    const row = db.prepare(`SELECT evidence_path FROM dmca_complaints WHERE id = ?`).get(id) as { evidence_path: string } | undefined;
    if (row?.evidence_path) {
      try {
        fs.unlinkSync(resolveSafePath(EVIDENCE_DIR, row.evidence_path));
      } catch {
        // ignore missing
      }
    }
    db.prepare(`DELETE FROM dmca_complaints WHERE id = ?`).run(id);
    res.json({ ok: true });
  });

  app.post('/api/privacy/deletion-request', (req: AuthedRequest, res) => {
    const parsed = z.object({ email: z.string().email().max(160), reason: z.string().max(500).optional().default('') }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    const user = hydrateSession(req);
    const now = new Date().toISOString();
    const id = newId('del');
    db.prepare(`INSERT INTO data_deletion_requests (id, user_id, email, reason, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)`).run(
      id,
      user?.id ?? null,
      parsed.data.email.toLowerCase(),
      parsed.data.reason.trim(),
      now,
      now,
    );
    res.status(201).json({ ok: true, id });
  });

  app.get('/api/admin/deletion-requests', requireRole('admin'), (_req, res) => {
    res.json({ requests: db.prepare(`SELECT * FROM data_deletion_requests ORDER BY created_at DESC`).all() });
  });

  app.patch('/api/admin/deletion-requests/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z.object({ status: z.enum(['pending', 'reviewing', 'completed', 'rejected']), adminNote: z.string().max(400).optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status.' });
      return;
    }
    db.prepare(`UPDATE data_deletion_requests SET status = ?, admin_note = ?, updated_at = ? WHERE id = ?`).run(
      parsed.data.status,
      parsed.data.adminNote || '',
      new Date().toISOString(),
      String(req.params.id),
    );
    res.json({ ok: true });
  });

  // =========================================================================
  // ADMIN ACCOUNT CREATE / EDIT / DELETE (Full Control After Admin Login)
  // =========================================================================
  app.post('/api/admin/accounts', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        email: z.string().email().max(160),
        name: z.string().min(2).max(80),
        password: z.string().min(8).max(128),
        role: z.enum(['user', 'developer', 'admin']),
        adminRole: z.string().max(40).optional().default('moderator'),
        companyName: z.string().max(120).optional().default(''),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide valid name, email, password (8+ chars), and role.' });
      return;
    }
    const email = parsed.data.email.toLowerCase();
    if (db.prepare(`SELECT id FROM users WHERE email = ?`).get(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    const now = new Date().toISOString();
    const id = newId('usr');
    db.prepare(
      `INSERT INTO users (id, email, password_hash, name, role, admin_role, email_verified, company_name, kyc_status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
    ).run(
      id,
      email,
      hashPassword(parsed.data.password),
      parsed.data.name.trim(),
      parsed.data.role,
      parsed.data.role === 'admin' ? parsed.data.adminRole : '',
      parsed.data.companyName.trim(),
      parsed.data.role === 'admin' ? 'verified' : 'unverified',
      now,
      now,
    );
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.account_created', resourceType: 'user', resourceId: id, details: { role: parsed.data.role } });
    res.status(201).json({ ok: true, id });
  });

  app.delete('/api/admin/users/:userId', requireRole('admin'), (req: AuthedRequest, res) => {
    const userId = String(req.params.userId);
    const target = db.prepare(`SELECT id, role, email FROM users WHERE id = ?`).get(userId) as { id: string; role: string; email: string } | undefined;
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.role === 'admin') {
      const adminCount = (db.prepare(`SELECT COUNT(*) as cnt FROM users WHERE role = 'admin'`).get() as { cnt: number }).cnt;
      if (adminCount <= 1) {
        res.status(400).json({ error: 'Cannot delete the last remaining Super Admin account.' });
        return;
      }
    }
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
    db.prepare(`DELETE FROM users WHERE id = ?`).run(userId);
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.user_deleted', resourceType: 'user', resourceId: userId, details: { email: target.email } });
    res.json({ ok: true });
  });

  app.patch('/api/admin/self/profile', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(80).optional(),
        email: z.string().email().max(160).optional(),
        newPassword: z.string().min(8).max(128).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile update.' });
      return;
    }
    const now = new Date().toISOString();
    if (parsed.data.email) {
      const lower = parsed.data.email.toLowerCase();
      const dup = db.prepare(`SELECT id FROM users WHERE email = ? AND id != ?`).get(lower, req.authUser!.id);
      if (dup) {
        res.status(409).json({ error: 'Email already used by another account.' });
        return;
      }
      db.prepare(`UPDATE users SET email = ?, updated_at = ? WHERE id = ?`).run(lower, now, req.authUser!.id);
    }
    if (parsed.data.name) {
      db.prepare(`UPDATE users SET name = ?, updated_at = ? WHERE id = ?`).run(parsed.data.name.trim(), now, req.authUser!.id);
    }
    if (parsed.data.newPassword) {
      db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(hashPassword(parsed.data.newPassword), now, req.authUser!.id);
    }
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.self_updated', resourceType: 'user', resourceId: req.authUser!.id });
    res.json({ ok: true });
  });

  // =========================================================================
  // ERROR LOGS, AUDIT REPORT EXPORT & REQUIREMENTS TRACEABILITY MATRIX
  // =========================================================================
  app.get('/api/admin/error-logs', requireRole('admin'), (_req, res) => {
    res.json({ logs: db.prepare(`SELECT * FROM error_logs ORDER BY created_at DESC LIMIT 100`).all() });
  });

  app.delete('/api/admin/error-logs', requireRole('admin'), (req: AuthedRequest, res) => {
    db.prepare(`DELETE FROM error_logs`).run();
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.error_logs_cleared', resourceType: 'system' });
    res.json({ ok: true });
  });

  app.get('/api/admin/audit-export', requireRole('admin'), (req: AuthedRequest, res) => {
    const logs = db.prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 1000`).all();
    logAudit({ actorUserId: req.authUser!.id, actorEmail: req.authUser!.email, action: 'admin.audit_exported', resourceType: 'audit_logs' });
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="appnova-audit-${new Date().toISOString().slice(0, 10)}.json"`);
    res.send(JSON.stringify({ exportedAt: new Date().toISOString(), count: logs.length, logs }, null, 2));
  });

  app.get('/api/admin/traceability', requireRole('admin'), (_req, res) => {
    const notes = db.prepare(`SELECT * FROM traceability_notes`).all() as Array<{ feature_id: string; status_override: string; note: string; updated_at: string }>;
    const noteMap = new Map(notes.map((n) => [n.feature_id, n]));
    const items = TRACEABILITY_MATRIX.map((item) => {
      const override = noteMap.get(item.id);
      return {
        ...item,
        status: override?.status_override || item.status,
        adminNote: override?.note || '',
        updatedAt: override?.updated_at || '',
      };
    });
    const counts: Record<string, number> = {};
    for (const it of items) counts[it.status] = (counts[it.status] || 0) + 1;
    res.json({
      note: TRACEABILITY_NOTE,
      total: items.length,
      counts,
      items,
    });
  });

  app.patch('/api/admin/traceability/:featureId', requireRole('admin'), (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        statusOverride: z.enum(['', 'NOT_STARTED', 'IN_PROGRESS', 'FRONTEND_ONLY', 'BACKEND_ONLY', 'CONFIGURATION_REQUIRED', 'TESTING', 'COMPLETED', 'BLOCKED']).optional(),
        note: z.string().max(400).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid traceability update.' });
      return;
    }
    const featureId = String(req.params.featureId);
    db.prepare(
      `INSERT INTO traceability_notes (feature_id, status_override, note, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(feature_id) DO UPDATE SET status_override = excluded.status_override, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    ).run(featureId, parsed.data.statusOverride ?? '', parsed.data.note ?? '', req.authUser!.id, new Date().toISOString());
    res.json({ ok: true });
  });

  app.delete('/api/admin/tickets/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    db.prepare(`DELETE FROM support_tickets WHERE id = ?`).run(String(req.params.id));
    res.json({ ok: true });
  });

  app.delete('/api/admin/reports/:id', requireRole('admin'), (req: AuthedRequest, res) => {
    db.prepare(`DELETE FROM reports WHERE id = ?`).run(String(req.params.id));
    res.json({ ok: true });
  });

  // Expose helper usage check for clean lint
  void logError;
}

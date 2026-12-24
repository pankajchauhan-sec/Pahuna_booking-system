/**
 * Pahuna Admin, S9: everything Cynatech controls for its clients. Every route checks the console session here and the
 * person's role (admin / support / sales); the database checks both again inside platform_call(), runs the action
 * across hotels as a SECURITY DEFINER function, and writes the console audit log in the same transaction.
 * Activation keys, invite / reset / support links and new console passwords are made here, returned once, and only
 * their hashes reach the database. None of them is ever logged.
 */
import { Body, Controller, Get, HttpCode, Inject, Param, ParseIntPipe, ParseUUIDPipe, Post, Query, Req as R } from '@nestjs/common';
import { newActivationKey, newConsoleCredentials, type Db } from '@pahuna/db';
import { BrandInput, brandColorProblem, CONSOLE_ROLES, consoleCan, IdentityFields, identityProblem, NewClientInput, SUPPORT_MINUTES, zDay, zEmail, zPersonName, type ConsoleAction } from '@pahuna/domain';
import { z } from 'zod';
import { newToken, sha256 } from '../auth/sessions.js';
import { CONFIG, DB, fail, NoTenant, parse, type Req } from '../common.js';
import type { Config } from '../config.js';
import { consoleCall } from './console-call.js';
import { shownCode, resetSecret } from '../pc-reset.js';
import { createPrivateKey } from 'node:crypto';
import { consoleWho, fleetWarnings, type ConsoleUser } from './platform.controller.js';

const reason = z.string().trim().min(5, 'Say why, in a few words').max(300);
const isoDate = zDay;
const PlanInput = z.object({ plan: z.enum(['rooms', 'rest', 'both']), reason: z.string().trim().max(300).optional() }).strict();
const TrialInput = z.object({ days: z.number().int().min(1).max(60) }).strict();
const PaymentInput = z.object({
  amountPaise: z.number().int().min(100).max(100_000_000), mode: z.enum(['upi', 'bank', 'cash', 'cheque', 'card']),
  reference: z.string().trim().max(80).optional(), from: isoDate, to: isoDate, note: z.string().trim().max(300).optional(),
}).strict().refine(p => p.to >= p.from, { message: 'The period ends before it starts', path: ['to'] });
const IdentityInput = z.object({
  fields: IdentityFields.partial().refine(f => Object.keys(f).length > 0, 'Change at least one field'),
  requestId: z.number().int().positive().optional(), reply: z.string().trim().max(300).optional(),
}).strict();
const SupportInput = z.object({ reason, minutes: z.number().int().min(SUPPORT_MINUTES.min).max(SUPPORT_MINUTES.max).default(SUPPORT_MINUTES.default), readOnly: z.boolean().default(true) }).strict();
const AnnounceInput = z.object({
  en: z.string().trim().min(3).max(300), hi: z.string().trim().max(300).optional(), tone: z.enum(['info', 'warn']).default('info'),
  properties: z.array(z.string().uuid()).min(1).max(500).nullable(), until: isoDate,
}).strict();
const UserInput = z.object({ email: zEmail, name: zPersonName(60), role: z.enum(CONSOLE_ROLES as [string, ...string[]]) }).strict();
const ReleaseInput = z.object({
  version: z.string().trim().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/, 'A version like 1.0.3'),
  hash: z.string().trim().toLowerCase().regex(/^[0-9a-f]{64}$/, 'The 64-character SHA-256 from the build sheet'),
  releasedOn: isoDate, notes: z.string().trim().max(500).default(''),
}).strict();
/** 1.3.0: offer a released build to every offline PC. The whole pahuna-update.json from the build, and where it is downloaded from. */
const OfferInput = z.object({
  file: z.object({
    payload: z.object({ product: z.literal('pahuna-offline'), version: z.string().max(40), file: z.string().max(120), sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.number().int().positive(), builtAt: z.string().max(40) }).strict(),
    signature: z.string().min(40).max(200),
  }).strict(),
  url: z.string().trim().max(500).url().refine(u => u.startsWith('https://'), 'The download address must start with https://'),
  whatsNew: z.string().trim().min(3, 'Say in a line what is new').max(600), whatsNewHi: z.string().trim().max(600).default(''),
}).strict();
const PriceInput = z.object({ basis: z.enum(['per_room', 'flat']), monthlyPaise: z.number().int().min(0).max(100_000_000), yearlyMonths: z.number().int().min(1).max(12) }).strict();

type Client = Record<string, unknown> & { id: string; mode: string; status: string; trialEndsAt: string | null; validUntil: string | null };
const DAY = 86_400_000, RENEWAL_DAYS = 15;

@Controller('platform') @NoTenant()
export class ConsoleController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private who(req: Req): Promise<ConsoleUser> { return consoleWho(this.db, this.cfg, req); }
  private call<T = Record<string, unknown>>(u: ConsoleUser, action: ConsoleAction, args: Record<string, unknown> = {}) { return consoleCall<T>(this.db, u, action, args); }
  /** The hotel's own web address (invite, reset and support links land there). */
  private origin(slug: string) { return this.cfg.APP_ORIGIN_TEMPLATE.replace('{slug}', slug); }

  private async clients(u: ConsoleUser): Promise<Client[]> {
    const rows = await this.call<Client[]>(u, 'clients');
    return rows.map(c => ({ ...c, warnings: fleetWarnings({ mode: c.mode, activatedAt: c.activatedAt, syncedAt: c.syncedAt, backupAt: c.backupAt, backupCopyAt: c.backupCopyAt,
      keyRevoked: !!c.keyRevoked, seriousAlerts: Number(c.seriousAlerts), status: c.status }), renewal: renewalOf(c) }));
  }

  // ---- reads -------------------------------------------------------------------------------------
  /** Overview: each number links to its list. Numbers a role can't open are left out. */
  @Get('overview')
  async overview(@R() req: Req) {
    const u = await this.who(req), can = (a: ConsoleAction) => consoleCan(u.role, a);
    const list = await this.clients(u);
    return {
      clients: list.length, offline: list.filter(c => c.mode === 'local').length,
      attention: list.filter(c => (c.warnings as string[]).length > 0).length,
      trialsEnding: list.filter(c => c.renewal === 'trial_ending' || c.renewal === 'trial_ended').length,
      renewalsDue: list.filter(c => c.renewal === 'due' || c.renewal === 'expired').length,
      newEnquiries: can('enquiries') ? (await this.call<{ status: string }[]>(u, 'enquiries', { status: 'new' })).length : null,
      openRequests: can('requests') ? (await this.call<unknown[]>(u, 'requests', { status: 'open' })).length : null,
      openAlerts: list.reduce((n, c) => n + Number(c.openAlerts), 0),
    };
  }

  @Get('clients')
  async list(@R() req: Req) { return { clients: await this.clients(await this.who(req)) }; }

  @Get('clients/:id')
  async detail(@R() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    const u = await this.who(req);
    const d = await this.call<{ client: Client } & Record<string, unknown>>(u, 'client', { id });
    const c = d.client;
    return { ...d, client: { ...c, warnings: fleetWarnings({ mode: c.mode, activatedAt: c.activatedAt, syncedAt: c.syncedAt, backupAt: c.backupAt, backupCopyAt: c.backupCopyAt,
      keyRevoked: !!c.keyRevoked, seriousAlerts: Number(c.seriousAlerts), status: c.status }), renewal: renewalOf(c), url: this.origin(c.slug as string) } };
  }

  /** Renewals due in the next 15 days, and those already lapsed (paid plans and trials). */
  @Get('renewals')
  async renewals(@R() req: Req) {
    const list = await this.clients(await this.who(req));
    return { days: RENEWAL_DAYS, clients: list.filter(c => c.renewal).sort((a, b) => Date.parse(dueOf(a) ?? '') - Date.parse(dueOf(b) ?? '')) };
  }

  // ---- new client --------------------------------------------------------------------------------
  @Post('clients') @HttpCode(201)
  async create(@R() req: Req, @Body() body: unknown) {
    const u = await this.who(req);
    const i = parse(NewClientInput, body);
    const invite = newToken(), key = i.mode === 'local' ? newActivationKey() : null;
    const r = await this.call<{ id: string }>(u, 'create_client', { ...i, inviteHash: sha256(invite).toString('hex'), inviteHours: this.cfg.INVITE_HOURS,
      ...(key ? { keyHash: key.hash.toString('hex') } : {}) });
    // Shown once: the owner's invite link (WhatsApp or copy) and, for the offline edition, the activation key.
    return { id: r.id, slug: i.slug, url: this.origin(i.slug), inviteUrl: `${this.origin(i.slug)}/invite#${invite}`, owner: { name: i.owner.name, mobile: i.owner.mobile },
      activationKey: key?.key ?? null };
  }

  // ---- subscription ------------------------------------------------------------------------------
  @Post('clients/:id/plan') @HttpCode(200)
  async plan(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.call(await this.who(req), 'set_plan', { id, ...parse(PlanInput, body) }); }

  @Post('clients/:id/trial') @HttpCode(200)
  async trial(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.call(await this.who(req), 'extend_trial', { id, ...parse(TrialInput, body) }); }

  @Post('clients/:id/payments') @HttpCode(201)
  async pay(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.call(await this.who(req), 'record_payment', { id, ...parse(PaymentInput, body) }); }

  /** Show the client's name, town and logo on pahuna.cynatech.in, or stop showing them (only with the client's OK). */
  @Post('clients/:id/on-site') @HttpCode(200)
  async onSite(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.call(await this.who(req), 'set_on_site', { id, ...parse(z.object({ show: z.boolean() }).strict(), body) }); }

  /** White label (paid add-on): the client's own product name and colour instead of Pahuna's. Admin only. */
  @Post('clients/:id/brand') @HttpCode(200)
  async brand(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const b = parse(BrandInput, body), problem = brandColorProblem(b.color);
    if (problem) return fail(422, 'invalid_input', problem, { fields: { color: problem } });
    return this.call(await this.who(req), 'set_brand', { id, ...b });
  }

  /** Online orders (paid add-on, D-124): the client's order page and the orders inbox. Admin only. */
  @Post('clients/:id/online-orders') @HttpCode(200)
  async onlineOrders(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.call(await this.who(req), 'set_online_orders', { id, ...parse(z.object({ on: z.boolean() }).strict(), body) });
  }

  /** 1.4.2: the offline PC queues all its data again and sends it with its next sync (it hears this in its sync note's reply). */
  @Post('clients/:id/resend') @HttpCode(200)
  async resend(@R() req: Req, @Param('id', ParseUUIDPipe) id: string) { return this.call(await this.who(req), 'resend_all', { id }); }

  @Post('clients/:id/suspend') @HttpCode(200)
  async suspend(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) { return this.call(await this.who(req), 'suspend', { id, ...parse(z.object({ reason }).strict(), body) }); }

  @Post('clients/:id/resume') @HttpCode(200)
  async resume(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.call(await this.who(req), 'resume', { id, ...parse(z.object({ reason: z.string().trim().max(300).optional() }).strict(), body ?? {}) });
  }

  // ---- identity, requests, notes -----------------------------------------------------------------
  @Post('clients/:id/identity') @HttpCode(200)
  async identity(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const u = await this.who(req);
    const i = parse(IdentityInput, body);
    const d = await this.call<{ identity: Record<string, string | null> }>(u, 'client', { id });
    const merged = { ...d.identity, ...i.fields } as Parameters<typeof identityProblem>[0];
    const problem = identityProblem({ regime: merged.regime, gstin: merged.gstin ?? '' });
    if (problem) return fail(422, 'invalid_input', problem, { fields: { gstin: problem } });
    return this.call(u, 'edit_identity', { id, fields: i.fields, ...(i.requestId ? { requestId: i.requestId } : {}), ...(i.reply ? { reply: i.reply } : {}) });
  }

  @Get('requests')
  async requests(@R() req: Req, @Query('status') status?: string) {
    return { requests: await this.call(await this.who(req), 'requests', { status: ['open', 'done', 'declined', 'all'].includes(status ?? '') ? status : 'open' }) };
  }

  @Post('requests/:rid') @HttpCode(200)
  async handle(@R() req: Req, @Param('rid', ParseIntPipe) rid: number, @Body() body: unknown) {
    const i = parse(z.object({ status: z.enum(['done', 'declined']), reply: z.string().trim().max(300).optional() }).strict(), body);
    return this.call(await this.who(req), 'handle_request', { requestId: rid, ...i });
  }

  @Post('clients/:id/notes') @HttpCode(201)
  async note(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.call(await this.who(req), 'add_note', { id, ...parse(z.object({ body: z.string().trim().min(1).max(2000) }).strict(), body) });
  }

  // ---- offline licence ---------------------------------------------------------------------------
  @Post('clients/:id/revoke-key') @HttpCode(200)
  async revoke(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.call(await this.who(req), 'revoke_key', { id, ...parse(z.object({ reason }).strict(), body) });
  }

  /** Move to a new PC: the old key (and its PC binding) stops, a fresh key is shown once. */
  @Post('clients/:id/move-pc') @HttpCode(200)
  async move(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const i = parse(z.object({ reason }).strict(), body), key = newActivationKey();
    await this.call(await this.who(req), 'move_pc', { id, keyHash: key.hash.toString('hex'), reason: i.reason });
    return { activationKey: key.key };
  }

  // ---- owner account help ------------------------------------------------------------------------
  @Post('clients/:id/owner-reset') @HttpCode(200)
  async ownerReset(@R() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    const token = newToken();
    const r = await this.call<{ kind: 'reset' | 'invite'; slug: string; mode: string; owner: { name: string; mobile: string | null } }>(await this.who(req), 'owner_reset', { id, tokenHash: sha256(token).toString('hex') });
    return { kind: r.kind, owner: r.owner, mode: r.mode, url: `${this.origin(r.slug)}/${r.kind === 'reset' ? 'reset' : 'invite'}#${token}` };
  }

  /**
   * S10 (D-77): a one-time code the owner of an offline hotel types at "Forgot password?" on the PC, without internet.
   * Shown once; the database records the day and slot (never the code) in the console and hotel audit logs.
   */
  @Post('clients/:id/pc-reset-code') @HttpCode(200)
  async pcResetCode(@R() req: Req, @Param('id', ParseUUIDPipe) id: string) {
    if (!this.cfg.LICENCE_PRIVATE_KEY) return fail(503, 'licensing_off', 'Licences are not signed on this server.');
    const r = await this.call<{ day: string; slot: number; validUntil: string; owner: { name: string | null; mobile: string | null } }>(await this.who(req), 'pc_reset_code', { id });
    const secret = resetSecret(createPrivateKey(this.cfg.LICENCE_PRIVATE_KEY.replace(/\\n/g, '\n')));
    return { code: shownCode(secret, id, r.day, r.slot), validUntil: new Date(r.validUntil).toISOString(), owner: r.owner };
  }

  @Post('clients/:id/unlock') @HttpCode(200)
  async unlock(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.call(await this.who(req), 'unlock_user', { id, ...parse(z.object({ userId: z.string().uuid() }).strict(), body) });
  }

  @Post('clients/:id/sign-out') @HttpCode(200)
  async signOut(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const i = parse(z.object({ userId: z.string().uuid().optional() }).strict(), body ?? {});
    return this.call(await this.who(req), 'sign_out_all', { id, ...(i.userId ? { userId: i.userId } : {}) });
  }

  // ---- "Open as client" --------------------------------------------------------------------------
  @Post('clients/:id/support') @HttpCode(201)
  async support(@R() req: Req, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const i = parse(SupportInput, body), token = newToken();
    const r = await this.call<{ supportId: string; expiresAt: string; slug: string; mode: string }>(await this.who(req), 'open_support', { id, ...i, tokenHash: sha256(token).toString('hex') });
    // An offline hotel opens its synced cloud copy (the owner summary); a cloud hotel opens its own site.
    return { id: r.supportId, expiresAt: new Date(r.expiresAt).toISOString(), mode: r.mode, url: `${this.origin(r.slug)}/support#${token}` };
  }

  @Post('support/:sid/end') @HttpCode(200)
  async endSupport(@R() req: Req, @Param('sid', ParseUUIDPipe) sid: string) { return this.call(await this.who(req), 'end_support', { supportId: sid }); }

  // ---- enquiries ---------------------------------------------------------------------------------
  @Get('enquiries')
  async enquiries(@R() req: Req, @Query('status') status?: string) {
    return { enquiries: await this.call(await this.who(req), 'enquiries', { status: ['new', 'called', 'demo', 'won', 'lost'].includes(status ?? '') ? status : 'all' }) };
  }

  @Post('enquiries/:eid') @HttpCode(200)
  async enquiry(@R() req: Req, @Param('eid', ParseIntPipe) eid: number, @Body() body: unknown) {
    const i = parse(z.object({ status: z.enum(['new', 'called', 'demo', 'won', 'lost']).optional(), note: z.string().trim().max(1000).optional() }).strict(), body);
    return this.call(await this.who(req), 'update_enquiry', { enquiryId: eid, ...i });
  }

  // ---- announcements -----------------------------------------------------------------------------
  @Get('announcements')
  async announcements(@R() req: Req) { return { announcements: await this.call(await this.who(req), 'announcements') }; }

  @Post('announcements') @HttpCode(201)
  async announce(@R() req: Req, @Body() body: unknown) { return this.call(await this.who(req), 'announce', parse(AnnounceInput, body)); }

  @Post('announcements/:aid/end') @HttpCode(200)
  async endAnnouncement(@R() req: Req, @Param('aid', ParseIntPipe) aid: number) { return this.call(await this.who(req), 'end_announcement', { announcementId: aid }); }

  // ---- console users and the audit log -----------------------------------------------------------
  @Get('users')
  async users(@R() req: Req) { return { users: await this.call(await this.who(req), 'users') }; }

  /** A new console account: the password and the authenticator secret (QR) are shown once, here, and never again. */
  @Post('users') @HttpCode(201)
  async addUser(@R() req: Req, @Body() body: unknown) {
    const u = await this.who(req);
    const i = parse(UserInput, body);
    if (u.role !== 'admin') return fail(403, 'role_not_allowed', 'Only an admin can add console users.');
    const cr = await newConsoleCredentials(i.email);
    const r = await this.call<{ id: string }>(u, 'add_user', { ...i, passwordHash: cr.passwordHash, totpSecret: cr.totpSecret });
    return { id: r.id, email: i.email, password: cr.password, totpSecret: cr.totpSecret, otpauth: cr.otpauth };
  }

  @Post('users/:uid/deactivate') @HttpCode(200)
  async deactivate(@R() req: Req, @Param('uid', ParseUUIDPipe) uid: string) { return this.call(await this.who(req), 'deactivate_user', { userId: uid }); }

  @Get('audit')
  async auditLog(@R() req: Req, @Query('propertyId') propertyId?: string) {
    const pid = propertyId && /^[0-9a-f-]{36}$/i.test(propertyId) ? propertyId : undefined;
    return { entries: await this.call(await this.who(req), 'audit_log', pid ? { propertyId: pid } : {}) };
  }

  // ---- plans & pricing ---------------------------------------------------------------------------
  /** S10 (D-38): builds Cynatech released. A PC reporting any other manifest hash raises an "unknown build" alert. */
  @Get('releases')
  async releases(@R() req: Req) { return { releases: await this.call(await this.who(req), 'releases') }; }

  @Post('releases') @HttpCode(201)
  async addRelease(@R() req: Req, @Body() body: unknown) {
    return this.call(await this.who(req), 'add_release', parse(ReleaseInput, body));
  }

  /** 1.3.0: offline PCs on an older build get this one at their next sync (2 minutes) and show the owner "Update now". */
  @Post('releases/:id/offer') @HttpCode(200)
  async offerUpdate(@R() req: Req, @Param('id', ParseIntPipe) id: number, @Body() body: unknown) {
    return this.call(await this.who(req), 'offer_update', { id, ...parse(OfferInput, body) });
  }

  @Post('releases/:id/withdraw') @HttpCode(200)
  async withdrawUpdate(@R() req: Req, @Param('id', ParseIntPipe) id: number) { return this.call(await this.who(req), 'withdraw_update', { id }); }

  @Get('prices')
  async prices(@R() req: Req) { return { prices: await this.call(await this.who(req), 'prices') }; }

  @Post('prices/:plan') @HttpCode(200)
  async setPrice(@R() req: Req, @Param('plan') plan: string, @Body() body: unknown) {
    if (!['rooms', 'rest', 'both'].includes(plan)) return fail(404, 'not_found', 'No such plan.');
    return this.call(await this.who(req), 'set_price', { plan, ...parse(PriceInput, body) });
  }
}

/** The subscription date that matters next: the trial's end, or the paid-until date. */
const dueOf = (c: Client) => (c.status === 'trial' ? c.trialEndsAt : c.validUntil);
/** trial_ending / trial_ended / due (paid, ends within 15 days) / expired; null when nothing is due soon. */
export function renewalOf(c: Pick<Client, 'status' | 'trialEndsAt' | 'validUntil'>): 'trial_ending' | 'trial_ended' | 'due' | 'expired' | null {
  const at = c.status === 'trial' ? c.trialEndsAt : c.status === 'active' ? c.validUntil : null;
  if (!at) return null;
  const left = Date.parse(at) - Date.now();
  if (left < 0) return c.status === 'trial' ? 'trial_ended' : 'expired';
  return left <= RENEWAL_DAYS * DAY ? (c.status === 'trial' ? 'trial_ending' : 'due') : null;
}

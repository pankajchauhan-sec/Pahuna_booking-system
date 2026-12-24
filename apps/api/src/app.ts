import 'reflect-metadata';
import fastifyCookie from '@fastify/cookie';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb } from '@pahuna/db';
import { RoomsSetupController } from './admin/rooms.controller.js';
import { AccessGuard } from './auth/access.guard.js';
import { AuthController } from './auth/auth.controller.js';
import { Sessions } from './auth/sessions.js';
import { DocumentsController } from './billing/documents.controller.js';
import { BookingsController } from './bookings/bookings.controller.js';
import { GroupController } from './bookings/group.controller.js';
import { HkController, MyWorkController } from './hk/hk.controller.js';
import { CONFIG, DB, LICENCE_GATE, type LicenceGate, failureLimits } from './common.js';
import { DeskController } from './desk/desk.controller.js';
import type { Config } from './config.js';
import { EnquiryController } from './enquiry.controller.js';
import { SiteController } from './site.controller.js';
import { HealthController } from './health.controller.js';
import { LiveController, LiveHub } from './live.js';
import { LicenceController } from './licence.controller.js';
import { StaffController } from './staff/staff.controller.js';
import { GuestsController } from './guests/guests.controller.js';
import { PrivacyController } from './guests/privacy.controller.js';
import { RegistersController } from './guests/registers.controller.js';
import { RetentionJob } from './guests/retention.job.js';
import { Vault } from './guests/vault.js';
import { OwnerController, SyncController } from './sync.controller.js';
import { PlatformController } from './platform/platform.controller.js';
import { ConsoleController } from './platform/console.controller.js';
import { IdentityController } from './admin/identity.controller.js';
import { UpdateController } from './admin/update.controller.js';
import { SyncStatusController } from './admin/sync-status.controller.js';
import { HubController, PosAdminController } from './pos/pos-admin.controller.js';
import { StockController } from './pos/stock.controller.js';
import { KdsController, PosController } from './pos/pos.controller.js';
import { OnlineOrdersController, OnlineRelayController, OrderPageController } from './pos/online.controller.js';
import { Printing } from './pos/printing.js';
import { AuditController, SummarySettingsController, TallyController } from './audit/audit.controller.js';
import { AuditJob } from './audit/audit.job.js';
import { ApproversController, ControlsController, ControlSettingsController, ShiftsController } from './controls/controls.controller.js';
import { ReportsController } from './reports/reports.controller.js';
import { DayLockInterceptor } from './controls/day-lock.js';
import { OwnerControlsController } from './controls/owner.controller.js';
import { rewriteForWeb, serveWeb } from './web.js';
import { PinsController, ProfileController } from './auth/profile.controller.js';
import { SetupGuard, SetupWizardController } from './setup/setup.controller.js';
import { ExportController } from './setup/export.controller.js';
import { OldBillsController } from './billing/old-bills.controller.js';
import { LoyaltyController } from './loyalty/loyalty.controller.js';
import { DEMO_REFUSED, demoRefuses } from './demo.js';

@Module({})
class AppModule {
  static forRoot(cfg: Config, db: ReturnType<typeof createDb>['db'], gate: LicenceGate | null): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, AuthController, StaffController, LicenceController, EnquiryController, SiteController, DeskController, DocumentsController, RoomsSetupController, BookingsController, GroupController, HkController, MyWorkController, LiveController,
        GuestsController, RegistersController, PrivacyController, SyncController, OwnerController, PlatformController, ConsoleController, IdentityController, UpdateController, SyncStatusController,
        PosController, KdsController, PosAdminController, HubController, StockController, OrderPageController, OnlineOrdersController, OnlineRelayController,
        ShiftsController, ApproversController, ControlsController, ControlSettingsController,
        AuditController, SummarySettingsController, TallyController, ReportsController,
        ProfileController, PinsController, SetupWizardController, ExportController, OldBillsController, LoyaltyController,
        OwnerControlsController],
      providers: [
        { provide: CONFIG, useValue: cfg }, { provide: DB, useValue: db }, { provide: LICENCE_GATE, useValue: gate }, Sessions, LiveHub, Vault, RetentionJob, Printing, AuditJob, SetupGuard,
        { provide: APP_GUARD, useClass: AccessGuard }, // deny by default: every route goes through it
        { provide: APP_INTERCEPTOR, useClass: DayLockInterceptor }, // a closed day's refusal from the database → 409 day_closed (S17)
      ],
    };
  }
}

/**
 * `licenceGate` is passed only by the offline edition. `webRoot` (or WEB_ROOT) also serves the web app from this server,
 * with the API under /api (see web.ts); without it the API answers at the root, as the tests and the old clients expect.
 */
export async function createApp(cfg: Config, opts: { licenceGate?: LicenceGate; webRoot?: string } = {}): Promise<{ app: NestFastifyApplication; close: () => Promise<void> }> {
  const { db, pool } = createDb(cfg.DATABASE_URL);
  const webRoot = opts.webRoot ?? cfg.WEB_ROOT;
  const adapter = new FastifyAdapter({ trustProxy: cfg.TRUST_PROXY, bodyLimit: 1_048_576, ...(webRoot ? { rewriteUrl: (req: { url?: string }) => rewriteForWeb(req.url ?? '/') } : {}) });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.forRoot(cfg, db, opts.licenceGate ?? null), adapter, { logger: ['error', 'warn'] });
  await app.register(fastifyCookie as never);
  if (webRoot) serveWeb(app.getHttpAdapter().getInstance() as never, webRoot);
  failureLimits(app.getHttpAdapter().getInstance() as never); // VAPT 2026-12: failed sign-in tries per connection
  if (cfg.DEMO_MODE) // the public demo (demo.ts): refused before any guard or controller runs; the URL is already without /api
    app.getHttpAdapter().getInstance().addHook('onRequest', async (req, reply) => {
      if (demoRefuses(req.method, req.url)) return reply.code(403).header('content-type', 'application/json').send(JSON.stringify(DEMO_REFUSED));
    });
  app.getHttpAdapter().getInstance().addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'same-origin');
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store'); // web files set their own
  });
  await app.init();
  const live = app.get(LiveHub);
  await live.start();
  return { app, close: async () => { await live.stop(); await app.close(); await pool.end(); } };
}

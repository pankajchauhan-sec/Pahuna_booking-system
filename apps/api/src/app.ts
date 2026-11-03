import 'reflect-metadata';
import fastifyCookie from '@fastify/cookie';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { createDb } from '@pahuna/db';
import { AccessGuard } from './auth/access.guard.js';
import { AuthController } from './auth/auth.controller.js';
import { Sessions } from './auth/sessions.js';
import { CONFIG, DB, LICENCE_GATE, type LicenceGate } from './common.js';
import type { Config } from './config.js';
import { EnquiryController } from './enquiry.controller.js';
import { HealthController } from './health.controller.js';
import { LicenceController } from './licence.controller.js';
import { StaffController } from './staff/staff.controller.js';

@Module({})
class AppModule {
  static forRoot(cfg: Config, db: ReturnType<typeof createDb>['db'], gate: LicenceGate | null): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, AuthController, StaffController, LicenceController, EnquiryController],
      providers: [
        { provide: CONFIG, useValue: cfg }, { provide: DB, useValue: db }, { provide: LICENCE_GATE, useValue: gate }, Sessions,
        { provide: APP_GUARD, useClass: AccessGuard }, // deny by default: every route goes through it
      ],
    };
  }
}

/** `licenceGate` is passed only by the offline edition. */
export async function createApp(cfg: Config, opts: { licenceGate?: LicenceGate } = {}): Promise<{ app: NestFastifyApplication; close: () => Promise<void> }> {
  const { db, pool } = createDb(cfg.DATABASE_URL);
  const adapter = new FastifyAdapter({ trustProxy: true, bodyLimit: 1_048_576 });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.forRoot(cfg, db, opts.licenceGate ?? null), adapter, { logger: ['error', 'warn'] });
  await app.register(fastifyCookie as never);
  app.getHttpAdapter().getInstance().addHook('onSend', async (_req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'same-origin');
    reply.header('cache-control', 'no-store');
  });
  await app.init();
  return { app, close: async () => { await app.close(); await pool.end(); } };
}

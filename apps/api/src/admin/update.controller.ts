import { Controller, Get, HttpCode, Inject, Post, Req as R } from '@nestjs/common';
import { audit, withTenant, type Db } from '@pahuna/db';
import type { UpdateStatus } from '@pahuna/domain';
import { AllowWhenReadOnly } from '../auth/access.guard.js';
import { DB, fail, LICENCE_GATE, RequiresArea, type LicenceGate, type Req } from '../common.js';

/**
 * 1.3.0: online updates on the offline PC (apps/offline/src/online-update.ts). Everyone signed in sees that an update is
 * ready (GET /auth/update-status); only the owner (Admin area) can start it. It never starts by itself.
 * The cloud edition has nothing to install here: Cynatech updates the server.
 */
@Controller('admin/update') @RequiresArea('admin')
export class UpdateController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(LICENCE_GATE) private readonly gate: LicenceGate | null) {}

  /** Update now: backup, then the installer starts; Pahuna is back in about 2 minutes. */
  @Post('install') @HttpCode(202) @AllowWhenReadOnly()
  async install(@R() req: Req) {
    if (req.user!.support) return fail(403, 'not_for_support', 'Only the hotel\'s owner can start an update.');
    if (!this.gate?.installUpdate) return fail(409, 'no_update', 'Updates install on the offline PC only.');
    let out: { version: string };
    try { out = await this.gate.installUpdate(req.user!.name); }
    catch (e) {
      const code = (e as { code?: string }).code ?? 'update_failed';
      return fail(code === 'no_update' ? 409 : code === 'update_damaged' ? 409 : 500, code, (e as Error).message);
    }
    await withTenant(this.db, req.tenant!.id, tx => audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'system.update_started',
      entity: 'update', entityId: out.version, data: { version: out.version } })).catch(() => { /* the update matters more than the log line */ });
    return { version: out.version, started: true };
  }
}

/** Shown to everyone on the offline PC; null in the cloud. */
export const updateStatusOf = (gate: LicenceGate | null): UpdateStatus | null => gate?.updateStatus?.() ?? null;

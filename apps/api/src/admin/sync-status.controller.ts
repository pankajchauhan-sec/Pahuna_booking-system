import { Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import type { PcSyncStatus } from '@pahuna/domain';
import { AllowWhenReadOnly } from '../auth/access.guard.js';
import { fail, LICENCE_GATE, RequiresArea, type LicenceGate } from '../common.js';

/**
 * 1.4.2, offline PC: Admin → Business details → "Cloud copy". When the cloud last took this PC's changes, how many
 * are waiting, the last problem, and Sync now (anyone in Admin; it only sends, it changes nothing here).
 * The cloud edition has nothing to sync: 409.
 */
@Controller('admin/sync') @RequiresArea('admin')
export class SyncStatusController {
  constructor(@Inject(LICENCE_GATE) private readonly gate: LicenceGate | null) {}

  @Get() @AllowWhenReadOnly()
  async status(): Promise<{ sync: PcSyncStatus }> {
    if (!this.gate?.syncStatus) return fail(409, 'not_offline', 'Only the offline PC syncs to the cloud.');
    return { sync: await this.gate.syncStatus() };
  }

  /** Sends now and answers when done (a few seconds; up to a minute on a slow line). */
  @Post() @HttpCode(200) @AllowWhenReadOnly()
  async now(): Promise<{ sync: PcSyncStatus }> {
    if (!this.gate?.syncNow) return fail(409, 'not_offline', 'Only the offline PC syncs to the cloud.');
    return { sync: await this.gate.syncNow() };
  }
}

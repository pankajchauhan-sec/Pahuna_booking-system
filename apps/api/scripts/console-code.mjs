#!/usr/bin/env node
/**
 * Developers only: the current 6-digit code for the demo console account (ops@cynatech.in) that `pnpm dev` seeds,
 * so http://admin.localhost:5173 can be tried without an authenticator app. Real accounts: `pnpm --filter @pahuna/db platform add`.
 */
import { DEMO_PLATFORM } from '@pahuna/db/testing';
import { totpAt } from '../dist/platform/platform.controller.js';

const step = Math.floor(Date.now() / 30_000);
console.log(`${totpAt(DEMO_PLATFORM.totpSecret, step)}   (valid for ${30 - Math.floor((Date.now() / 1000) % 30)} more seconds; each code works once)`);

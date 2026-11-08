/** Demo-only constants with no dependencies, so small dev scripts can read them on any OS (no native modules). */

/**
 * Developers only: Cynatech's console sign-in at admin.localhost (password + code from an authenticator app set up with
 * this secret, or from `node apps/api/scripts/console-code.mjs`). Never used in production, where
 * `pnpm --filter @pahuna/db platform add` makes real accounts with their own secrets.
 */
export const DEMO_PLATFORM = { email: 'ops@cynatech.in', name: 'Cynatech Ops (demo)', totpSecret: 'KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TF' } as const;

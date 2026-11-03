import { Inject, Injectable } from '@nestjs/common';
import { withTenant, type Db, type Tx } from '@pahuna/db';
import type { Role } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import { CONFIG, DB, type SessionUser } from '../common.js';
import type { Config } from '../config.js';

export const COOKIE = 'pahuna_sid';
export const sha256 = (s: string) => createHash('sha256').update(s).digest();
export const newToken = () => randomBytes(32).toString('base64url');

/** Server-side sessions: the cookie holds a random token; the database holds only its hash. Revoking is instant. */
@Injectable()
export class Sessions {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  async create(tx: Tx, userId: string, userAgent: string | undefined): Promise<string> {
    const token = newToken();
    await tx.execute(sql`insert into session (property_id, user_id, token_hash, user_agent, expires_at)
      values (current_property_id(), ${userId}, ${sha256(token)}, ${userAgent?.slice(0, 200) ?? null}, now() + make_interval(hours => ${this.cfg.SESSION_HOURS}))`);
    return token;
  }

  async lookup(propertyId: string, token: string): Promise<SessionUser | null> {
    return withTenant(this.db, propertyId, async tx => {
      const r = await tx.execute(sql`update session s set last_seen_at = now()
        from app_user u where s.token_hash = ${sha256(token)} and u.id = s.user_id
          and s.revoked_at is null and s.expires_at > now() and u.status = 'active'
        returning s.id as session_id, u.id, u.name, u.role`);
      const row = r.rows[0] as { session_id: string; id: string; name: string; role: Role } | undefined;
      return row ? { id: row.id, name: row.name, role: row.role, sessionId: row.session_id } : null;
    });
  }

  revoke = (tx: Tx, sessionId: string) => tx.execute(sql`update session set revoked_at = now() where id = ${sessionId} and revoked_at is null`);
  revokeAllFor = (tx: Tx, userId: string) => tx.execute(sql`update session set revoked_at = now() where user_id = ${userId} and revoked_at is null`);

  setCookie(reply: FastifyReply, token: string) {
    // Host-only cookie: a session for pineridge.cynatech.in is never sent to doondhaba.cynatech.in.
    reply.setCookie(COOKIE, token, { httpOnly: true, secure: this.cfg.COOKIE_SECURE, sameSite: 'lax', path: '/', maxAge: this.cfg.SESSION_HOURS * 3600 });
  }
  clearCookie(reply: FastifyReply) { reply.clearCookie(COOKIE, { path: '/' }); }
}

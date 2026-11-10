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
/** How long a paired phone stays signed in. The owner can sign it out any time (Staff & access). */
export const PAIRED_DAYS = 30;

/** Server-side sessions: the cookie holds a random token; the database holds only its hash. Revoking is instant. */
@Injectable()
export class Sessions {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  /** `paired`: a phone paired by the owner's QR code, signed in for PAIRED_DAYS and remembering who paired it. */
  async create(tx: Tx, userId: string, userAgent: string | undefined, paired?: { by: string }, support?: { id: string; until: Date }): Promise<string> {
    const token = newToken(), hours = paired ? PAIRED_DAYS * 24 : this.cfg.SESSION_HOURS;
    const expires = support ? sql`${support.until.toISOString()}::timestamptz` : sql`now() + make_interval(hours => ${hours})`;
    await tx.execute(sql`insert into session (property_id, user_id, token_hash, user_agent, expires_at, paired_by, support_id)
      values (current_property_id(), ${userId}, ${sha256(token)}, ${userAgent?.slice(0, 200) ?? null}, ${expires}, ${paired?.by ?? null}, ${support?.id ?? null})`);
    return token;
  }

  async lookup(propertyId: string, token: string): Promise<SessionUser | null> {
    return withTenant(this.db, propertyId, async tx => {
      const r = await tx.execute(sql`update session s set last_seen_at = now()
        from app_user u where s.token_hash = ${sha256(token)} and u.id = s.user_id
          and s.revoked_at is null and s.expires_at > now() and u.status = 'active'
          and (s.support_id is null or exists (select 1 from support_session ss where ss.id = s.support_id and ss.ended_at is null and ss.expires_at > now()))
        returning s.id as session_id, u.id, u.name, u.role, s.support_id`);
      const row = r.rows[0] as { session_id: string; id: string; name: string; role: Role; support_id: string | null } | undefined;
      if (!row) return null;
      if (!row.support_id) return { id: row.id, name: row.name, role: row.role, sessionId: row.session_id };
      // Cynatech's support session: everything it does is recorded under the agent's name, never the owner's.
      const ss = (await tx.execute(sql`select agent_name, read_only, expires_at from support_session where id = ${row.support_id}`)).rows[0] as { agent_name: string; read_only: boolean; expires_at: string };
      return { id: row.id, name: `Cynatech support: ${ss.agent_name}`, role: row.role, sessionId: row.session_id,
        support: { id: row.support_id, agent: ss.agent_name, readOnly: ss.read_only, until: new Date(ss.expires_at).toISOString() } };
    });
  }

  revoke = (tx: Tx, sessionId: string) => tx.execute(sql`update session set revoked_at = now() where id = ${sessionId} and revoked_at is null`);
  revokeAllFor = (tx: Tx, userId: string) => tx.execute(sql`update session set revoked_at = now() where user_id = ${userId} and revoked_at is null`);

  setCookie(reply: FastifyReply, token: string, paired = false, maxAgeSeconds?: number) {
    // Host-only cookie: a session for pineridge.cynatech.in is never sent to doondhaba.cynatech.in.
    reply.setCookie(COOKIE, token, { httpOnly: true, secure: this.cfg.COOKIE_SECURE, sameSite: 'lax', path: '/', maxAge: maxAgeSeconds ?? (paired ? PAIRED_DAYS * 24 : this.cfg.SESSION_HOURS) * 3600 });
  }
  clearCookie(reply: FastifyReply) { reply.clearCookie(COOKIE, { path: '/' }); }
}

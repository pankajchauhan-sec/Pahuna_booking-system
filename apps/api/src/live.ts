/**
 * Live updates (S2, design: "< 1 s status updates on every device"). One PostgreSQL connection LISTENs to
 * 'pahuna_live' (migration 0010); each committed change is passed to the open screens of that property only, as a
 * Server-Sent Event naming what changed ("room.hk"). Screens then re-read what they show, so an event never carries
 * data a person isn't allowed to see. SSE is plain HTTP: it works through Caddy, the offline PC's Wi-Fi and proxies.
 */
import { Controller, Get, Inject, Injectable, Req as R, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import pg from 'pg';
import { CONFIG, type Req } from './common.js';
import type { Config } from './config.js';
import { AllowWhenReadOnly } from './auth/access.guard.js';
import { COOKIE, Sessions } from './auth/sessions.js';

type Listener = (topic: string) => void;
const HEARTBEAT_MS = 25_000;

@Injectable()
export class LiveHub {
  private client: pg.Client | null = null;
  private readonly listeners = new Map<string, Set<Listener>>();
  private stopped = false;
  private retry: NodeJS.Timeout | null = null;

  constructor(@Inject(CONFIG) private readonly cfg: Config) {}

  async start(): Promise<void> {
    this.stopped = false;
    const c = new pg.Client({ connectionString: this.cfg.DATABASE_URL });
    c.on('notification', m => {
      if (m.channel !== 'pahuna_live' || !m.payload) return;
      try {
        const { p, t } = JSON.parse(m.payload) as { p: string; t: string };
        for (const l of this.listeners.get(p) ?? []) l(t);
      } catch { /* a malformed message is ignored, never fatal */ }
    });
    // Lost the database (restart, network): screens are told to re-read everything, and we listen again.
    c.on('error', () => this.reconnect());
    c.on('end', () => this.reconnect());
    await c.connect();
    await c.query('LISTEN pahuna_live');
    this.client = c;
  }

  private reconnect() {
    if (this.stopped || this.retry) return;
    this.client = null;
    this.retry = setTimeout(() => {
      this.retry = null;
      this.start().then(() => { for (const ls of this.listeners.values()) for (const l of ls) l('resync'); }, () => this.reconnect());
    }, 2_000);
  }

  subscribe(propertyId: string, l: Listener): () => void {
    const set = this.listeners.get(propertyId) ?? new Set<Listener>();
    set.add(l); this.listeners.set(propertyId, set);
    return () => { set.delete(l); if (!set.size) this.listeners.delete(propertyId); };
  }

  /** Screens open right now, per property (for health checks and tests). */
  count(propertyId: string) { return this.listeners.get(propertyId)?.size ?? 0; }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.retry) clearTimeout(this.retry);
    const c = this.client; this.client = null;
    await c?.end().catch(() => {});
  }
}

@Controller()
export class LiveController {
  constructor(@Inject(LiveHub) private readonly hub: LiveHub, @Inject(Sessions) private readonly sessions: Sessions) {}

  /**
   * The open stream for this signed-in person. Every 25 s a heartbeat keeps proxies from closing it and re-checks the
   * session: removing someone or signing them out ends their stream too.
   */
  @Get('events') @AllowWhenReadOnly()
  events(@R() req: Req, @Res() reply: FastifyReply) {
    const propertyId = req.tenant!.id, token = (req.cookies as Record<string, string | undefined>)[COOKIE]!;
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive',
      'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff',
    });
    res.write('retry: 3000\n\nevent: hello\ndata: {}\n\n');
    const unsubscribe = this.hub.subscribe(propertyId, topic => { res.write(`data: ${JSON.stringify({ t: topic })}\n\n`); });
    const beat = setInterval(() => {
      void this.sessions.lookup(propertyId, token).then(u => { if (u) res.write(': ping\n\n'); else res.end(); }, () => res.end());
    }, HEARTBEAT_MS);
    const done = () => { clearInterval(beat); unsubscribe(); };
    req.raw.on('close', done);
    res.on('close', done);
  }
}

import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req as R } from '@nestjs/common';
import { withTenant, type Db, type Tx } from '@pahuna/db';
import { istDate } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { assignRoom, finishRoom, hkRooms, HK_STAFF_ROLES, inspectionOn, inspectRoom, reportIssue, startRoom } from './housekeeping.js';

const Issue = z.object({ note: z.string().trim().min(3, 'Say what is wrong, in a few words').max(200).nullable() });
const byPriority = <T extends { priority: number; number: string }>(a: T, b: T) => a.priority - b.priority || a.number.localeCompare(b.number, 'en', { numeric: true });

/** Housekeeping board (supervisor, front desk, manager, owner): every room's need today, who has it, and the team's load. */
@Controller('hk') @RequiresArea('hk')
export class HkController {
  constructor(@Inject(DB) private readonly db: Db) {}
  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }

  @Get('board')
  board(@R() req: Req) {
    return this.tx(req, async tx => {
      const today = istDate(), rooms = await hkRooms(tx, today);
      const staff = (await tx.execute(sql`select id, name, role from app_user where status = 'active' and role in (${sql.join(HK_STAFF_ROLES.map(r => sql`${r}`), sql`, `)}) order by (role <> 'housekeeper'), name`)).rows as { id: string; name: string; role: string }[];
      const done = (await tx.execute(sql`select assignee, count(*)::int as n, round(avg(minutes))::int as avg from room_status_event
        where action in ('clean', 'service') and at >= (${today}::date)::timestamp at time zone 'Asia/Kolkata' group by assignee`)).rows as { assignee: string | null; n: number; avg: number | null }[];
      return {
        today, inspect: await inspectionOn(tx),
        rooms: rooms.sort(byPriority),
        staff: staff.map(s => ({ ...s, open: rooms.filter(r => r.assignee?.id === s.id && r.need !== 'none').length,
          cleaning: rooms.find(r => r.assignee?.id === s.id && r.startedAt)?.number ?? null,
          doneToday: done.find(d => d.assignee === s.id)?.n ?? 0, avgMinutes: done.find(d => d.assignee === s.id)?.avg ?? null })),
      };
    });
  }

  @Post('rooms/:id/assign') @HttpCode(200)
  assign(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { userId } = parse(z.object({ userId: z.string().uuid().nullable() }), body);
    return this.tx(req, tx => assignRoom(tx, id, userId, req.user!.id, istDate()));
  }
  @Post('rooms/:id/start') @HttpCode(200)
  start(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) { return this.tx(req, tx => startRoom(tx, id, req.user!, istDate())); }
  @Post('rooms/:id/done') @HttpCode(200)
  done(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) { return this.tx(req, tx => finishRoom(tx, id, req.user!.id, istDate())); }
  @Post('rooms/:id/issue') @HttpCode(200)
  issue(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { note } = parse(Issue, body);
    return this.tx(req, tx => reportIssue(tx, id, note, req.user!.id, istDate()));
  }
  /** Passed → Ready. Not passed → back to whoever cleaned it, with what to fix. */
  @Post('rooms/:id/inspect') @HttpCode(200)
  inspect(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { pass, note } = parse(z.object({ pass: z.boolean(), note: z.string().trim().min(3, 'Say what to fix').max(200).nullable().default(null) })
      .refine(i => i.pass || i.note, { message: 'Say what to fix', path: ['note'] }), body);
    return this.tx(req, tx => inspectRoom(tx, id, pass, note, req.user!.id, istDate()));
  }
}

/** The housekeeper's phone ("My work"): only the rooms given to them, most urgent first. */
@Controller('my-work') @RequiresArea('staffapp')
export class MyWorkController {
  constructor(@Inject(DB) private readonly db: Db) {}
  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }
  private async mine(tx: Tx, req: Req, id: string) {
    const r = (await tx.execute(sql`select hk_assignee from room where id = ${id} and active`)).rows[0] as { hk_assignee: string | null } | undefined;
    if (!r) return fail(404, 'not_found', 'There is no such room.');
    if (r.hk_assignee !== req.user!.id) return fail(403, 'not_yours', 'This room is not given to you. Ask your supervisor.');
  }

  @Get()
  list(@R() req: Req) {
    return this.tx(req, async tx => {
      const today = istDate(), rooms = (await hkRooms(tx, today, sql`r.hk_assignee = ${req.user!.id}`)).filter(r => (r.need !== 'none' && r.need !== 'inspect') || r.startedAt).sort(byPriority);
      const done = (await tx.execute(sql`select count(*)::int as n from room_status_event where action in ('clean', 'service') and assignee = ${req.user!.id}
        and at >= (${today}::date)::timestamp at time zone 'Asia/Kolkata'`)).rows[0] as { n: number };
      return { today, rooms, doneToday: done.n };
    });
  }
  @Post('rooms/:id/start') @HttpCode(200)
  start(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) { return this.tx(req, async tx => { await this.mine(tx, req, id); return startRoom(tx, id, req.user!, istDate()); }); }
  @Post('rooms/:id/done') @HttpCode(200)
  done(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) { return this.tx(req, async tx => { await this.mine(tx, req, id); return finishRoom(tx, id, req.user!.id, istDate(), false); }); }
  @Post('rooms/:id/issue') @HttpCode(200)
  issue(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { note } = parse(Issue, body);
    if (!note) return fail(422, 'invalid_input', 'Say what is wrong, in a few words');
    return this.tx(req, async tx => { await this.mine(tx, req, id); return reportIssue(tx, id, note, req.user!.id, istDate()); });
  }
}

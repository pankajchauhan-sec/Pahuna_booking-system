/**
 * The day lock (S17): the database refuses any money written with a date the night audit has closed (migration 0023,
 * SQLSTATE PHDAY). This turns that refusal, wherever it comes from, into the API's usual { code, message } answer.
 */
import { HttpException, Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { catchError, type Observable } from 'rxjs';

export const DAY_CLOSED = { code: 'day_closed', message: 'That day is closed by the night audit. Post the correction today.' } as const;

/** True for the database's day-lock refusal (drizzle wraps the driver's error in `cause`). */
export function isDayClosed(e: unknown): boolean {
  for (let x = e as { code?: unknown; cause?: unknown } | undefined, i = 0; x && i < 4; x = x.cause as typeof x, i++)
    if (x.code === 'PHDAY') return true;
  return false;
}

@Injectable()
export class DayLockInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(catchError((e: unknown) => { throw isDayClosed(e) ? new HttpException(DAY_CLOSED, 409) : e; }));
  }
}

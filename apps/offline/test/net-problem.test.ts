import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { netProblem } from '../src/errors.js';

/** 1.4.2: a failed request to the cloud keeps its reason instead of becoming a plain "offline". */
describe('netProblem', () => {
  it('a refused connection, a name that does not resolve, and a timeout', async () => {
    // A port nobody listens on: grab a free one and close it again.
    const port = await new Promise<number>(ok => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
    const refused = await fetch(`http://127.0.0.1:${port}/sync/push`).then(() => null, (e: unknown) => e);
    expect(netProblem(refused)).toBe('net:ECONNREFUSED');
    const unknown = await fetch('http://no-such-host.invalid/').then(() => null, (e: unknown) => e);
    expect(netProblem(unknown)).toMatch(/^net:(ENOTFOUND|EAI_AGAIN)$/);
    const slow = createServer(() => { /* never answers */ });
    const slowPort = await new Promise<number>(ok => slow.listen(0, '127.0.0.1', () => ok((slow.address() as { port: number }).port)));
    const timedOut = await fetch(`http://127.0.0.1:${slowPort}/`, { signal: AbortSignal.timeout(300) }).then(() => null, (e: unknown) => e);
    slow.close();
    expect(netProblem(timedOut)).toBe('timeout');
    expect(netProblem(new TypeError('fetch failed'))).toBe('net:unknown');
  });
});

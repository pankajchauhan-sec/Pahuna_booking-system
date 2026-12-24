/** Errors the offline edition shows to people on the setup screen or in the console. */
export class OfflineError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

/**
 * 1.4.2: why a request to the cloud failed, as a short code: "timeout", or net:<code> from Node's network layer
 * (ENOTFOUND: no DNS / internet; ECONNREFUSED/ECONNRESET: blocked; UNABLE_TO_GET_ISSUER_CERT_LOCALLY: an antivirus
 * or office network is inspecting HTTPS). Before 1.4.2 all of these looked the same ("offline").
 */
export function netProblem(e: unknown): string {
  const err = e as { name?: string; code?: string; cause?: { code?: string; name?: string; cause?: { code?: string } } } | null;
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return 'timeout';
  const code = err?.cause?.code ?? err?.cause?.cause?.code ?? err?.code ?? err?.cause?.name;
  return `net:${String(code ?? 'unknown').replace(/[^A-Za-z0-9_]/g, '').slice(0, 60) || 'unknown'}`;
}

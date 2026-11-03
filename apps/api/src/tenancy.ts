/**
 * Which property a request is for comes only from the web address: pineridge.cynatech.in → "pineridge".
 * Never from the body or a query parameter, so one client can't ask for another client's data.
 */
export function siteFromHost(host: string | undefined, baseDomains: string[]): string | null {
  if (!host) return null;
  const h = host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  for (const base of baseDomains) {
    if (h.endsWith(`.${base}`)) {
      const sub = h.slice(0, -(base.length + 1));
      return /^[a-z0-9-]+$/.test(sub) ? sub : null; // exactly one label: a.b.cynatech.in is not a client site
    }
  }
  return null;
}

import pg from 'pg';

/**
 * A short connection to this PC's database. If the database stops while it is open (the PC shuts down, an upgrade
 * stops it), the running query fails and its caller handles that; without this handler Node would treat the
 * dropped connection as a crash and close Pahuna.
 */
export function dbClient(connectionString: string): pg.Client {
  const c = new pg.Client({ connectionString });
  c.on('error', () => {});
  return c;
}
